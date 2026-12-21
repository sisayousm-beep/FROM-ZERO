/**
 * The flagship trace (§13): one line of SEED, `let result = 13 + 7;`, followed
 * from text to transistor-level arithmetic. Nothing here is scripted: the
 * example is compiled by the real compiler with constant folding OFF (so the
 * addition happens at run time), loaded into a fresh machine, run with the
 * fast executor up to the first instruction of the line, and then executed
 * clock by clock by the microcoded CPU whose ALU is the NAND-gate netlist.
 * Every number on the trace screen comes out of these records.
 */
import type { CycleRecord } from '../../core/cpu/micro';
import type { Token } from '../../core/seed/lexer';
import type { AluTrace, GateALU } from '../../core/logic/alu';
import type { Stmt } from '../../core/seed/ast';
import { typeStr } from '../../core/seed/types';
import { disassembleOne } from '../../core/asm/disassembler';
import { Bench, labelNames, sharedGateAlu } from './bench';
import { ideCompile, type IdeBuild } from './ideBuild';
import { BUILTIN_FILES } from './ideFiles';

export interface Regs {
  r: number[];
  pc: number;
  flags: number;
}

export interface TraceInstr {
  addr: number;
  words: number[];
  text: string;
  /** Line in the program's assembly file (1-based), if known. */
  asmLine?: number;
  cycles: CycleRecord[];
  before: Regs;
  after: Regs;
  memWrites: { addr: number; val: number }[];
}

/** One NAND gate inside a full adder, as the netlist held it after the addition. */
export interface GateSnap {
  a: number;
  b: number;
  out: number;
  /** Gate delays after the inputs were applied when the output last changed; -1 = it did not change. */
  t: number;
  /** Which sub-chip the gate belongs to, e.g. "ha1/xor" (inside the full adder). */
  chip: string;
}

export interface AluMoment {
  /** Index into `instrs` of the instruction that adds. */
  instr: number;
  /** Index into that instruction's cycles of the ALU cycle. */
  cycle: number;
  rec: CycleRecord;
  trace: AluTrace;
  /** Every NAND of every full adder (bit 0 first), read from the netlist right after the addition. */
  gates: GateSnap[][];
  /**
   * How the NANDs of a full adder are wired, read from the netlist: for each
   * gate its two inputs, either a full-adder pin ('a', 'b', 'cin') or the
   * index of the gate whose output it is. (All 16 full adders are alike.)
   */
  topology: (string | number)[][];
  /** Gate indexes that drive the full adder's outputs. */
  outputs: { sum: number; cout: number };
  /** Size of the whole ALU netlist. */
  aluGates: number;
}

export interface FlagshipTrace {
  build: IdeBuild;
  file: string;
  line: number;
  sourceLine: string;
  source: string;
  tokens: Token[];
  /** The statement's syntax tree node, as the parser (and checker) left it. */
  stmt: Extract<Stmt, { k: 'let' }> | null;
  slot: { name: string; offset: number; type: string } | null;
  /** The generated assembly for the line (between its .loc and the next). */
  asm: { line: number; text: string }[];
  instrs: TraceInstr[];
  alu: AluMoment | null;
  /** Where `result` lives and what was stored there. */
  store: { addr: number; val: number } | null;
  /** Memory around that slot right after the line ran (stack frame of main). */
  stack: { addr: number; words: number[] };
  /** Clock cycles / instructions from power-on to the start of the line. */
  startCycles: number;
  startInstret: number;
  /** Serial output of the whole run (to HALT). */
  output: string;
  totalCycles: number;
  totalInstret: number;
  ms: number;
}

const regsOf = (b: Bench): Regs => {
  const r = b.m.regs();
  return { r: r.r.slice(), pc: r.pc, flags: r.flags };
};

