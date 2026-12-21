/**
 * Precise observation mode: the Z16 executed one clock cycle at a time.
 *
 * Every cycle applies one micro-operation from microcode.ts: source
 * registers drive the X and Y buses, the ALU — the actual NAND network from
 * logic/chips.ts, evaluated by the gate simulator — computes, and the result
 * bus is latched into the destination registers at the end of the cycle.
 * Memory is accessed through MAR/MDR; devices through IN/OUT.
 *
 * Shares the architectural state (Machine) with the fast executor.
 */
import { ALUOP, ALUOP_NAMES } from '../logic/chips';
import { GateALU, type AluTrace } from '../logic/alu';
import {
  COND_TABLE, F, MEM, REG_NAMES, SR, SR_NAMES, SYSOP, VEC, VEC_NAMES, classify, fieldMinor, fieldRd, fieldRs,
  isPrivileged, PORT_NAMES,
} from '../isa/isa';
import type { Machine } from '../machine/machine';
import { execSeqCached, FAULT_PREFIX, FETCH, TRAP, type Dst, type MicroOp, type Stage, type XSrc, type YSrc } from './microcode';
import { hex } from './fast';

export interface CycleRecord {
  /** Clocks completed before this one (0 for the first clock after reset); screens show cycle + 1, "the n-th clock". */
  cycle: number;
  stage: Stage;
  rtl: string;
  ipc: number;
  ir: number;
  x?: { src: string; val: number };
  y?: { src: string; val: number };
  aluOp?: number;
  aluName?: string;
  cin?: number;
  z?: number;
  aluFlags?: { z: number; n: number; c: number; v: number };
  aluTrace?: AluTrace | null;
  writes: { dst: string; val: number }[];
  mem?: { op: 'fetch' | 'operand' | 'read' | 'write'; addr: number; val: number };
  io?: { op: 'in' | 'out'; port: number; val: number };
  signals: string[];
  flagsWritten: boolean;
  condition?: boolean;
  fault?: string;
  /** The instruction (or trap entry) finished with this cycle. */
  done: boolean;
  /** Program-visible registers after the cycle. */
  after?: { r: number[]; pc: number; flags: number };
}

type Phase = 'boundary' | 'instr' | 'trap';

export class MicroCPU {
  readonly m: Machine;
  readonly alu: GateALU;
  // internal (non-architectural) registers
  ir = 0;
  mar = 0;
  mdr = 0;
  tmp = 0;
  t1 = 0;
  t2 = 0;
  /** Vector number of the trap currently being entered. */
  vecn = 0;
  private seq: MicroOp[] = [];
  private upc = 0;
  private phase: Phase = 'boundary';
  private c0 = 0;
  /** Build a CycleRecord for every cycle (needed for visualisation). */
  recording = true;
  /** Capture full-adder level detail of each ALU operation. */
  aluTracing = false;
  history: CycleRecord[] = [];
  historyLimit = 2000;
  last: CycleRecord | null = null;
  breakpoints: Set<number> | null = null;

  constructor(m: Machine, alu?: GateALU) {
    this.m = m;
    this.alu = alu ?? new GateALU(16);
  }

  /**
   * 주어진 마이크로 연산 목록을 그 순서대로 한 클록씩 실행한다 (Journey: "제어 장치가
   * 되어 보기"). 보통은 IR을 채우는 순간 해독기가 다음 마이크로 연산들을 고르지만,
   * 여기서는 목록 자체가 제어 신호의 순서다. 명령 경계에서 시작해 경계로 돌아온다.
   */
  runScript(ops: MicroOp[]): CycleRecord[] {
    const recs: CycleRecord[] = [];
    this.scripted = true;
    this.seq = ops;
    this.upc = 0;
    this.phase = 'instr';
    try {
      while (this.upc < this.seq.length && this.m.state === 'running') {
        const r = this.step();
        if (!r) break;
        recs.push(r);
      }
    } finally {
      this.scripted = false;
      this.sync();
    }
    return recs;
  }
  private scripted = false;

