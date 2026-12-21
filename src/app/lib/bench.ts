/**
 * The debugger's machine ("bench"): a Z16 on the workbench, driven one
 * clock, one instruction or many instructions at a time. Both executors
 * share the machine; the precise one records every micro-operation so the
 * IDE can show what the hardware did.
 */
import { Machine } from '../../core/machine/machine';
import { FastCPU } from '../../core/cpu/fast';
import { MicroCPU, type CycleRecord } from '../../core/cpu/micro';
import { GateALU } from '../../core/logic/alu';
import { F, MEM } from '../../core/isa/isa';
import { disassembleOne } from '../../core/asm/disassembler';
import type { AsmResult, SourceLoc } from '../../core/asm/assembler';
import type { FnInfo } from '../../core/seed/sema';
import type { IdeBuild } from './ideBuild';

let alu: GateALU | null = null;
export function sharedGateAlu(): GateALU {
  return (alu ??= new GateALU(16));
}

export interface FnEntry {
  name: string;
  addr: number;
  info?: FnInfo;
}

export interface StackFrame {
  fn: string;
  pc: number;
  fp: number;
  args: { name: string; value: number }[];
  loc?: SourceLoc;
}

export type StopReason = 'loaded' | 'breakpoint' | 'halted' | 'fault' | 'paused' | 'step' | 'waiting' | 'poweroff';

const HIST = 256;

export class Bench {
  m: Machine;
  fast: FastCPU;
  micro: MicroCPU;
  b: IdeBuild | null = null;
  fns: FnEntry[] = [];
  breakpoints = new Set<number>();
  /** Ring buffer of the PCs of executed instructions. */
  private hist = new Int32Array(HIST);
  private histPos = 0;
  private histN = 0;
  private lastExec: 'fast' | 'micro' = 'fast';
  /** Clock cycles of the last instruction stepped with the precise executor. */
  cycles: CycleRecord[] = [];
  stop: StopReason = 'loaded';
  /** Instruction count when the program was loaded or last stopped (for "new" memory marks). */
  markInstret = 0;
  mode: 'program' | 'system' = 'program';

  constructor() {
    this.m = new Machine(16);
    this.fast = new FastCPU(this.m);
    this.micro = new MicroCPU(this.m, sharedGateAlu());
  }

  private attach(m: Machine): void {
    this.m = m;
    this.fast = new FastCPU(m);
    this.micro = new MicroCPU(m, sharedGateAlu());
    this.micro.recording = true;
    this.micro.historyLimit = 400;
    m.onReset = () => this.micro.sync();
  }

  /** Put a program straight into memory and point the CPU at its entry. */
  loadProgram(b: IdeBuild): void {
    const a = b.asm!;
    const m = new Machine(16);
    m.reset();
    for (const [addr, w] of a.memory) {
      if (addr < MEM.ROM_END) m.rom[addr] = w;
      m.mem[addr] = w;
    }
    m.pc = a.entry ?? a.symbols.get('start') ?? a.origin;
    m.r[7] = MEM.USER_STACK_TOP; // the SEED start-up code sets its own stack anyway
    this.attach(m);
    this.mode = 'program';
    this.setBuild(b);
  }

  /** Boot the whole system (boot ROM → kernel from disk → shell). */
  loadSystem(b: IdeBuild, rom: Uint16Array, disk: Uint16Array): void {
    const m = new Machine(disk.length / 256, disk);
    m.loadROM(rom);
    m.reset();
    this.attach(m);
    this.mode = 'system';
    this.setBuild(b);
  }

  private setBuild(b: IdeBuild): void {
    this.b = b;
    this.cycles = [];
    this.histN = this.histPos = 0;
    this.lastExec = 'fast';
    this.stop = 'loaded';
    this.markInstret = 0;
    this.fns = functionTable(b);
  }

  // ── execution ──────────────────────────────────────────────

  get alive(): boolean {
    return this.m.state === 'running' || this.m.state === 'waiting';
  }

  private record(pc: number): void {
    this.hist[this.histPos] = pc;
    this.histPos = (this.histPos + 1) % HIST;
    if (this.histN < HIST) this.histN++;
  }

