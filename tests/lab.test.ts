/**
 * Circuit Lab: circuits drawn in the lab become real NAND netlists. These
 * tests drive the example circuits through the same LabSim the page uses.
 */
import { describe, expect, test } from 'vitest';
import { LabSim, readOut, truthTable, validateCircuit, type Circuit } from '../src/app/lib/lab';
import { LAB_EXAMPLES } from '../src/app/lib/labExamples';

const ex = (id: string): Circuit => structuredClone(LAB_EXAMPLES.find((e) => e.id === id)!.circuit);
const set = (lab: LabSim, id: string, v: number) => {
  lab.setInput(id, v);
  return lab.settle();
};
const lamp = (lab: LabSim, id: string) => readOut(lab, lab.circuit.parts.find((p) => p.id === id)!);

describe('circuit lab', () => {
  test('every example builds without errors', () => {
    for (const e of LAB_EXAMPLES) {
      const lab = new LabSim(structuredClone(e.circuit));
      expect(lab.issues.filter((i) => i.level === 'error'), e.id).toEqual([]);
      if (e.id !== 'ring') expect(lab.stable, e.id).toBe(true);
    }
  });

  test('NAND, NOT-from-NAND and XOR-from-4-NANDs truth tables', () => {
    expect(truthTable(ex('nand'))!.rows.map((r) => r.out[0])).toEqual([1, 1, 1, 0]);
    expect(truthTable(ex('not'))!.rows.map((r) => r.out[0])).toEqual([1, 0]);
    const xor = truthTable(ex('xor4'))!;
    expect(xor.rows.map((r) => r.in.join('') + '>' + r.out[0])).toEqual(['00>0', '01>1', '10>1', '11>0']);
    expect(new LabSim(ex('xor4')).gateCount).toBe(4);
    const half = truthTable(ex('half'))!;
    expect(half.rows.map((r) => r.out.join(''))).toEqual(['00', '10', '10', '01']);
  });

  test('4-bit adder: 5 + 6 = 11, 15 + 1 = 0 carry 1, every pair', () => {
    const lab = new LabSim(ex('adder4'));
    expect(lamp(lab, 'h')).toBe(11);
    expect(lamp(lab, 'co')).toBe(0);
    for (let a = 0; a < 16; a++)
      for (let b = 0; b < 16; b++) {
        for (let i = 0; i < 4; i++) {
          lab.setInput('a' + i, (a >> i) & 1);
          lab.setInput('b' + i, (b >> i) & 1);
        }
        expect(lab.settle()).toBe(true);
        expect(lamp(lab, 'h') + 16 * lamp(lab, 'co')).toBe(a + b);
      }
    // 4 full adders × 15 NANDs
    expect(lab.gateCount).toBe(60);
  });

  test('SR latch remembers; D flip-flop samples on the rising edge', () => {
    const sr = new LabSim(ex('sr'));
    set(sr, 's', 0);
    expect(lamp(sr, 'q')).toBe(1);
    set(sr, 's', 1); // inputs back to "hold": Q stays
    expect(lamp(sr, 'q')).toBe(1);
    set(sr, 'r', 0);
    expect(lamp(sr, 'q')).toBe(0);
    set(sr, 'r', 1);
    expect(lamp(sr, 'q')).toBe(0);
    expect(lamp(sr, 'qn')).toBe(1);

    const ff = new LabSim(ex('dff'));
    set(ff, 'clk', 0);
    set(ff, 'd', 1);
    expect(lamp(ff, 'q')).toBe(0); // no edge yet
    set(ff, 'clk', 1);
    expect(lamp(ff, 'q')).toBe(1); // rising edge: Q ← D
    set(ff, 'd', 0);
    expect(lamp(ff, 'q')).toBe(1); // D changes while CLK is high: ignored
    set(ff, 'clk', 0);
    expect(lamp(ff, 'q')).toBe(1);
    set(ff, 'clk', 1);
    expect(lamp(ff, 'q')).toBe(0);
  });

  test('an oscillating loop is detected within a bounded number of steps', () => {
    const t0 = performance.now();
    const lab = new LabSim(ex('ring'));
    expect(lab.stable).toBe(false);
    expect(lab.hasLoop).toBe(true);
    // keeps flipping one gate delay at a time
    const seen = new Set<number>();
    for (let i = 0; i < 12; i++) {
      lab.step();
      seen.add(lamp(lab, 'y'));
    }
    expect([...seen].sort()).toEqual([0, 1]);
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  test('wiring errors: floating inputs and two drivers on one input', () => {
    const c = ex('nand');
    c.wires = c.wires.filter((w) => !(w.to.part === 'g1' && w.to.pin === 1));
    const lab = new LabSim(c);
    expect(lab.issues.some((i) => i.level === 'warn' && i.part === 'g1')).toBe(true);
    const d = ex('nand');
    d.wires.push({ id: 'x', from: { part: 'b', pin: 0 }, to: { part: 'g1', pin: 0 } });
    expect(new LabSim(d).issues.some((i) => i.level === 'error')).toBe(true);
  });

  test('look inside a part: XOR is the 4-NAND network', () => {
    const c: Circuit = {
      parts: [
        { id: 'a', kind: 'in', x: 0, y: 0, value: 1 },
        { id: 'b', kind: 'in', x: 0, y: 0 },
        { id: 'x', kind: 'xor', x: 0, y: 0 },
      ],
      wires: [
        { id: 'w1', from: { part: 'a', pin: 0 }, to: { part: 'x', pin: 0 } },
        { id: 'w2', from: { part: 'b', pin: 0 }, to: { part: 'x', pin: 1 } },
      ],
    };
    const inside = new LabSim(c).internals('x')!;
    expect(inside.topology).toEqual([['a', 'b'], ['a', 0], ['b', 0], [1, 2]]);
    expect(inside.outputs).toEqual([{ name: 'out', gate: 3 }]);
    expect(inside.gates[3].out).toBe(1);
  });

  test('save format: round trip and rejection of junk', () => {
    const c = ex('adder4');
    expect(validateCircuit(JSON.parse(JSON.stringify(c))).parts.length).toBe(c.parts.length);
    expect(() => validateCircuit({ parts: 1 })).toThrow();
    expect(() => validateCircuit({ parts: [{ id: 'a', kind: 'warp', x: 0, y: 0 }], wires: [] })).toThrow();
    expect(() =>
      validateCircuit({ parts: [{ id: 'a', kind: 'in', x: 0, y: 0 }], wires: [{ id: 'w', from: { part: 'a', pin: 0 }, to: { part: 'zz', pin: 0 } }] }),
    ).toThrow();
  });
});