  /** Re-synchronise after the machine was reset or driven by the other executor. */
  sync(): void {
    this.seq = [];
    this.upc = 0;
    this.phase = 'boundary';
  }

  get atBoundary(): boolean {
    return this.upc >= this.seq.length;
  }

  /** Micro-operations of the instruction in progress (for display). */
  get currentSequence(): { seq: MicroOp[]; upc: number; phase: Phase } {
    return { seq: this.seq, upc: this.upc, phase: this.phase };
  }

  private reg(i: number): number {
    return this.m.r[i];
  }

  private srcX(s: XSrc): number {
    const m = this.m;
    switch (s) {
      case 'RD': return this.reg(fieldRd(this.ir));
      case 'RS': return this.reg(fieldRs(this.ir));
      case 'SP': return m.r[7];
      case 'PC': return m.pc;
      case 'MDR': return this.mdr;
      case 'MAR': return this.mar;
      case 'TMP': return this.tmp;
      case 'T1': return this.t1;
      case 'T2': return this.t2;
      case 'ZERO': return 0;
      case 'FLAGS': return m.flags;
      case 'IPC': return m.ipc;
      case 'VEC': return (MEM.IVT_BASE + this.vecn) & 0xffff;
      case 'SR': {
        switch (fieldMinor(this.ir)) {
          case SR.FLAGS: return m.flags;
          case SR.USP: return m.usp;
          case SR.KSP: return m.ksp;
          case SR.CAUSE: return m.cause;
          case SR.FADDR: return m.faddr;
        }
        return 0;
      }
    }
  }

  private srcY(s: YSrc): number {
    switch (s) {
      case 'RS': return this.reg(fieldRs(this.ir));
      case 'RD': return this.reg(fieldRd(this.ir));
      case 'MDR': return this.mdr;
      case 'ONE': return 1;
      case 'ZERO': return 0;
      case 'TMP': return this.tmp;
      case 'T1': return this.t1;
    }
  }

  private write(d: Dst, v: number): void {
    const m = this.m;
    v &= 0xffff;
    switch (d) {
      case 'RD': m.r[fieldRd(this.ir)] = v; break;
      case 'SP': m.r[7] = v; break;
      case 'PC': m.pc = v; break;
      case 'MAR': this.mar = v; break;
      case 'MDR': this.mdr = v; break;
      case 'TMP': this.tmp = v; break;
      case 'T1': this.t1 = v; break;
      case 'T2': this.t2 = v; break;
      case 'IPC': m.ipc = v; break;
      case 'FLAGS': m.setFlags(v); break;
      case 'SR':
        switch (fieldMinor(this.ir)) {
          case SR.FLAGS: m.setFlags(v); break;
          case SR.USP: m.usp = v; break;
          case SR.KSP: m.ksp = v; break;
        }
        break;
    }
  }

  private dstName(d: Dst): string {
    if (d === 'RD') return REG_NAMES[fieldRd(this.ir)];
    if (d === 'SR') return SR_NAMES[fieldMinor(this.ir)] ?? 'SR';
    return d;
  }

  private srcName(s: XSrc | YSrc): string {
    if (s === 'RD') return REG_NAMES[fieldRd(this.ir)];
    if (s === 'RS') return REG_NAMES[fieldRs(this.ir)];
    if (s === 'SR') return SR_NAMES[fieldMinor(this.ir)] ?? 'SR';
    if (s === 'VEC') return 'IVT+n';
    return s;
  }

