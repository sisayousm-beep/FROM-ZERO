/**
 * Fault injection (mutation testing), in process.
 *
 * For every fault in src/core/faults.ts: switch it on, run the detectors,
 * and require that at least one detector reports a failure — and that the
 * detector for the broken layer is among them. Then switch it off and
 * require every detector to pass again (the fault left nothing behind).
 *
 * The detectors are not special fault checks: they are the same kind of
 * checks the regular suites make (truth tables, gate ALU against the
 * arithmetic model, programs with known results on both CPUs, known machine
 * code, compiled programs, booting DAWN). scripts/mutation.mjs runs the
 * whole regular test suite under each fault as a second, larger detector.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { FAULTS } from '../src/core/faults';
import { assemble } from '../src/core/asm/assembler';
import { FastCPU } from '../src/core/cpu/fast';
import { MicroCPU } from '../src/core/cpu/micro';
import { aluRef, GateALU } from '../src/core/logic/alu';
import { ALUOP, AND, FULLADDER, MUX, NOR, NOT, OR, XNOR, XOR } from '../src/core/logic/chips';
import { compile, Netlist, type Net } from '../src/core/logic/netlist';
import { Sim } from '../src/core/logic/sim';
import { Machine } from '../src/core/machine/machine';
import { build } from '../src/core/seed/compiler';
import { buildSystem } from '../src/sys/build';
import { DawnVM } from '../src/sys/headless';

type Detector = { id: string; layer: string; run: () => string[] };

const guard = (id: string, f: () => string[]): string[] => {
  try {
    return f();
  } catch (e) {
    return [`${id}: ${(e as Error).message ?? String(e)}`];
  }
};

// ── L1/L2: chips against their truth tables ────────────────────────

function chipTable(name: string, n: number, make: (nl: Netlist, ins: Net[]) => Net[], want: (x: number[]) => number[]): string[] {
  const nl = new Netlist();
  const ins = nl.inputs(n, 'in');
  const outs = make(nl, ins);
  const sim = new Sim(compile(nl));
  const bad: string[] = [];
  for (let row = 0; row < 1 << n; row++) {
    const x = ins.map((_, i) => (row >> i) & 1);
    ins.forEach((net, i) => sim.set(net, x[i]));
    const st = sim.settle(1000);
    const got = outs.map((o) => sim.get(o));
    const exp = want(x);
    if (!st.stable || got.join('') !== exp.join('')) bad.push(`${name}(${x.join(',')}) = ${got.join('')}, expected ${exp.join('')}`);
  }
  return bad;
}

const gates: Detector = {
  id: 'gates',
  layer: 'L1',
  run: () => [
    ...chipTable('NOT', 1, (nl, [a]) => [NOT(nl, a)], ([a]) => [a ^ 1]),
    ...chipTable('AND', 2, (nl, [a, b]) => [AND(nl, a, b)], ([a, b]) => [a & b]),
    ...chipTable('OR', 2, (nl, [a, b]) => [OR(nl, a, b)], ([a, b]) => [a | b]),
    ...chipTable('XOR', 2, (nl, [a, b]) => [XOR(nl, a, b)], ([a, b]) => [a ^ b]),
    ...chipTable('NOR', 2, (nl, [a, b]) => [NOR(nl, a, b)], ([a, b]) => [(a | b) ^ 1]),
    ...chipTable('XNOR', 2, (nl, [a, b]) => [XNOR(nl, a, b)], ([a, b]) => [(a ^ b) ^ 1]),
    ...chipTable('MUX', 3, (nl, [a, b, s]) => [MUX(nl, a, b, s)], ([a, b, s]) => [s ? b : a]),
    ...chipTable('FULLADDER', 3, (nl, [a, b, c]) => {
      const r = FULLADDER(nl, a, b, c);
      return [r.sum, r.carry];
    }, ([a, b, c]) => [(a + b + c) & 1, (a + b + c) >> 1]),
  ],
};

// ── L2: the gate-level ALU against the arithmetic model ────────────

const aluPairs = (() => {
  const out: [number, number][] = [
    [0, 0], [8, 8], [0x00ff, 1], [0xffff, 1], [0x7fff, 1], [0x1234, 0x0f0f], [13, 7], [0x8000, 0x8000], [0x0f0f, 0xf0f0], [3, 2],
  ];
  let s = 12345;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) >> 8) & 0xffff;
  for (let i = 0; i < 40; i++) out.push([rnd(), rnd()]);
  return out;
})();

const alu: Detector = {
  id: 'alu',
  layer: 'L2',
  run: () => {
    const g = new GateALU(16);
    const bad: string[] = [];
    for (const op of [ALUOP.ADD, ALUOP.SUB, ALUOP.AND, ALUOP.OR, ALUOP.XOR, ALUOP.NOT, ALUOP.SHL, ALUOP.SHR])
      for (const [a, b] of aluPairs) {
        const x = g.compute(op, a, b, 0);
        const y = aluRef(op, a, b, 0);
        if (x.r !== y.r || x.z !== y.z || x.n !== y.n || x.c !== y.c || x.v !== y.v) bad.push(`ALU op ${op} ${a},${b}: gates ${x.r}, model ${y.r}`);
      }
    return bad.slice(0, 5);
  },
};

// ── L3/L4: programs with known results, on both CPUs ───────────────

const PROGRAMS: { name: string; src: string; check: (m: Machine) => string[] }[] = [
  {
    name: 'arith',
    src: `.org 0x0410
start:  MOV  R0, 13
        MOV  R1, 7
        ADD  R0, R1
        MOV  R2, 0x00F0
        AND  R2, 0x003C
        MOV  R3, 100
        SUB  R3, 58
        HALT`,
    check: (m) => expectRegs(m, { 0: 20, 2: 0x30, 3: 42 }),
  },
  {
    name: 'loop-memory-stack',
    src: `.org 0x0410
start:  MOV  R0, 0
        MOV  R1, 10
loop:   ADD  R0, R1
        SUB  R1, 1
        JNZ  loop
        MOV  R2, 0x2000
        ST   [R2], R0
        LD   R3, [R2]
        PUSH R3
        POP  R4
        CALL seven
        CMP  R5, 7
        JZ   ok
        MOV  R5, 0x0BAD
ok:     HALT
seven:  MOV  R5, 7
        RET`,
    check: (m) => [...expectRegs(m, { 0: 55, 3: 55, 4: 55, 5: 7 }), ...(m.mem[0x2000] === 55 ? [] : [`M[2000] = ${m.mem[0x2000]}, expected 55`])],
  },
];

function expectRegs(m: Machine, want: Record<number, number>): string[] {
  const bad: string[] = [];
  if (m.state !== 'halted') bad.push(`state ${m.state} (${m.haltReason})`);
  for (const [r, v] of Object.entries(want)) if (m.r[+r] !== v) bad.push(`R${r} = ${m.r[+r]}, expected ${v}`);
  return bad;
}

function machineFor(src: string): Machine {
  const a = assemble(src);
  if (!a.ok) throw new Error('assembly failed: ' + a.errors[0]?.message);
  const m = new Machine(16);
  m.reset();
  for (const [addr, w] of a.memory) m.mem[addr] = w;
  m.pc = a.symbols.get('start')!;
  m.r[7] = 0x5f00;
  return m;
}

const cpuFast: Detector = {
  id: 'cpu-fast',
  layer: 'L4',
  run: () =>
    PROGRAMS.flatMap((p) => {
      const m = machineFor(p.src);
      new FastCPU(m).run(100_000);
      return p.check(m).map((x) => `${p.name}: ${x}`);
    }),
};

const cpuPrecise: Detector = {
  id: 'cpu-precise',
  layer: 'L4',
  run: () =>
    PROGRAMS.flatMap((p) => {
      const m = machineFor(p.src);
      const cpu = new MicroCPU(m, new GateALU(16));
      cpu.recording = false;
      while (m.state === 'running' && m.cycles < 20_000) cpu.step(); // 정상 실행은 수백 클록
      return p.check(m).map((x) => `${p.name}: ${x}`);
    }),
};

// ── L5: known machine code ─────────────────────────────────────────

const KNOWN: [string, number[]][] = [
  ['ADD R0, R1', [0x1041]],
  ['LD R2, [R1]', [0x3440]],
  ['ST [R1], R2', [0x4440]],
  ['PUSH R3', [0x5600]],
  ['POP R4', [0x5801]],
  ['MOV R0, 13', [0x2000, 0x000d]],
  ['MUL R0, R2', [0x108f]],
];

const asm: Detector = {
  id: 'asm',
  layer: 'L5',
  run: () =>
    KNOWN.flatMap(([line, words]) => {
      const a = assemble(`.org 0x6000\n${line}\n`);
      const got = [...a.memory].sort((x, y) => x[0] - y[0]).map(([, w]) => w);
      return got.join(',') === words.join(',') ? [] : [`${line} → ${got.map((w) => w.toString(16)).join(' ')}, expected ${words.map((w) => w.toString(16)).join(' ')}`];
    }),
};

// ── L6: compiled programs with known results ───────────────────────

const SEED: [string, string, number][] = [
  ['subtract', 'fn sub(a: int, b: int) -> int { return a - b; }\nfn main() -> int { return sub(10, 3); }', 7],
  ['less-than loop', 'fn count(n: int) -> int { let i = 0; let c = 0; while i < n { c = c + 1; i = i + 1; } return c; }\nfn main() -> int { return count(5); }', 5],
  ['13 + 7', 'fn main() -> int { let result = 13 + 7; return result; }', 20],
];

const seed: Detector = {
  id: 'seed',
  layer: 'L6',
  run: () =>
    SEED.flatMap(([name, src, want]) => {
      const b = build(src, { target: 'bare', file: name + '.sd' });
      if (!b.ok) return [`${name}: compile error ${b.errors[0]?.message}`];
      const m = new Machine(16);
      m.reset();
      for (const [a, w] of b.asmResult!.memory) m.mem[a] = w;
      m.pc = b.asmResult!.entry!;
      new FastCPU(m).run(2_000_000);
      return m.r[0] === want && m.state === 'halted' ? [] : [`${name}: main() = ${m.r[0]} (${m.state}), expected ${want}`];
    }),
};

// ── L7: DAWN boots (built fresh, so build-time faults count too) ───

const os: Detector = {
  id: 'os',
  layer: 'L7',
  run: () => {
    // 정상 부팅은 약 7.6M 클록, fib 20은 약 3M 클록 — 예산은 넉넉히 20M
    const vm = new DawnVM(undefined, buildSystem());
    vm.untilPrompt(20_000_000);
    const bad: string[] = [];
    if (!vm.screen().includes('/home>')) bad.push('DAWN did not reach the shell prompt');
    else if (!vm.cmd('fib 20', 20_000_000).includes('F(20) = 6765')) bad.push('fib 20 did not print F(20) = 6765');
    return bad;
  },
};

const DETECTORS = [gates, alu, cpuFast, cpuPrecise, asm, seed, os];
const runAll = () => DETECTORS.map((d) => ({ id: d.id, fails: guard(d.id, d.run) }));

/** The detector that must catch each fault (the broken layer's own check). */
const MUST: Record<string, string> = {
  'nand-invert': 'gates',
  'nand-single': 'gates',
  'carry-stuck': 'alu',
  'alu-op': 'cpu-fast',
  branch: 'cpu-fast',
  'mem-write': 'cpu-fast',
  'mem-read': 'cpu-fast',
  'asm-encoding': 'asm',
  'compiler-sub': 'seed',
  'compiler-cmp': 'seed',
};

