/**
 * Fast execution mode: an instruction-level interpreter. One call to step()
 * executes a whole instruction (or an interrupt entry) using plain integer
 * arithmetic. It follows exactly the same architectural rules as the
 * microcoded precise mode — same results, same flags, same faults, same
 * cycle counts (taken from the microcode tables) — which the differential
 * test-suite verifies on thousands of programs.
 */
import {
  AMODE, COND_TABLE, F, FN, MAJOR, MEM, STACKOP, SYSOP, VEC, VEC_NAMES, isPrivileged, classify, SR,
} from '../isa/isa';
import { ALUOP } from '../logic/chips';
import type { Machine } from '../machine/machine';
import {
  COST, DATA_FAULT_COST, DECODE_FAULT_COST, FAULT_CYCLES, FETCH_FAULT_COST, IMM_FAULT_COST, FETCH_CYCLES,
} from './microcode';

/** Fault injection for the fast ALU: corrupt results of one ALU op. */
export const FASTFAULT = { aluOp: -1 };

/** Precomputed decode tables. */
const ILLEGAL = new Uint8Array(65536);
const PRIV = new Uint8Array(65536);
for (let w = 0; w < 65536; w++) {
  ILLEGAL[w] = classify(w) === 'illegal' ? 1 : 0;
  PRIV[w] = isPrivileged(w) ? 1 : 0;
}

const FN_TO_ALU = [
  ALUOP.PASSB, ALUOP.ADD, ALUOP.ADC, ALUOP.SUB, ALUOP.SBC, ALUOP.AND, ALUOP.OR, ALUOP.XOR,
  ALUOP.SHL, ALUOP.SHR, ALUOP.SAR, ALUOP.SUB, ALUOP.AND, ALUOP.NOT, ALUOP.SUB, ALUOP.PASSA,
];

/**
 * ALU with results packed as r | Z<<16 | C<<17 | N<<18 | V<<19
 * (flag bit order matches the FLAGS register: Z=1, C=2, N=4, V=8).
 */
export function aluPacked(op: number, a: number, b: number, cin: number): number {
  let r = 0;
  let c = 0;
  let v = 0;
  switch (op) {
    case ALUOP.ADD: {
      const s = a + b;
      r = s & 0xffff;
      c = s >>> 16;
      v = (a ^ r) & (b ^ r) & 0x8000 ? 1 : 0;
      break;
    }
    case ALUOP.ADC: {
      const s = a + b + cin;
      r = s & 0xffff;
      c = s >>> 16;
      v = (a ^ r) & (b ^ r) & 0x8000 ? 1 : 0;
      break;
    }
    case ALUOP.SUB: {
      const s = a - b;
      r = s & 0xffff;
      c = s < 0 ? 1 : 0;
      v = (a ^ b) & (a ^ r) & 0x8000 ? 1 : 0;
      break;
    }
    case ALUOP.SBC: {
      const s = a - b - cin;
      r = s & 0xffff;
      c = s < 0 ? 1 : 0;
      v = (a ^ b) & (a ^ r) & 0x8000 ? 1 : 0;
      break;
    }
    case ALUOP.AND:
      r = a & b;
      break;
    case ALUOP.OR:
      r = a | b;
      break;
    case ALUOP.XOR:
      r = a ^ b;
      break;
    case ALUOP.NOT:
      r = ~a & 0xffff;
      break;
    case ALUOP.SHL: {
      const sh = b & 15;
      r = (a << sh) & 0xffff;
      c = sh ? (a >>> (16 - sh)) & 1 : 0;
      break;
    }
    case ALUOP.SHR: {
      const sh = b & 15;
      r = a >>> sh;
      c = sh ? (a >>> (sh - 1)) & 1 : 0;
      break;
    }
    case ALUOP.SAR: {
      const sh = b & 15;
      r = (((a << 16) >> 16) >> sh) & 0xffff;
      c = sh ? (a >>> (sh - 1)) & 1 : 0;
      break;
    }
    case ALUOP.PASSA:
      r = a;
      break;
    case ALUOP.PASSB:
      r = b;
      break;
    default:
      r = 0;
  }
  if (op === FASTFAULT.aluOp) r = (r ^ 0x0001) & 0xffff; // injected defect
  return r | ((r === 0 ? 1 : 0) << 16) | (c << 17) | ((r >>> 15) << 18) | (v << 19);
}