  private resolveText(rtl: string): string {
    const ir = this.ir;
    let t = rtl.replace(/\bRd\b/g, REG_NAMES[fieldRd(ir)]).replace(/\bRs\b/g, REG_NAMES[fieldRs(ir)]);
    if (t.includes('SR')) t = t.replace(/\bSR\b/g, SR_NAMES[fieldMinor(ir)] ?? 'SR');
    if (t.includes('IO[port]')) t = t.replace('IO[port]', `IO[${PORT_NAMES[fieldMinor(ir)] ?? hex(fieldMinor(ir), 2)}]`);
    if (t.includes('IVT + n')) t = t.replace('CAUSE ← n', `CAUSE ← ${this.vecn}`).replace('IVT + n', `IVT + ${this.vecn} (${VEC_NAMES[this.vecn] ?? '?'})`);
    return t;
  }

  /** Begin a trap sequence (fault ⇒ restart at the faulting instruction). */
  private startTrap(vec: number, fault: boolean): void {
    this.vecn = vec;
    this.seq = fault ? [...FAULT_PREFIX, ...TRAP] : TRAP;
    this.upc = 0;
    this.phase = 'trap';
  }

  /**
   * Advance the machine by exactly one clock cycle.
   * Returns a record of what happened (null when the CPU is stopped).
   */
  step(): CycleRecord | null {
    const m = this.m;
    const dev = m.dev;
    if (m.state !== 'running' && m.state !== 'waiting') return null;

    if (m.state === 'waiting') return this.idleCycle();

    if (this.upc >= this.seq.length) {
      // Instruction boundary: devices, power requests, interrupts.
      if (m.cycles >= dev.nextTick) dev.tick(m.cycles);
      if (dev.powerRequest) {
        m.servicePower();
        this.sync();
        if (m.state !== 'running') return null;
      }
      this.c0 = m.cycles;
      if (m.flags & F.IE && dev.pending & dev.mask) {
        this.startTrap(dev.irqVector(), false);
      } else {
        this.seq = FETCH;
        this.upc = 0;
        this.phase = 'instr';
      }
    }

    const op = this.seq[this.upc];
    const rec: CycleRecord | null = this.recording
      ? { cycle: m.cycles, stage: op.stage, rtl: this.resolveText(op.rtl), ipc: m.ipc, ir: this.ir, writes: [], signals: [], flagsWritten: false, done: false }
      : null;

    // ── ALU ──
    let z = 0;
    let aluFlags = 0;
    if (op.alu) {
      const x = op.alu.x ? this.srcX(op.alu.x) : 0;
      const y = op.alu.y ? this.srcY(op.alu.y) : 0;
      const aop = op.alu.op === 'FN' ? 0 : op.alu.op;
      const cin = op.alu.cin ? (m.flags & F.C ? 1 : 0) : 0;
      const res = this.alu.compute(aop, x, y, cin, this.aluTracing && !!rec);
      z = res.r;
      aluFlags = res.z | (res.c << 1) | (res.n << 2) | (res.v << 3);
      if (rec) {
        if (op.alu.x) {
          rec.x = { src: this.srcName(op.alu.x), val: x };
          rec.signals.push(`X←${rec.x.src}`);
        }
        if (op.alu.y) {
          rec.y = { src: this.srcName(op.alu.y), val: y };
          rec.signals.push(`Y←${rec.y.src}`);
        }
        rec.aluOp = aop;
        rec.aluName = ALUOP_NAMES[aop];
        rec.cin = cin;
        rec.z = z;
        rec.aluFlags = { z: res.z, n: res.n, c: res.c, v: res.v };
        rec.aluTrace = this.aluTracing ? this.alu.lastTrace : null;
        rec.signals.push(`ALU=${ALUOP_NAMES[aop]}`);
      }
    }

    // ── memory / IO (may fault; a faulting cycle commits nothing) ──
    let memValue = -1;
    if (op.mem) {
      const addr = this.mar;
      if (op.mem === 'WRITE') {
        const f = m.writeFault(addr);
        if (f) return this.memFault(rec, f, addr);
        m.store(addr, this.mdr);
        if (rec) {
          rec.mem = { op: 'write', addr, val: this.mdr };
          rec.signals.push('MEM WR');
        }
      } else {
        const f = m.readFault(addr);
        if (f) return this.memFault(rec, f, addr);
        memValue = m.load(addr);
        if (rec) {
          rec.mem = { op: op.mem === 'FETCH' ? 'fetch' : op.mem === 'OPERAND' ? 'operand' : 'read', addr, val: memValue };
          rec.signals.push('MEM RD');
        }
      }
    }
    if (op.io) {
      const port = fieldMinor(this.ir);
      if (op.io === 'IN') {
        memValue = dev.read(port, this.c0) & 0xffff;
        if (rec) {
          rec.io = { op: 'in', port, val: memValue };
          rec.signals.push('IO RD');
        }
      } else {
        dev.write(port, this.mdr, this.c0);
        if (rec) {
          rec.io = { op: 'out', port, val: this.mdr };
          rec.signals.push('IO WR');
        }
      }
    }

    // ── conditional write enable ──
    let enable = true;
    if (op.cond === 'BRANCH') {
      enable = COND_TABLE[((fieldMinor(this.ir) & 15) << 4) | (m.flags & 15)] === 1;
      if (rec) rec.condition = enable;
    } else if (op.cond === 'MULBIT') {
      enable = (this.t2 & 1) === 1;
      if (rec) rec.condition = enable;
    }

    // ── actions that inspect values before the clock edge ──
    if (op.action === 'CHECKVEC' && this.mdr === 0) {
      enable = false;
      m.state = 'fault';
      m.haltReason = `unhandled trap ${VEC_NAMES[this.vecn] ?? this.vecn} (vector ${this.vecn} is empty) at PC=${hex(m.pc)}`;
      if (rec) rec.fault = m.haltReason;
    }

    // ── clock edge: latch results ──
    if (op.dst && enable) {
      for (const d of op.dst) {
        this.write(d, z);
        if (rec) {
          rec.writes.push({ dst: this.dstName(d), val: z });
          rec.signals.push(`LOAD ${this.dstName(d)}`);
        }
      }
    }
    if (op.flags) {
      m.flags = (m.flags & ~15) | aluFlags;
      if (rec) {
        rec.flagsWritten = true;
        rec.signals.push('FLAGS WE');
      }
    }
    if (memValue >= 0) {
      this.mdr = memValue;
      if (rec) rec.writes.push({ dst: 'MDR', val: memValue });
    }
    switch (op.action) {
      case 'HALT':
        m.state = 'halted';
        m.haltReason = 'HALT instruction';
        break;
      case 'EI':
        m.flags |= F.IE;
        break;
      case 'DI':
        m.flags &= ~F.IE;
        break;
      case 'KMODE':
        m.setFlags(m.flags & ~(F.U | F.IE));
        if (rec) rec.signals.push('MODE←KERNEL');
        break;
      case 'CAUSE':
        m.cause = this.vecn;
        break;
    }
    m.cycles++;

    if (op.irLoad) {
      this.ir = this.mdr;
      if (rec) {
        rec.ir = this.ir;
        rec.signals.push('IR LOAD');
        rec.writes.push({ dst: 'IR', val: this.ir });
      }
      if (!this.scripted) this.decode();
    }
    this.upc++;

    // ── WAIT: hold the instruction open until an interrupt is pending ──
    if (op.action === 'WAIT') {
      if (!(dev.pending & dev.mask)) {
        this.upc--; // stay on the WAIT micro-op
        m.state = 'waiting';
      }
    }

    if (this.upc >= this.seq.length && m.state !== 'waiting') {
      if (this.phase === 'instr') {
        const k = classify(this.ir);
        if (k !== 'sys' && k !== 'brk') m.instret++;
      }
      this.phase = 'boundary';
      if (rec) rec.done = true;
    }
    if (m.state === 'fault' || m.state === 'halted') {
      this.upc = this.seq.length;
      if (rec) rec.done = true;
    }
    return this.finish(rec);
  }