  /** Finish an instruction the precise executor left half done. */
  private toBoundary(): void {
    this.cycles = []; // the fast executor records no clock cycles
    if (this.lastExec === 'micro' && !this.micro.atBoundary) {
      let guard = 0;
      while (!this.micro.atBoundary && this.alive && guard++ < 10000) this.micro.step();
    }
    this.lastExec = 'fast';
  }

  private stateStop(): StopReason | null {
    const st = this.m.state;
    if (st === 'halted') return 'halted';
    if (st === 'fault') return 'fault';
    if (st === 'poweroff') return 'poweroff';
    const dev = this.m.dev;
    if (st === 'waiting' && dev.nextTick === Infinity && !(dev.pending & dev.mask)) return 'waiting';
    return null;
  }

  /**
   * Run up to `maxInstr` instructions (or `maxMs` of wall time) with the fast
   * executor. Returns why it stopped, or null if it can keep going. While the
   * CPU idles in WAIT it may only reach cycle `idleUntil`, so a waiting system
   * keeps real time (computing still runs at full speed).
   */
  run(maxInstr: number, maxMs = 12, idleUntil = Infinity): StopReason | null {
    this.toBoundary();
    const m = this.m;
    const bp = this.breakpoints;
    const t0 = performance.now();
    let first = true;
    for (let n = 0; n < maxInstr; n++) {
      const s = this.stateStop();
      if (s) return (this.stop = s);
      if (m.state === 'running') {
        const irq = m.flags & F.IE && m.dev.pending & m.dev.mask;
        if (!first && !irq && bp.size && bp.has(m.pc)) return (this.stop = 'breakpoint');
        if (!irq) this.record(m.pc);
      } else if (m.cycles >= idleUntil) break; // idle time is not skipped faster than real time
      this.fast.step(Math.min(m.cycles + 2_000_000, idleUntil));
      first = false;
      if ((n & 1023) === 1023 && performance.now() - t0 > maxMs) break;
    }
    const s = this.stateStop();
    return s ? (this.stop = s) : null;
  }

  /** One whole instruction, clock by clock, with every cycle recorded. */
  stepInstruction(): StopReason {
    const m = this.m;
    const s0 = this.stateStop();
    if (s0) return (this.stop = s0);
    if (this.lastExec === 'fast') this.micro.sync();
    this.lastExec = 'micro';
    this.micro.recording = true;
    this.micro.aluTracing = true;
    this.micro.history = [];
    if (this.micro.atBoundary && m.state === 'running') this.record(m.pc);
    let guard = 0;
    do {
      this.micro.step();
      if (m.state !== 'running') break;
    } while (!this.micro.atBoundary && guard++ < 10000);
    this.cycles = this.micro.history.slice();
    return (this.stop = this.stateStop() ?? 'step');
  }

  /** One clock cycle. */
  stepClock(): CycleRecord | null {
    const m = this.m;
    if (this.stateStop()) {
      this.stop = this.stateStop()!;
      return null;
    }
    if (this.lastExec === 'fast') this.micro.sync();
    this.lastExec = 'micro';
    this.micro.recording = true;
    this.micro.aluTracing = true;
    if (this.micro.atBoundary) {
      this.cycles = [];
      if (m.state === 'running') this.record(m.pc);
    }
    const rec = this.micro.step();
    if (rec) this.cycles.push(rec);
    this.stop = this.stateStop() ?? 'step';
    return rec;
  }

  /** Run until the current function returns (to the caller's next instruction). */
  stepOut(maxInstr = 5_000_000): StopReason | null {
    const fr = this.callStack();
    if (fr.length < 2) return this.run(maxInstr);
    const target = fr[1].pc;
    const fp = fr[1].fp;
    this.toBoundary();
    for (let n = 0; n < maxInstr; n++) {
      const s = this.stateStop();
      if (s) return (this.stop = s);
      if (n && this.m.pc === target && this.m.r[6] === fp) return (this.stop = 'step');
      if (n && this.breakpoints.has(this.m.pc)) return (this.stop = 'breakpoint');
      this.record(this.m.pc);
      this.fast.step(this.m.cycles + 2_000_000);
    }
    return null;
  }