export interface RunResult {
  cycles: number;
  instructions: number;
  stop: '' | 'breakpoint' | 'halted' | 'waiting' | 'limit';
}

export class FastCPU {
  readonly m: Machine;
  breakpoints: Set<number> | null = null;

  constructor(m: Machine) {
    this.m = m;
  }

  /** Execute one boundary-to-boundary unit: an interrupt entry, an instruction, or a wait slice. */
  step(limit = Infinity): void {
    const m = this.m;
    const dev = m.dev;
    if (m.state !== 'running' && m.state !== 'waiting') return;
    if (m.cycles >= dev.nextTick) dev.tick(m.cycles);
    if (dev.powerRequest) {
      m.servicePower();
      return;
    }
    if (m.state === 'waiting') {
      this.waitSlice(limit);
      return;
    }
    if (m.flags & F.IE && dev.pending & dev.mask) {
      this.enterTrap(dev.irqVector(), false);
      return;
    }
    this.execute();
  }

  /** Idle inside a WAIT instruction until an interrupt is pending (or `limit`). */
  private waitSlice(limit: number): void {
    const before = this.m.cycles;
    this.idle(limit);
    this.m.idleCycles += this.m.cycles - before;
  }

  private idle(limit: number): void {
    const m = this.m;
    const dev = m.dev;
    // Each idle cycle: advance one cycle, let devices run, then look for an
    // interrupt (exactly what the precise executor does cycle by cycle).
    const next = dev.pending & dev.mask ? m.cycles + 1 : dev.nextTick;
    if (next === Infinity) {
      if (limit !== Infinity) m.cycles = Math.max(m.cycles, limit);
      return;
    }
    const target = Math.max(m.cycles + 1, next);
    if (target > limit) {
      m.cycles = Math.max(m.cycles, limit);
      return;
    }
    m.cycles = target;
    dev.tick(m.cycles);
    if (dev.pending & dev.mask) {
      m.state = 'running';
      m.instret++;
    }
  }

  /** Interrupt / trap entry (the 12-cycle TRAP microsequence, 13 for faults). */
  enterTrap(vec: number, isFault: boolean): void {
    const m = this.m;
    let cyc = m.cycles;
    if (isFault) {
      m.pc = m.ipc;
      cyc += 1;
    }
    const old = m.flags;
    m.setFlags(old & ~(F.U | F.IE));
    cyc += 5;
    const a1 = (m.r[7] - 1) & 0xffff;
    if (a1 < MEM.ROM_END) return this.doubleFault(cyc, vec);
    m.store(a1, old);
    cyc += 3;
    const a2 = (a1 - 1) & 0xffff;
    if (a2 < MEM.ROM_END) return this.doubleFault(cyc, vec);
    m.store(a2, m.pc);
    m.r[7] = a2;
    cyc += 4;
    m.cause = vec;
    const h = m.load(MEM.IVT_BASE + vec);
    m.cycles = cyc;
    if (h === 0) {
      m.state = 'fault';
      m.haltReason = `unhandled trap ${VEC_NAMES[vec] ?? vec} (vector ${vec} is empty) at PC=${hex(m.pc)}`;
      return;
    }
    m.pc = h;
  }

  private doubleFault(cyc: number, vec: number): void {
    const m = this.m;
    m.cycles = cyc;
    m.state = 'fault';
    m.haltReason = `double fault: stack push failed while entering trap ${VEC_NAMES[vec] ?? vec}`;
  }

  private fault(vec: number, cost: number, addr = -1): void {
    const m = this.m;
    if (addr >= 0) m.faddr = addr;
    m.cycles += cost - FAULT_CYCLES;
    this.enterTrap(vec, true);
  }