  private finish(rec: CycleRecord | null): CycleRecord | null {
    if (rec) {
      const m = this.m;
      rec.after = { r: Array.from(m.r.subarray(0, 8)), pc: m.pc, flags: m.flags };
      this.last = rec;
      this.history.push(rec);
      if (this.history.length > this.historyLimit) this.history.splice(0, this.history.length - this.historyLimit);
    }
    return rec;
  }

  /** After IR is loaded: choose the execute microsequence. */
  private decode(): void {
    const m = this.m;
    const w = this.ir;
    const k = classify(w);
    if (k === 'illegal' || (m.flags & F.U && isPrivileged(w))) {
      this.startTrap(k === 'illegal' ? VEC.ILLEGAL : VEC.PRIV, true);
      this.upc = -1; // the caller's increment lands on the first micro-op
      return;
    }
    if (k === 'sys' || k === 'brk') {
      m.instret++; // a system call completes by trapping
      this.vecn = (w & 63) === SYSOP.SYS ? VEC.SYSCALL : VEC.BREAK;
      this.seq = TRAP;
      this.upc = -1; // incremented to 0 by the caller
      this.phase = 'trap';
      return;
    }
    this.seq = execSeqCached(w);
    this.upc = -1;
    this.phase = 'instr';
  }

  private memFault(rec: CycleRecord | null, vec: number, addr: number): CycleRecord | null {
    const m = this.m;
    m.cycles++;
    if (this.phase === 'trap') {
      m.state = 'fault';
      m.haltReason = `double fault: stack push failed while entering trap ${VEC_NAMES[this.vecn] ?? this.vecn}`;
      this.upc = this.seq.length;
      if (rec) {
        rec.fault = m.haltReason;
        rec.done = true;
      }
      return this.finish(rec);
    }
    m.faddr = addr;
    this.startTrap(vec, true);
    if (rec) {
      rec.fault = `${VEC_NAMES[vec]} fault at address ${hex(addr)}`;
      rec.signals.push('FAULT');
    }
    return this.finish(rec);
  }

