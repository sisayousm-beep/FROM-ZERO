/**
 * Journey: every exercise's reference solution must pass its grader (run on
 * the real engines), the starting state must not, and typical wrong answers
 * must fail with cases that say what went wrong. Also checks cumulative
 * building: a learner-built part really replaces the reference chip, down
 * to the CPU's ALU.
 */
import { describe, expect, it } from 'vitest';
import {
  buildOverrides,
  EXERCISES,
  PROVIDERS,
  type AsmEx,
  type CircuitEx,
  type FsReader,
  type MicroEx,
  type PixelEx,
  type ProgramEx,
  type RamEx,
  type SeedEx,
  type ShellEx,
  type WordsEx,
} from '../src/app/journey/exercises';
import { gradeAsm, gradeBits, gradeCircuit, gradeMicro, gradePixels, gradeProgram, gradeRam, gradeSeed, gradeWords } from '../src/app/journey/grade';
import { GateRam } from '../src/app/journey/gateRam';
import { instantiate, PART_DEFS, type Circuit } from '../src/app/lib/lab';
import { GateALU } from '../src/core/logic/alu';
import { ALUOP, type FullAdderFn } from '../src/core/logic/chips';
import { DawnVM } from '../src/sys/headless';

const of = <K extends string>(kind: K) => EXERCISES.filter((e) => e.kind === kind);
const ex = <T>(id: string) => EXERCISES.find((e) => e.id === id) as T;

describe('exercise definitions', () => {
  it('ids are unique, every exercise has five hints and a goal', () => {
    const ids = EXERCISES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of EXERCISES) {
      expect(e.hints, e.id).toHaveLength(5);
      expect(new Set(e.hints).size, e.id).toBe(5);
      expect(e.goal.length, e.id).toBeGreaterThan(10);
      expect(e.minutes, e.id).toBeGreaterThan(0);
    }
  });

  it('every chapter 0–8 has a beginner exercise', () => {
    for (let n = 0; n <= 8; n++) expect(EXERCISES.some((e) => e.chapter === n && e.depth === 'beginner'), `chapter ${n}`).toBe(true);
  });

  it('a part provided by an exercise has the pins of that part kind', () => {
    for (const e of PROVIDERS) {
      const def = PART_DEFS[e.provides!];
      expect(e.spec.inputs.length, e.id).toBe(def.inputs.length);
      expect(e.spec.outputs.length, e.id).toBe(def.outputs.length);
      // a provider is not allowed to use the part it provides
      expect(e.spec.allowed.includes(e.provides!), e.id).toBe(false);
    }
  });

  it('palettes list exactly the allowed parts', () => {
    for (const e of of('circuit') as CircuitEx[]) expect([...e.palette].sort(), e.id).toEqual([...e.spec.allowed].sort());
  });

  it('start circuits hold exactly the terminals of the spec', () => {
    for (const e of of('circuit') as CircuitEx[]) {
      const ins = e.start.parts.filter((p) => p.kind === 'in').map((p) => p.label);
      const outs = e.start.parts.filter((p) => p.kind === 'out').map((p) => p.label);
      expect(ins, e.id).toEqual(e.spec.inputs);
      expect(outs, e.id).toEqual(e.spec.outputs);
      expect(e.start.wires, e.id).toHaveLength(0);
    }
  });
});

describe('bits', () => {
  it('the target value passes, a neighbour does not', () => {
    for (const e of of('bits') as Extract<(typeof EXERCISES)[number], { kind: 'bits' }>[]) {
      expect(gradeBits(e.target, e.target, e.width, String).ok, e.id).toBe(true);
      expect(gradeBits(e.target ^ 1, e.target, e.width, String).ok, e.id).toBe(false);
    }
  });
});