/** Compile, run and record the flagship line. Throws if anything is off. */
export function recordFlagship(text?: string, line = 5): FlagshipTrace {
  const t0 = performance.now();
  const f = BUILTIN_FILES.find((x) => x.id === 'ex:sum.sd')!;
  const source = text ?? f.original;
  const build = ideCompile(f, source, { fold: false, optimize: false, prune: true });
  if (!build.ok || !build.asm || !build.seed) throw new Error('compile failed: ' + build.errors.map((e) => e.message).join('; '));
  const file = build.srcFile;
  const a = build.asm;

  // the instructions the compiler made for the line, in address order
  const addrs = [...a.srcLines]
    .filter(([, l]) => l.file === file && l.line === line)
    .map(([ad]) => ad)
    .sort((x, y) => x - y);
  if (!addrs.length) throw new Error(`no code for ${file}:${line}`);
  const inLine = new Set(addrs);

  const bench = new Bench();
  bench.loadProgram(build);
  bench.breakpoints.add(addrs[0]);
  let stop = null;
  for (let i = 0; i < 50 && !stop; i++) stop = bench.run(200_000, 1e9);
  if (stop !== 'breakpoint' || bench.m.pc !== addrs[0]) throw new Error('did not reach the line: ' + stop);
  bench.breakpoints.clear();
  const startCycles = bench.m.cycles;
  const startInstret = bench.m.instret;

  // clock by clock through every instruction of the line
  const names = labelNames(a);
  const instrs: TraceInstr[] = [];
  let alu: AluMoment | null = null;
  let guard = 0;
  while (inLine.has(bench.m.pc) && guard++ < 64) {
    const addr = bench.m.pc;
    const before = regsOf(bench);
    const w0 = bench.m.mem[addr];
    const w1 = bench.m.mem[(addr + 1) & 0xffff];
    const dis = disassembleOne(w0, w1, addr, names);
    const s = bench.stepInstruction();
    const cycles = bench.cycles.slice();
    instrs.push({
      addr,
      words: dis.words,
      text: dis.text,
      asmLine: a.asmLines.get(addr)?.line,
      cycles,
      before,
      after: regsOf(bench),
      memWrites: cycles.filter((c) => c.mem?.op === 'write').map((c) => ({ addr: c.mem!.addr, val: c.mem!.val })),
    });
    // the moment the ALU adds the two numbers: the instruction's last ALU
    // operation, so the gate network still holds that state right now
    if (!alu) {
      const k = cycles.findIndex((c) => c.aluName === 'ADD' && c.stage === 'E' && c.aluTrace);
      const lastAlu = cycles.map((c) => !!c.aluName).lastIndexOf(true);
      if (k >= 0 && k === lastAlu) {
        const g = sharedGateAlu();
        alu = {
          instr: instrs.length - 1,
          cycle: k,
          rec: cycles[k],
          trace: cycles[k].aluTrace!,
          gates: snapshotAdders(g, cycles[k].aluTrace!.start),
          aluGates: g.gateCount,
          ...adderTopology(g),
        };
      }
    }
    if (s !== 'step') break;
  }
  const writes = instrs.flatMap((i) => i.memWrites);
  const store = writes.length ? writes[writes.length - 1] : null;

  const around = ((store?.addr ?? bench.m.r[7]) - 3) & 0xffff;
  const stack = { addr: around, words: Array.from({ length: 6 }, (_, i) => bench.m.mem[(around + i) & 0xffff]) };

  // finish the program so the output is real too
  for (let i = 0; i < 200 && bench.alive; i++) bench.run(500_000, 1e9);

  // the pieces of the front end for this line
  const seed = build.seed;
  const tokens = seed.tokens.filter((t) => t.line === line);
  const stmt = findStmt(seed.ast, file, line);
  const fnInfo = seed.checked?.functions.find((fi) => fi.decl.file === file && fi.decl.line <= line && line <= fi.decl.endLine);
  const local = stmt ? fnInfo?.locals.find((l) => l.name === stmt.name) : undefined;

  return {
    build,
    file,
    line,
    sourceLine: source.split('\n')[line - 1] ?? '',
    source,
    tokens,
    stmt,
    slot: local ? { name: local.name, offset: local.offset, type: typeStr(local.type) } : null,
    asm: asmFor(seed.gen?.text ?? '', file, line),
    instrs,
    alu,
    store,
    stack,
    startCycles,
    startInstret,
    output: String.fromCharCode(...bench.m.dev.serialOut),
    totalCycles: bench.m.cycles,
    totalInstret: bench.m.instret,
    ms: performance.now() - t0,
  };
}

/** The generated assembly lines that belong to one source line. */
function asmFor(text: string, file: string, line: number): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  const lines = text.split('\n');
  let inside = false;
  const tag = `.loc "${file}" ${line}`;
  lines.forEach((l, i) => {
    const t = l.trim();
    if (t.startsWith('.loc ')) {
      inside = t === tag;
      return;
    }
    if (inside && t && !t.startsWith(';')) out.push({ line: i + 1, text: l });
  });
  return out;
}

/** Depth-first search for the `let` statement that starts on `line`. */
function findStmt(ast: unknown, file: string, line: number): Extract<Stmt, { k: 'let' }> | null {
  let found: Extract<Stmt, { k: 'let' }> | null = null;
  const walk = (n: unknown) => {
    if (found || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    const o = n as { k?: string; line?: number; file?: string };
    if (o.k === 'let' && o.line === line && o.file === file) {
      found = o as Extract<Stmt, { k: 'let' }>;
      return;
    }
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v);
  };
  walk(ast);
  return found;
}

/** Read every gate of the ALU's full adders from the simulator's current state. */
function snapshotAdders(alu: GateALU, start: number): GateSnap[][] {
  const nl = alu.nl;
  const sim = alu.sim;
  const at = (net: number) => Math.max(-1, sim.t[sim.c.rep[net]] - start);
  return nl.find('FullAdder', alu.pins.instId).map((fa) => {
    const out: GateSnap[] = [];
    for (let g = fa.gateStart; g < fa.gateEnd; g++) {
      const path: string[] = [];
      for (let id = nl.gateInst[g]; id >= 0 && id !== fa.id; id = nl.insts[id].parent) path.unshift(nl.insts[id].name);
      out.push({ a: sim.get(nl.ga[g]), b: sim.get(nl.gb[g]), out: sim.get(nl.go[g]), t: at(nl.go[g]), chip: path.join('/') });
    }
    return out;
  });
}

/** The wiring inside the first full adder, as gate-input sources. */
export function adderTopology(alu: GateALU): { topology: (string | number)[][]; outputs: { sum: number; cout: number } } {
  const nl = alu.nl;
  const rep = alu.sim.c.rep;
  const fa = nl.find('FullAdder', alu.pins.instId)[0];
  const src = new Map<number, string | number>();
  src.set(rep[fa.inputs.a[0]], 'a');
  src.set(rep[fa.inputs.b[0]], 'b');
  src.set(rep[fa.inputs.cin[0]], 'cin');
  for (let g = fa.gateStart; g < fa.gateEnd; g++) src.set(rep[nl.go[g]], g - fa.gateStart);
  const name = (net: number) => src.get(rep[net]) ?? '?';
  const topology: (string | number)[][] = [];
  for (let g = fa.gateStart; g < fa.gateEnd; g++) topology.push([name(nl.ga[g]), name(nl.gb[g])]);
  return {
    topology,
    outputs: { sum: name(fa.outputs.sum[0]) as number, cout: name(fa.outputs.carry[0]) as number },
  };
}
