/**
 * Performance measurements (§15), written once and run in two places:
 * `npm run perf` (scripts/perf.mjs) bundles this file with Vite and runs the
 * same bundle in plain Node and in headless Chromium. Every number is
 * measured by the code below on the machine that runs it; nothing is
 * estimated. Each measurement is run once to warm up the JIT, then REPEAT
 * times; the median, fastest and slowest runs are reported.
 *
 * The code uses only what both environments have (performance.now), so the
 * two columns of the report differ only by the JavaScript engine.
 */
import { assemble } from '../src/core/asm/assembler';
import { FastCPU } from '../src/core/cpu/fast';
import { MicroCPU } from '../src/core/cpu/micro';
import { GateALU } from '../src/core/logic/alu';
import { ALUOP } from '../src/core/logic/chips';
import { Machine } from '../src/core/machine/machine';
import { build } from '../src/core/seed/compiler';
import { buildSystem, type SystemImage } from '../src/sys/build';
import { DawnVM } from '../src/sys/headless';
import { sourceTotals } from '../src/app/lib/sources';

export interface Row {
  id: string;
  what: string;
  /** median of the runs */
  value: number;
  unit: string;
  min: number;
  max: number;
  note: string;
}

const now = () => performance.now();

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

/** A Z16 loop of ADD/XOR/SUB/JNZ run `inner × outer` times (the counters are 16-bit). */
function loopMachine(inner: number, outer = 1): Machine {
  const a = assemble(`.org 0x1000
start:  MOV R0, 0
        MOV R3, ${outer}
outer:  MOV R1, ${inner}
loop:   ADD R0, 3
        XOR R2, R0
        SUB R1, 1
        JNZ loop
        SUB R3, 1
        JNZ outer
        HALT`);
  if (!a.ok) throw new Error(a.errors[0].message);
  const m = new Machine(16);
  m.reset();
  for (const [addr, w] of a.memory) m.mem[addr] = w;
  m.pc = a.symbols.get('start')!;
  m.r[7] = 0x5f00;
  return m;
}