  /**
   * Run until the next source line of this function or its caller (calls
   * made by the line run to completion: "step over").
   */
  stepLine(maxInstr = 2_000_000): StopReason | null {
    const b = this.b;
    if (!b?.asm) return this.stepInstruction();
    const map = b.asm.srcLines.size ? b.asm.srcLines : b.asm.asmLines;
    const here = map.get(this.m.pc);
    const fp0 = this.m.r[6];
    const sp0 = this.m.r[7];
    this.toBoundary();
    for (let n = 0; n < maxInstr; n++) {
      const s = this.stateStop();
      if (s) return (this.stop = s);
      if (n) {
        if (this.breakpoints.has(this.m.pc)) return (this.stop = 'breakpoint');
        const loc = map.get(this.m.pc);
        const fp = this.m.r[6];
        // same frame (FP unchanged, nothing pushed for a call) or back in the caller
        const sameFrame = fp === fp0 && this.m.r[7] >= sp0;
        const outer = fp > fp0;
        if (loc && (!here || loc.line !== here.line || loc.file !== here.file) && (sameFrame || outer)) return (this.stop = 'step');
      }
      if (this.m.state === 'running') this.record(this.m.pc);
      this.fast.step(this.m.cycles + 2_000_000);
    }
    return null;
  }

  // ── inspection ─────────────────────────────────────────────

  /**
   * The instruction to point at: the PC, except once the program has halted,
   * when the PC has already moved past the HALT and the HALT itself is shown.
   */
  get here(): number {
    if (this.m.state === 'halted' && this.histN > 0) return this.hist[(this.histPos - 1 + HIST) % HIST];
    return this.m.pc;
  }