const matrix: string[] = [];

describe('fault injection', () => {
  it('the healthy machine passes every detector', () => {
    const r = runAll();
    expect(r.filter((d) => d.fails.length)).toEqual([]);
  });

  it('every fault in the catalog has a required detector', () => {
    expect(FAULTS.map((f) => f.id).filter((id) => !MUST[id])).toEqual([]);
  });

  for (const f of FAULTS) {
    it(`${f.id} (${f.layer}): ${f.title} — detected, then restored`, () => {
      const restore = f.apply();
      let r: ReturnType<typeof runAll>;
      try {
        r = runAll();
      } finally {
        restore();
      }
      const caught = r.filter((d) => d.fails.length).map((d) => d.id);
      matrix.push(`${f.id.padEnd(13)} caught by: ${caught.join(', ') || 'NOTHING'}   e.g. ${r.find((d) => d.fails.length)?.fails[0] ?? ''}`);
      expect(caught.length, `${f.id} went undetected`).toBeGreaterThan(0);
      expect(caught).toContain(MUST[f.id]);
      // 복구 뒤에는 다시 모두 통과
      const after = runAll();
      expect(after.filter((d) => d.fails.length).map((d) => `${d.id}: ${d.fails[0]}`)).toEqual([]);
    });
  }

  afterAll(() => {
    if (matrix.length) console.log('fault → detectors\n' + matrix.join('\n'));
  });
});