  /** Execute one instruction starting at PC. */
  execute(): void {
    const m = this.m;
    const r = m.r;
    const c0 = m.cycles;
    const user = (m.flags & F.U) !== 0;
    const pc = m.pc;
    m.ipc = pc;
    if (user && pc < MEM.USER_START) return this.fault(VEC.PROT, FETCH_FAULT_COST, pc);
    const w = m.load(pc);
    let npc = (pc + 1) & 0xffff;
    m.pc = npc;
    if (ILLEGAL[w]) return this.fault(VEC.ILLEGAL, DECODE_FAULT_COST);
    if (user && PRIV[w]) return this.fault(VEC.PRIV, DECODE_FAULT_COST);
    const major = w >>> 12;
    const rd = (w >>> 9) & 7;
    const rs = (w >>> 6) & 7;
    const minor = w & 63;
    let imm = 0;

    switch (major) {
      case MAJOR.SYS:
        switch (minor) {
          case SYSOP.NOP:
            break;
          case SYSOP.HALT:
            m.state = 'halted';
            m.haltReason = 'HALT instruction';
            break;
          case SYSOP.WAIT:
            m.cycles = c0 + COST[w];
            if (!(m.dev.pending & m.dev.mask)) {
              m.state = 'waiting';
              return; // instret counted when the wait completes
            }
            m.instret++;
            return;
          case SYSOP.EI:
            m.flags |= F.IE;
            break;
          case SYSOP.DI:
            m.flags &= ~F.IE;
            break;
          case SYSOP.SYS:
          case SYSOP.BRK:
            m.cycles = c0 + FETCH_CYCLES;
            m.instret++;
            this.enterTrap(minor === SYSOP.SYS ? VEC.SYSCALL : VEC.BREAK, false);
            return;
          case SYSOP.IRET: {
            const sp = r[7];
            const newPc = m.load(sp);
            const newFlags = m.load((sp + 1) & 0xffff);
            r[7] = (sp + 2) & 0xffff;
            m.setFlags(newFlags);
            m.pc = newPc;
            break;
          }
        }
        break;

      case MAJOR.ALU:
      case MAJOR.ALUI: {
        let b: number;
        if (major === MAJOR.ALUI) {
          if (user && npc < MEM.USER_START) return this.fault(VEC.PROT, IMM_FAULT_COST, npc);
          b = m.load(npc);
          npc = (npc + 1) & 0xffff;
          m.pc = npc;
        } else b = r[rs];
        const a = r[rd];
        if (minor === FN.MOV) {
          r[rd] = b;
          break;
        }
        if (minor === FN.MUL) {
          const p = Math.imul(a, b) & 0xffff;
          r[rd] = p;
          m.flags = (m.flags & ~15) | (p === 0 ? F.Z : 0) | (p & 0x8000 ? F.N : 0);
          break;
        }
        let res: number;
        if (minor === FN.NEG) res = aluPacked(ALUOP.SUB, 0, a, 0);
        else res = aluPacked(FN_TO_ALU[minor], a, b, (m.flags & F.C) >>> 1);
        if (minor !== FN.CMP && minor !== FN.TEST) r[rd] = res & 0xffff;
        m.flags = (m.flags & ~15) | ((res >>> 16) & 15);
        break;
      }

      case MAJOR.LD:
      case MAJOR.ST: {
        let addr: number;
        if (minor === AMODE.REG) addr = r[rs];
        else {
          if (user && npc < MEM.USER_START) return this.fault(VEC.PROT, IMM_FAULT_COST, npc);
          imm = m.load(npc);
          npc = (npc + 1) & 0xffff;
          m.pc = npc;
          addr = minor === AMODE.REGOFF ? (r[rs] + imm) & 0xffff : imm;
        }
        if (major === MAJOR.LD) {
          if (user && addr < MEM.USER_START) return this.fault(VEC.PROT, DATA_FAULT_COST[w], addr);
          r[rd] = m.load(addr);
        } else {
          const f = m.writeFault(addr);
          if (f) return this.fault(f, DATA_FAULT_COST[w], addr);
          m.store(addr, r[rd]);
        }
        break;
      }

      case MAJOR.STACK: {
        const sp = r[7];
        if (minor === STACKOP.PUSH) {
          const a = (sp - 1) & 0xffff;
          const f = m.writeFault(a);
          if (f) return this.fault(f, DATA_FAULT_COST[w], a);
          m.store(a, r[rd]);
          r[7] = a;
        } else {
          if (user && sp < MEM.USER_START) return this.fault(VEC.PROT, DATA_FAULT_COST[w], sp);
          const v = m.load(sp);
          r[7] = (sp + 1) & 0xffff;
          r[rd] = v;
        }
        break;
      }

      case MAJOR.JMP: {
        let target: number;
        if (minor & 16) target = r[rd];
        else {
          if (user && npc < MEM.USER_START) return this.fault(VEC.PROT, IMM_FAULT_COST, npc);
          target = m.load(npc);
          npc = (npc + 1) & 0xffff;
          m.pc = npc;
        }
        if (COND_TABLE[((minor & 15) << 4) | (m.flags & 15)]) m.pc = target;
        break;
      }

      case MAJOR.CALL: {
        let target: number;
        if (minor & 16) target = r[rd];
        else {
          if (user && npc < MEM.USER_START) return this.fault(VEC.PROT, IMM_FAULT_COST, npc);
          target = m.load(npc);
          npc = (npc + 1) & 0xffff;
          m.pc = npc;
        }
        const a = (r[7] - 1) & 0xffff;
        const f = m.writeFault(a);
        if (f) return this.fault(f, DATA_FAULT_COST[w], a);
        m.store(a, npc);
        r[7] = a;
        m.pc = target;
        break;
      }

      case MAJOR.RET: {
        const sp = r[7];
        if (user && sp < MEM.USER_START) return this.fault(VEC.PROT, DATA_FAULT_COST[w], sp);
        const v = m.load(sp);
        r[7] = (sp + 1) & 0xffff;
        m.pc = v;
        break;
      }

      case MAJOR.IN:
        r[rd] = m.dev.read(minor, c0) & 0xffff;
        break;

      case MAJOR.OUT:
        m.dev.write(minor, r[rd], c0);
        break;

      case MAJOR.MFSR: {
        let v = 0;
        switch (minor) {
          case SR.FLAGS: v = m.flags; break;
          case SR.USP: v = m.usp; break;
          case SR.KSP: v = m.ksp; break;
          case SR.CAUSE: v = m.cause; break;
          case SR.FADDR: v = m.faddr; break;
        }
        r[rd] = v;
        break;
      }

      case MAJOR.MTSR: {
        const v = r[rd];
        switch (minor) {
          case SR.FLAGS: m.setFlags(v); break;
          case SR.USP: m.usp = v; break;
          case SR.KSP: m.ksp = v; break;
        }
        break;
      }
    }
    m.cycles = c0 + COST[w];
    m.instret++;
  }