  /** One idle cycle inside WAIT. */
  private idleCycle(): CycleRecord | null {
    const m = this.m;
    const dev = m.dev;
    const rec: CycleRecord | null = this.recording
      ? { cycle: m.cycles, stage: 'I', rtl: 'idle — waiting for an interrupt', ipc: m.ipc, ir: this.ir, writes: [], signals: ['IDLE'], flagsWritten: false, done: false }
      : null;
    m.cycles++;
    m.idleCycles++;
    dev.tick(m.cycles);
    if (dev.pending & dev.mask) {
      m.state = 'running';
      this.upc++;
      m.instret++;
      this.phase = 'boundary';
      if (rec) rec.done = true;
    }
    return this.finish(rec);
  }

  /** Run cycles until the current instruction completes. */
  stepInstruction(maxCycles = 100000): number {
    let n = 0;
    do {
      const r = this.step();
      n++;
      if (!r && this.m.state !== 'running') break;
      if (this.m.state === 'waiting') break;
    } while (!this.atBoundary && n < maxCycles);
    return n;
  }

  /** Run whole instructions for up to `cycles` cycles (stops at breakpoints). */
  run(cycles: number): { cycles: number; stop: '' | 'breakpoint' | 'halted' | 'waiting' | 'limit' } {
    const m = this.m;
    const start = m.cycles;
    let first = true;
    while (m.cycles - start < cycles) {
      if (m.state === 'halted' || m.state === 'fault' || m.state === 'poweroff') return { cycles: m.cycles - start, stop: 'halted' };
      if (this.atBoundary && !first && this.breakpoints?.has(m.pc) && m.state === 'running') return { cycles: m.cycles - start, stop: 'breakpoint' };
      if (m.state === 'waiting' && m.dev.nextTick === Infinity && !(m.dev.pending & m.dev.mask)) return { cycles: m.cycles - start, stop: 'waiting' };
      this.step();
      first = false;
    }
    return { cycles: m.cycles - start, stop: 'limit' };
  }
}

export { ALUOP };