describe('pictures from bits', () => {
  it('the picture passes, an empty or almost right one fails and names the row', () => {
    const e = ex<PixelEx>('ch0.pixels');
    expect(gradePixels(e.rows, e.rows).ok).toBe(true);
    expect(gradePixels([], e.rows).ok).toBe(false);
    const g = gradePixels(e.rows.map((r, y) => (y === 2 ? r ^ 1 : r)), e.rows);
    expect(g.cases.filter((c) => !c.ok)).toEqual([{ label: '3번째 줄', ok: false, expected: '1010 0101 (165)', actual: '1010 0100 (164)' }]);
  });
});

describe('memory made of gates', () => {
  const e = ex<RamEx>('ch3.ram');
  const write = (r: GateRam, a: number, v: number) => (r.set(a, v, 1), r.pulse());
  const now = (r: GateRam, addr: number) => (r.set(addr, 0, 0), { cells: r.cells(), addr, out: r.out });

  it('two writes and one read pass; a fresh memory does not', () => {
    const r = new GateRam();
    expect(r.gates).toBe(611);
    expect(gradeRam(now(r, 5), e.cells, e.read).ok).toBe(false);
    for (const [a, v] of Object.entries(e.cells)) write(r, +a, v);
    expect(gradeRam(now(r, e.read), e.cells, e.read).ok).toBe(true);
    // right contents, but still looking at another address
    const g = gradeRam(now(r, 2), e.cells, e.read);
    expect(g.cases.filter((c) => !c.ok).map((c) => c.label)).toEqual(['지금 읽고 있는 값']);
  });

  it('nothing is stored without WE or without a clock, and a forgotten address overwrites the first cell', () => {
    const r = new GateRam();
    r.set(5, 0b1010, 0);
    r.pulse();
    r.set(5, 0b1010, 1);
    expect(r.cells()).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    write(r, 5, 0b1010);
    write(r, 5, 0b0110);
    const g = gradeRam(now(r, 5), e.cells, e.read);
    expect(g.ok).toBe(false);
    expect(g.cases[0]).toMatchObject({ ok: false });
  });

  it('stored values come back when the exercise is opened again', () => {
    expect(new GateRam([1, 2, 3, 4, 5, 6, 7, 8]).cells()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe('machine words typed by hand', () => {
  it.each((of('words') as WordsEx[]).map((e) => [e.id, e] as const))('%s: reference passes on the precise CPU, start fails', (_id, e) => {
    const g = gradeWords(e.solution, e.tests, e.require);
    expect(g.ok, [...g.problems, ...g.cases.map((c) => c.label + ' ' + c.actual)].join('; ')).toBe(true);
    expect(g.trace[0]).toMatch(/^MAR ← PC/);
    expect(gradeWords(e.start, e.tests, e.require).ok).toBe(false);
  });

  it('a wrong word, a missing HALT and an answer without adding are told apart', () => {
    const e = ex<WordsEx>('ch4.words');
    expect(gradeWords('2000 0019 2200 17 1041 0001', e.tests, e.require).problems[0]).toMatch(/"17"/);
    expect(gradeWords('2000 0019 2200 0011 1041', e.tests, e.require).cases[0].actual).toMatch(/HALT/);
    expect(gradeWords('2000 0019 2200 0017 1041 0001', e.tests, e.require).cases[0].actual).toMatch(/R0=48/); // 17 read as hexadecimal
    const direct = gradeWords('2000 002A 0001', e.tests, e.require);
    expect(direct.ok).toBe(false);
    expect(direct.problems[0]).toMatch(/ADD/);
  });

  it('the opposite condition fails every case', () => {
    const e = ex<WordsEx>('ch4.branch');
    const g = gradeWords(e.solution.replace('6001', '6002'), e.tests, e.require);
    expect(g.cases.every((c) => !c.ok)).toBe(true);
  });
});

describe('circuits', () => {
  const circuits = of('circuit') as CircuitEx[];
  // a learner who passed every earlier exercise with the reference answer
  const passed: Record<string, Circuit> = {};

  it.each(circuits.map((e) => [e.id, e] as const))('%s: reference passes with earlier parts built from the learner chain', (_id, e) => {
    const g = gradeCircuit(e.solution, e.spec, buildOverrides(passed, e.provides));
    expect(g.problems, e.id).toEqual([]);
    expect(g.ok, `${e.id}: ${g.cases.filter((c) => !c.ok).map((c) => `${c.label}: ${c.actual}`).join('; ')}`).toBe(true);
    passed[e.id] = e.solution;
  });

  it.each(circuits.map((e) => [e.id, e] as const))('%s: reference passes on reference chips (fallback)', (_id, e) => {
    expect(gradeCircuit(e.solution, e.spec, {}).ok).toBe(true);
  });

  it.each(circuits.map((e) => [e.id, e] as const))('%s: the empty start circuit fails', (_id, e) => {
    const g = gradeCircuit(e.start, e.spec, {});
    expect(g.ok).toBe(false);
  });

  it('a wire straight through is not a NOT, and the failing rows are reported', () => {
    const e = ex<CircuitEx>('ch1.not');
    const c: Circuit = { ...e.start, wires: [{ id: 'w', from: { part: 'i_a', pin: 0 }, to: { part: 'o_y', pin: 0 } }] };
    const g = gradeCircuit(c, e.spec);
    expect(g.ok).toBe(false);
    expect(g.cases.filter((x) => !x.ok).map((x) => x.label)).toEqual(['a=0', 'a=1']);
  });

  it('XOR from the standard exercise is too big for the 4-NAND challenge', () => {
    const big = ex<CircuitEx>('ch1.xor').solution;
    const g = gradeCircuit(big, ex<CircuitEx>('ch1.xor4').spec);
    expect(g.ok).toBe(false);
    expect(g.problems.join(' ')).toMatch(/쓸 수 있습니다/); // OR/AND are not allowed there
  });

  it('a gate the exercise does not allow is refused', () => {
    const e = ex<CircuitEx>('ch1.and');
    const c: Circuit = {
      parts: [...e.start.parts, { id: 'g', kind: 'and', x: 200, y: 60 }],
      wires: [
        { id: 'w1', from: { part: 'i_a', pin: 0 }, to: { part: 'g', pin: 0 } },
        { id: 'w2', from: { part: 'i_b', pin: 0 }, to: { part: 'g', pin: 1 } },
        { id: 'w3', from: { part: 'g', pin: 0 }, to: { part: 'o_y', pin: 0 } },
      ],
    };
    const g = gradeCircuit(c, e.spec);
    expect(g.ok).toBe(false);
    expect(g.problems[0]).toMatch(/AND/);
  });

  it('a circuit without memory fails the latch at the first "hold" step', () => {
    const e = ex<CircuitEx>('ch3.sr');
    // Q = NOT S̄ looks right while S̄=0 but cannot remember
    const c: Circuit = {
      parts: [...e.start.parts, { id: 'n', kind: 'nand', x: 200, y: 40 }, { id: 'm', kind: 'nand', x: 200, y: 160 }],
      wires: [
        { id: 'w1', from: { part: 'i_S̄', pin: 0 }, to: { part: 'n', pin: 0 } },
        { id: 'w2', from: { part: 'i_S̄', pin: 0 }, to: { part: 'n', pin: 1 } },
        { id: 'w3', from: { part: 'n', pin: 0 }, to: { part: 'o_Q', pin: 0 } },
        { id: 'w4', from: { part: 'n', pin: 0 }, to: { part: 'm', pin: 0 } },
        { id: 'w5', from: { part: 'n', pin: 0 }, to: { part: 'm', pin: 1 } },
        { id: 'w6', from: { part: 'm', pin: 0 }, to: { part: 'o_Q̄', pin: 0 } },
      ],
    };
    const g = gradeCircuit(c, e.spec);
    expect(g.ok).toBe(false);
    expect(g.cases[0].ok).toBe(true);
    expect(g.cases[1].ok).toBe(false);
    expect(g.cases[1].label).toMatch(/기억/);
  });

  it('a level-triggered register (one latch) fails the edge-triggered exercise', () => {
    const e = ex<CircuitEx>('ch3.reg');
    const c: Circuit = {
      parts: [...e.start.parts, { id: 'm', kind: 'mux', x: 170, y: 10 }, { id: 'l', kind: 'dlatch', x: 400, y: 60 }],
      wires: [
        { id: 'w1', from: { part: 'l', pin: 0 }, to: { part: 'm', pin: 0 } },
        { id: 'w2', from: { part: 'i_D', pin: 0 }, to: { part: 'm', pin: 1 } },
        { id: 'w3', from: { part: 'i_LOAD', pin: 0 }, to: { part: 'm', pin: 2 } },
        { id: 'w4', from: { part: 'm', pin: 0 }, to: { part: 'l', pin: 0 } },
        { id: 'w5', from: { part: 'i_CLK', pin: 0 }, to: { part: 'l', pin: 1 } },
        { id: 'w6', from: { part: 'l', pin: 0 }, to: { part: 'o_Q', pin: 0 } },
      ],
    };
    const g = gradeCircuit(c, e.spec);
    expect(g.ok).toBe(false);
    // it follows D while the clock is high: the first failing step says so
    expect(g.cases.find((x) => !x.ok)!.label).toMatch(/CLK=1인 동안/);
  });
});

describe('cumulative building', () => {
  // a correct but wasteful NOT: three NANDs in a row (¬¬¬a = ¬a)
  const slowNot: Circuit = {
    parts: [
      { id: 'i_a', kind: 'in', x: 40, y: 40, label: 'a', value: 0 },
      { id: 'o_y', kind: 'out', x: 600, y: 40, label: 'y' },
      { id: 'n1', kind: 'nand', x: 150, y: 30 },
      { id: 'n2', kind: 'nand', x: 280, y: 30 },
      { id: 'n3', kind: 'nand', x: 410, y: 30 },
    ],
    wires: [
      { id: 'w1', from: { part: 'i_a', pin: 0 }, to: { part: 'n1', pin: 0 } },
      { id: 'w2', from: { part: 'i_a', pin: 0 }, to: { part: 'n1', pin: 1 } },
      { id: 'w3', from: { part: 'n1', pin: 0 }, to: { part: 'n2', pin: 0 } },
      { id: 'w4', from: { part: 'n1', pin: 0 }, to: { part: 'n2', pin: 1 } },
      { id: 'w5', from: { part: 'n2', pin: 0 }, to: { part: 'n3', pin: 0 } },
      { id: 'w6', from: { part: 'n2', pin: 0 }, to: { part: 'n3', pin: 1 } },
      { id: 'w7', from: { part: 'n3', pin: 0 }, to: { part: 'o_y', pin: 0 } },
    ],
  };

  it('the learner NOT is what the next exercise is built from (gate count shows it)', () => {
    const not = ex<CircuitEx>('ch1.not');
    expect(gradeCircuit(slowNot, not.spec).ok).toBe(true);
    const and = ex<CircuitEx>('ch1.and');
    const withRef = gradeCircuit(and.solution, and.spec, {});
    const withMine = gradeCircuit(and.solution, and.spec, buildOverrides({ 'ch1.not': slowNot }));
    expect(withRef.ok && withMine.ok).toBe(true);
    expect(withRef.nand).toBe(2);
    expect(withMine.nand).toBe(4); // 1 NAND + my 3-NAND NOT
  });

  it('a broken learner part breaks what is built on it', () => {
    // a "NOT" that is really a buffer: passing it on as a part must show up downstream
    const buffer: Circuit = { ...slowNot, wires: slowNot.wires.filter((w) => w.id !== 'w7').concat({ id: 'w8', from: { part: 'n2', pin: 0 }, to: { part: 'o_y', pin: 0 } }) };
    const and = ex<CircuitEx>('ch1.and');
    expect(gradeCircuit(and.solution, and.spec, buildOverrides({ 'ch1.not': buffer })).ok).toBe(false);
  });

  it("the CPU's ALU adds with the learner's full adder", () => {
    const chain: Record<string, Circuit> = {};
    for (const e of PROVIDERS) chain[e.id] = e.solution;
    const ov = buildOverrides(chain);
    const fa = ov.fa!;
    const mine: FullAdderFn = (nl, a, b, c, name) => {
      nl.begin('FullAdder', { a, b, cin: c }, name);
      const [sum, carry] = instantiate(nl, fa, [a, b, c], { ...ov, fa: undefined });
      nl.end({ sum, carry });
      return { sum, carry };
    };
    const ref = new GateALU(16);
    const alu = new GateALU(16, mine);
    expect(alu.gateCount).not.toBe(0);
    const r = alu.compute(ALUOP.ADD, 13, 7, 0, true);
    expect(r.r).toBe(20);
    expect(alu.lastTrace!.bits).toHaveLength(16);
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) & 0xffff;
    for (let i = 0; i < 300; i++) {
      const op = [ALUOP.ADD, ALUOP.ADC, ALUOP.SUB, ALUOP.SBC, ALUOP.AND, ALUOP.XOR][i % 6];
      const a = rnd(), b = rnd(), cin = i & 1;
      expect(alu.compute(op, a, b, cin)).toEqual(ref.compute(op, a, b, cin));
    }
  });
});

describe('micro-operations', () => {
  it.each((of('micro') as MicroEx[]).map((e) => [e.id, e] as const))('%s: the reference order matches the real CPU', (_id, e) => {
    const order = e.solution.map((i) => e.cards[i]);
    expect(new Set(e.solution).size).toBe(e.solution.length);
    const g = gradeMicro(order, e.setups);
    expect(g.ok, g.cases.map((c) => c.actual).join('; ')).toBe(true);
    // decoys stay in the box
    expect(e.cards.length).toBeGreaterThan(order.length);
  });

  it('skipping the fetch, or decoding before the word arrives, fails with a diff', () => {
    const e = ex<MicroEx>('ch4.add');
    const order = e.solution.map((i) => e.cards[i]);
    const noFetch = gradeMicro(order.slice(3), e.setups);
    expect(noFetch.ok).toBe(false);
    expect(noFetch.cases[0].actual).toMatch(/PC/);
    const swapped = gradeMicro([order[0], order[2], order[1], order[3]], e.setups);
    expect(swapped.ok).toBe(false);
    expect(gradeMicro([], e.setups).ok).toBe(false);
  });

  it('PUSH: another order with the same effect passes; writing memory before MDR holds R3 fails', () => {
    const e = ex<MicroEx>('ch4.push');
    // reference: F F D | MAR ← SP − 1 | MDR ← Rd | M[MAR] ← MDR | SP ← MAR
    const order = e.solution.map((i) => e.cards[i]);
    expect(order.slice(3).map((o) => o.rtl)).toEqual(['MAR ← SP − 1', 'MDR ← Rd', 'M[MAR] ← MDR', 'SP ← MAR']);
    const same = [...order.slice(0, 3), order[4], order[3], order[5], order[6]];
    expect(gradeMicro(same, e.setups).ok).toBe(true); // behaviour, not shape
    const early = [...order.slice(0, 3), order[3], order[5], order[4], order[6]];
    const g = gradeMicro(early, e.setups);
    expect(g.ok).toBe(false);
    expect(g.cases[0].actual).toMatch(/메모리/);
  });
});

describe('assembly', () => {
  it.each((of('asm') as AsmEx[]).map((e) => [e.id, e] as const))('%s: reference passes, start fails', (_id, e) => {
    const g = gradeAsm(e.solution, e.tests, { forbid: e.forbid, require: e.require });
    expect(g.ok, [...g.problems, ...g.cases.filter((c) => !c.ok).map((c) => c.label + ' ' + c.actual)].join('; ')).toBe(true);
    expect(gradeAsm(e.start, e.tests, { forbid: e.forbid, require: e.require }).ok).toBe(false);
  });

  it('MUL is refused in the multiply exercise even though the answer is right', () => {
    const e = ex<AsmEx>('ch5.mul');
    const g = gradeAsm('    MOV R0, R1\n    MUL R0, R2\n    HALT\n', e.tests, { forbid: e.forbid });
    expect(g.ok).toBe(false);
    expect(g.problems[0]).toMatch(/MUL/);
  });

  it('the store exercise looks at memory: the right sum alone does not pass', () => {
    const e = ex<AsmEx>('ch5.store');
    const o = { require: e.require };
    expect(gradeAsm('    MOV R0, R1\n    ADD R0, R2\n    HALT\n', e.tests, o).problems.join()).toMatch(/ST .*LD /);
    const swapped = gradeAsm(e.solution.replace('[0x3000], R1', '[0x3000], R2').replace('[0x3001], R2', '[0x3001], R1'), e.tests, o);
    expect(swapped.cases[0]).toMatchObject({ ok: false });
    expect(swapped.cases[0].actual).toContain('[3000]=7');
  });

  it('a function without RET runs on and never comes back', () => {
    const e = ex<AsmEx>('ch5.call');
    const g = gradeAsm(e.solution.replace('    RET\n', ''), e.tests, { maxInstructions: 5000 });
    expect(g.ok).toBe(false);
  });

  it('comparing the wrong way round picks the smaller number', () => {
    const e = ex<AsmEx>('ch5.max');
    const g = gradeAsm(e.solution.replace('JGE', 'JLT'), e.tests);
    expect(g.cases.filter((c) => c.ok).map((c) => c.label)).toEqual(['R1=4 R2=4']);
  });

  it('a loop that never ends is stopped and reported', () => {
    const e = ex<AsmEx>('ch5.loop');
    const g = gradeAsm('loop:\n    JMP loop\n', e.tests, { maxInstructions: 10_000 });
    expect(g.ok).toBe(false);
    expect(g.cases[0].actual).toMatch(/HALT/);
  });

  it('assembler errors carry the line number', () => {
    const g = gradeAsm('    MOV R0, R1\n    FROB R0\n    HALT\n', [{ regs: {}, r0: 0 }]);
    expect(g.errors[0]?.line).toBe(2);
  });
});

describe('SEED', () => {
  it.each((of('seed') as SeedEx[]).map((e) => [e.id, e] as const))('%s: reference passes, start fails', (_id, e) => {
    const g = gradeSeed(e.solution, e.fn, e.tests);
    expect(g.ok, [...g.problems, ...g.cases.filter((c) => !c.ok).map((c) => c.label + ' → ' + c.actual)].join('; ')).toBe(true);
    expect(gradeSeed(e.start, e.fn, e.tests).ok).toBe(false);
  });

  it('a compile error points at the learner line', () => {
    const g = gradeSeed('fn max3(a: int, b: int, c: int) -> int {\n    return a +;\n}\n', 'max3', [{ args: ['1', '2', '3'], expect: 3 }]);
    expect(g.ok).toBe(false);
    expect(g.errors[0]?.line).toBe(2);
  });

  it('an endless loop is stopped', () => {
    const g = gradeSeed('fn gcd(a: int, b: int) -> int {\n    while true { a += 1; }\n    return a;\n}\n', 'gcd', [{ args: ['1', '2'], expect: 1 }]);
    expect(g.ok).toBe(false);
    expect(g.problems[0]).toMatch(/끝나지 않음/);
  });
});

/** The headless DAWN's disk, read the way the app reads the live VM's disk. */
function readerOf(vm: DawnVM): FsReader {
  return {
    list: async (p) => {
      try {
        return vm.fs().list(p).map((e) => ({ name: e.name, type: e.type }));
      } catch {
        return null;
      }
    },
    read: async (p) => vm.fs().readText(p),
  };
}

describe('operating system and programs', () => {
  it('shell exercise: the reference commands make the file; a fresh machine does not have it', async () => {
    const e = ex<ShellEx>('ch7.shell');
    const fresh = new DawnVM();
    fresh.boot();
    expect((await e.check(readerOf(fresh))).every((c) => c.ok)).toBe(false);
    const vm = new DawnVM();
    vm.boot();
    for (const line of e.solution) vm.cmd(line);
    const cases = await e.check(readerOf(vm));
    expect(cases.every((c) => c.ok), JSON.stringify(cases)).toBe(true);
  });

  it.each((of('program') as ProgramEx[]).map((e) => [e.id, e] as const))('%s: reference passes on a booted DAWN, start fails', (_id, e) => {
    const g = gradeProgram(e.solution, e.name, e.scenarios, e.check);
    expect(g.ok, [...g.problems, ...g.cases.filter((c) => !c.ok).map((c) => `${c.label}: ${c.actual}`)].join('; ')).toBe(true);
    expect(g.image!.length).toBeGreaterThan(0);
    expect(gradeProgram(e.start, e.name, e.scenarios, e.check).ok).toBe(false);
  });

  it('printing a fake crash message does not pass the protection exercise', () => {
    const e = ex<ProgramEx>('ch7.fault');
    const fake = 'fn main() -> int {\n    println("before");\n    println(" program crashed: PROTECTION (kernel memory) at PC=6018 address=0410");\n    return 0;\n}\n';
    const g = gradeProgram(fake, e.name, e.scenarios, e.check);
    expect(g.ok).toBe(false);
    expect(g.cases.find((c) => c.label.startsWith('CPU'))!.ok).toBe(false);
  });

  it('the calculator must look at the divisor first', () => {
    const e = ex<ProgramEx>('ch8.calc');
    const g = gradeProgram(e.solution.replace('if b == 0', 'if b == 12345'), e.name, e.scenarios, e.check);
    expect(g.cases.filter((c) => !c.ok).map((c) => c.label)).toEqual(['1 / 0']);
  });

  it('a guessing game with UP and DOWN swapped fails and shows what it said', () => {
    const e = ex<ProgramEx>('ch8.guess');
    const g = gradeProgram(e.solution.replace('n < answer', 'n > answer'), e.name, e.scenarios, e.check);
    expect(g.cases[0]).toMatchObject({ ok: false, expected: 'DOWN UP CORRECT 3', actual: 'UP DOWN CORRECT 3' });
    expect(g.cases[1].ok).toBe(true);
  });

  it('a program that never reads the keyboard is told so; the input does not end up in the shell', () => {
    const e = ex<ProgramEx>('ch8.rev');
    const g = gradeProgram(e.start, e.name, e.scenarios, e.check);
    expect(g.problems).toEqual(["'rev'이(가) 키보드 입력을 읽지 않고 끝났습니다. read_line으로 한 줄을 읽으세요."]);
    expect(g.cases.map((c) => c.actual)).toEqual(['(출력 없음)', '(출력 없음)', '(출력 없음)']);
    // the half-finished game reads one guess and stops; the rest is not typed into the shell
    const e2 = ex<ProgramEx>('ch8.guess');
    const g2 = gradeProgram(e2.start, e2.name, e2.scenarios, e2.check);
    expect(g2.problems[0]).toMatch(/3줄 가운데 1줄만/);
    expect(g2.runs[0].out).not.toMatch(/command not found/);
  });

  it('almost-right output fails with the exact difference', () => {
    const e = ex<ProgramEx>('ch8.count');
    const g = gradeProgram('fn main() -> int {\n    for i in 1..10 { print_int(i); print_char(\' \'); }\n    return 0;\n}\n', e.name, e.scenarios, e.check);
    expect(g.ok).toBe(false);
    expect(g.cases[0].actual).toBe('1 2 3 4 5 6 7 8 9');
  });

  it('a program that never returns to the shell is reported', () => {
    const e = ex<ProgramEx>('ch8.count');
    const g = gradeProgram('fn main() -> int {\n    while true { }\n    return 0;\n}\n', e.name, e.scenarios, e.check);
    expect(g.ok).toBe(false);
    expect(g.problems[0]).toMatch(/셸로 돌아오지/);
  });
});