  /** Run for up to `budget` cycles. */
  run(budget: number, maxInstructions = Infinity): RunResult {
    const m = this.m;
    const start = m.cycles;
    const startInstr = m.instret;
    const limit = start + budget;
    const bp = this.breakpoints && this.breakpoints.size ? this.breakpoints : null;
    let first = true;
    let stop: RunResult['stop'] = 'limit';
    while (m.cycles < limit) {
      if (m.instret - startInstr >= maxInstructions) break;
      const st = m.state;
      if (st === 'running') {
        if (bp && !first && bp.has(m.pc) && !(m.flags & F.IE && m.dev.pending & m.dev.mask)) {
          stop = 'breakpoint';
          break;
        }
        this.step(limit);
      } else if (st === 'waiting') {
        const before = m.cycles;
        this.step(limit);
        if (m.state === 'waiting' && m.cycles === before) {
          stop = 'waiting';
          break;
        }
      } else {
        stop = 'halted';
        break;
      }
      first = false;
    }
    if (m.state === 'halted' || m.state === 'fault' || m.state === 'poweroff') stop = 'halted';
    return { cycles: m.cycles - start, instructions: m.instret - startInstr, stop };
  }
}

export function hex(v: number, digits = 4): string {
  return '0x' + (v >>> 0).toString(16).toUpperCase().padStart(digits, '0');
}