export function runBench(repeat = 5, log: (s: string) => void = () => {}): Row[] {
  const rows: Row[] = [];
  /** Run `f` once to warm up and then `repeat` times; each run returns the measured value. */
  const record = (id: string, what: string, unit: string, note: string, f: () => number): Row => {
    log(what);
    f();
    const xs: number[] = [];
    for (let i = 0; i < repeat; i++) xs.push(f());
    const row = { id, what, value: median(xs), unit, min: Math.min(...xs), max: Math.max(...xs), note };
    rows.push(row);
    return row;
  };
  /** A rate derived from the runs of `base` (same runs, a fixed ratio). */
  const derived = (id: string, what: string, unit: string, base: Row, k: number, note: string) =>
    rows.push({ id, what, value: base.value * k, unit, min: base.min * k, max: base.max * k, note });

  // ── L1/L2: the gate-level ALU ──────────────────────────────────
  const alu = new GateALU(16);
  const gates = alu.nl.gateCount;
  const ops = [ALUOP.ADD, ALUOP.SUB, ALUOP.AND, ALUOP.OR, ALUOP.XOR, ALUOP.SHL, ALUOP.SHR];
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) & 0xffff;
  let evals = 0;
  const aluRow = record('gate-alu', 'Gate-level ALU: operations per second', 'ops/s', '', () => {
    const n = 4000;
    const e0 = alu.sim.evaluations;
    const t = now();
    for (let i = 0; i < n; i++) alu.compute(ops[i % ops.length], rnd(), rnd(), 0);
    const ms = now() - t;
    evals = (alu.sim.evaluations - e0) / n;
    return n / (ms / 1000);
  });
  aluRow.note = `${gates.toLocaleString('en')} NAND gates; random operands; ADD SUB AND OR XOR SHL SHR`;
  derived('nand-evals', 'Gate-level ALU: NAND evaluations per second', 'evals/s', aluRow, evals, `same runs; ${Math.round(evals).toLocaleString('en')} gate evaluations per operation (event-driven: only gates whose inputs changed)`);

  // ── L4: the precise CPU (microcode, every ALU operation through the gates) ──
  let preciseIpc = 0;
  const pr = record('precise', 'Precise CPU (microcode + gate ALU): clock cycles per second', 'cycles/s', 'loop of ADD/XOR/SUB/JNZ, 100,000 cycles', () => {
    const m = loopMachine(30_000);
    const u = new MicroCPU(m, alu);
    u.recording = false;
    const t = now();
    while (m.state === 'running' && m.cycles < 100_000) u.step();
    const s = (now() - t) / 1000;
    preciseIpc = m.instret / m.cycles;
    return m.cycles / s;
  });
  derived('precise-ips', 'Precise CPU: instructions per second', 'instr/s', pr, preciseIpc, `same runs; ${(1 / preciseIpc).toFixed(2)} cycles per instruction in this loop`);

  // ── L4: the fast CPU ───────────────────────────────────────────
  let fastIpc = 0;
  const fr = record('fast', 'Fast CPU: clock cycles per second', 'cycles/s', 'same loop, 60,000 × 50 = 3,000,000 iterations (66 million cycles)', () => {
    const m = loopMachine(60_000, 50);
    const t = now();
    new FastCPU(m).run(200_000_000);
    const s = (now() - t) / 1000;
    if (m.state !== 'halted') throw new Error('loop did not finish');
    fastIpc = m.instret / m.cycles;
    return m.cycles / s;
  });
  derived('fast-ips', 'Fast CPU: instructions per second', 'instr/s', fr, fastIpc, `same runs; ${(1 / fastIpc).toFixed(2)} cycles per instruction`);

  // ── L6: a compiled SEED program on the bare machine ────────────
  const fib = build('fn fib(n: int) -> int { if n < 2 { return n; } return fib(n - 1) + fib(n - 2); }\nfn main() -> int { return fib(20); }', { target: 'bare' });
  if (!fib.ok) throw new Error('fib did not compile');
  let fibCycles = 0;
  let fibInstr = 0;
  const fibRow = record('fib20', 'Compiled SEED fib(20) on the fast CPU (no OS)', 'ms', '', () => {
    const m = new Machine(16);
    m.reset();
    for (const [a, w] of fib.asmResult!.memory) m.mem[a] = w;
    m.pc = fib.asmResult!.entry!;
    const t = now();
    new FastCPU(m).run(100_000_000);
    const ms = now() - t;
    if (m.r[0] !== 6765) throw new Error('fib(20) = ' + m.r[0]);
    fibCycles = m.cycles;
    fibInstr = m.instret;
    return ms;
  });
  fibRow.note = `${fibCycles.toLocaleString('en')} cycles, ${fibInstr.toLocaleString('en')} instructions (${(fibCycles / 8e6).toFixed(2)} s at the nominal 8 MHz); R0 = 6765 checked`;

  // ── L5/L6: building the system (compiler + assembler) ───────────
  let image: SystemImage = buildSystem();
  const src = sourceTotals();
  record('build', 'Build the whole system from source (boot ROM, kernel, all programs)', 'ms', `assemble + compile; ${image.programs.size} programs; ${src.files} source files, ${src.lines.toLocaleString('en')} lines (${src.seed.toLocaleString('en')} SEED, ${src.zasm.toLocaleString('en')} assembly)`, () => {
    const t = now();
    image = buildSystem();
    return now() - t;
  });

  // ── L7: boot ───────────────────────────────────────────────────
  let bootCycles = 0;
  const bootRow = record('boot', 'Boot to the shell prompt (fast CPU)', 'ms', '', () => {
    const vm = new DawnVM(undefined, image);
    const t = now();
    vm.boot();
    const ms = now() - t;
    if (!vm.screen().includes('/home>')) throw new Error('no prompt');
    bootCycles = vm.m.cycles;
    return ms;
  });
  bootRow.note = `${bootCycles.toLocaleString('en')} cycles: boot ROM self-tests and RAM test, kernel load from disk, shell start (${(bootCycles / 8e6).toFixed(2)} s at 8 MHz)`;

  // ── L8: a program under DAWN ───────────────────────────────────
  let fact = { cycles: 0, idle: 0, instr: 0 };
  const factRow = record('fact300', 'DAWN: `fact 300` from Enter to the next prompt (fast CPU)', 'ms', '', () => {
    const vm = new DawnVM(undefined, image);
    vm.boot();
    vm.type('fact 300\n');
    const c0 = vm.m.cycles;
    const i0 = vm.m.instret;
    const d0 = vm.m.idleCycles;
    const t = now();
    for (let k = 0; k < 400; k++) {
      vm.cpu.run(2_000_000);
      if (vm.m.state === 'waiting' && vm.m.dev.kbdBuf.length === 0 && /615 digits[^]*> $/.test(vm.serial)) break;
    }
    const ms = now() - t;
    if (!/300! = 30605/.test(vm.serial)) throw new Error('fact 300 printed something else');
    fact = { cycles: vm.m.cycles - c0, idle: vm.m.idleCycles - d0, instr: vm.m.instret - i0 };
    return ms;
  });
  factRow.note = `300! (615 digits) as base-100 digits: MUL and software division; ${(fact.cycles - fact.idle).toLocaleString('en')} busy cycles, ${fact.instr.toLocaleString('en')} instructions (${((fact.cycles - fact.idle) / 8e6).toFixed(2)} s at 8 MHz)`;

  return rows;
}