  historyPcs(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.histN; i++) out.push(this.hist[(this.histPos - this.histN + i + HIST) % HIST]);
    return out;
  }

  locOf(addr: number): SourceLoc | undefined {
    const a = this.b?.asm;
    if (!a) return undefined;
    return a.srcLines.get(addr) ?? a.asmLines.get(addr);
  }

  asmLocOf(addr: number): SourceLoc | undefined {
    return this.b?.asm?.asmLines.get(addr);
  }

  fnAt(addr: number): FnEntry | null {
    let best: FnEntry | null = null;
    for (const f of this.fns) {
      if (f.addr <= addr && (!best || f.addr > best.addr)) best = f;
    }
    return best;
  }

  disasm(addr: number): string {
    return disassembleOne(this.m.mem[addr & 0xffff], this.m.mem[(addr + 1) & 0xffff], addr, this.symbolNames()).text;
  }

  private symCache: Map<number, string> | null = null;
  private symCacheFor: AsmResult | null = null;
  symbolNames(): Map<number, string> {
    const a = this.b?.asm;
    if (!a) return new Map();
    if (this.symCacheFor !== a) {
      this.symCache = labelNames(a);
      this.symCacheFor = a;
    }
    return this.symCache!;
  }

  /**
   * Walk the frame-pointer chain (SEED calling convention):
   *   [FP] = caller's FP, [FP+1] = return address, [FP+2+i] = argument i.
   * Right at a function's entry (before PUSH FP / MOV FP,SP) and at its RET
   * the frame is not set up, so the return address is read from the stack.
   */
  callStack(max = 24): StackFrame[] {
    const m = this.m;
    const out: StackFrame[] = [];
    let pc = m.pc;
    let fp = m.r[6];
    const sp = m.r[7];
    for (let depth = 0; depth < max; depth++) {
      const f = this.fnAt(pc);
      if (!f) break;
      let ready = true;
      let ret = 0;
      let nextFp = 0;
      let base = fp;
      if (depth === 0) {
        const off = pc - f.addr;
        const isRet = disassembleOne(m.mem[pc], 0, pc).mnemonic === 'RET';
        if (off === 0 || isRet) {
          ready = false;
          ret = m.mem[sp];
          nextFp = fp;
          base = (sp - 1) & 0xffff;
        } else if (off === 1) {
          ready = false;
          ret = m.mem[(sp + 1) & 0xffff];
          nextFp = fp;
          base = sp;
        }
      }
      if (ready) {
        ret = m.mem[(fp + 1) & 0xffff];
        nextFp = m.mem[fp];
        base = fp;
      }
      const args = f.info ? f.info.params.map((p) => ({ name: p.name, value: m.mem[(base + p.offset) & 0xffff] })) : [];
      out.push({ fn: f.name, pc, fp: ready ? fp : -1, args, loc: this.locOf(pc) ?? this.nearestLoc(pc) });
      if (f.name === 'main' || f.name.startsWith('__start') || f.name === 'reset') break;
      // the stack grows down, so the caller's frame must lie above this one
      if (ready && (nextFp === 0 || nextFp <= fp)) break;
      pc = ret;
      fp = nextFp;
    }
    return out;
  }

  private nearestLoc(pc: number): SourceLoc | undefined {
    for (let a = pc; a > pc - 4 && a >= 0; a--) {
      const l = this.locOf(a);
      if (l) return l;
    }
    return undefined;
  }

  /** Read a watch expression: register, [address], global or local variable. */
  watch(expr: string): { ok: boolean; value?: number; addr?: number; note?: string } {
    const m = this.m;
    const e = expr.trim();
    if (!e) return { ok: false, note: '' };
    const reg = /^(R[0-7]|FP|SP|PC|FLAGS)$/i.exec(e);
    if (reg) {
      const r = reg[1].toUpperCase();
      if (r === 'PC') return { ok: true, value: m.pc };
      if (r === 'FLAGS') return { ok: true, value: m.flags };
      const i = r === 'FP' ? 6 : r === 'SP' ? 7 : +r[1];
      return { ok: true, value: m.r[i] };
    }
    const mem = /^\[\s*(0x[0-9a-f]+|\d+)\s*\]$/i.exec(e);
    if (mem) {
      const a = parseInt(mem[1]) & 0xffff;
      return { ok: true, value: m.mem[a], addr: a };
    }
    const idx = /^([A-Za-z_]\w*)\s*(?:\[\s*(\d+)\s*\])?$/.exec(e);
    if (!idx) return { ok: false, note: '이름, 레지스터, [주소] 중 하나' };
    const name = idx[1];
    const k = idx[2] ? +idx[2] : 0;
    // local / parameter of the current function
    const f = this.fnAt(m.pc);
    const sym = f?.info && [...f.info.params, ...f.info.locals].find((s) => s.name === name);
    if (sym) {
      if (m.pc - f!.addr < 2) return { ok: false, note: '함수에 막 들어옴: 프레임 준비 전' };
      const a = (m.r[6] + sym.offset + k) & 0xffff;
      return { ok: true, value: m.mem[a], addr: a, note: `${sym.kind === 'param' ? '인자' : '지역'} [FP${sym.offset >= 0 ? '+' : ''}${sym.offset}]` };
    }
    const a = this.b?.asm?.symbols.get(name);
    if (a !== undefined && this.b?.asm?.labels.has(name)) {
      const addr = (a + k) & 0xffff;
      return { ok: true, value: m.mem[addr], addr, note: '전역' };
    }
    if (a !== undefined) return { ok: true, value: a, note: '상수' };
    return { ok: false, note: '찾을 수 없음 (현재 함수 밖이거나 없는 이름)' };
  }
}

/** Function entry points: SEED functions (with their parameter info) and code labels. */
/** Address → label (global labels only), for disassembling with names. */
export function labelNames(a: AsmResult): Map<number, string> {
  const m = new Map<number, string>();
  for (const [n, v] of a.symbols) if (a.labels.has(n) && !n.includes('@') && !m.has(v)) m.set(v, n);
  return m;
}

export function functionTable(b: IdeBuild): FnEntry[] {
  const a = b.asm;
  if (!a) return [];
  const infoByLabel = new Map<string, FnInfo>();
  const checked = b.seed?.checked;
  if (checked) for (const f of checked.functions) infoByLabel.set(f.sym.label, f);
  const data = new Set<string>();
  if (checked) {
    for (const g of checked.globalVars) data.add(g.sym.label);
    for (const s of checked.strings) data.add(s.label);
  }
  const out: FnEntry[] = [];
  for (const [name, addr] of a.symbols) {
    if (!a.labels.has(name) || name.includes('@') || data.has(name)) continue;
    if (!a.asmLines.has(addr)) continue; // not an instruction
    const info = infoByLabel.get(name);
    out.push({ name: info ? info.decl.name : name, addr, info });
  }
  out.sort((x, y) => x.addr - y.addr);
  return out;
}
