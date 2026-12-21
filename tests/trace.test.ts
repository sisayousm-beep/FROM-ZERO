/**
 * The flagship trace (§13) is recorded from a real run: these tests pin down
 * that the recorded line really computes 13 + 7 in the gate-level ALU, that
 * the carry chain inside the adder is the one binary addition predicts, and
 * that the result is written to the variable's stack slot.
 */
import { describe, expect, test } from 'vitest';
import { recordFlagship } from '../src/app/lib/trace';

describe('flagship trace: let result = 13 + 7;', () => {
  const t = recordFlagship();

  test('front end: tokens, tree, slot and generated assembly', () => {
    expect(t.sourceLine.trim()).toBe('let result = 13 + 7;');
    expect(t.tokens.map((k) => k.text)).toEqual(['let', 'result', '=', '13', '+', '7', ';']);
    expect(t.stmt?.k).toBe('let');
    expect(t.stmt?.init?.k).toBe('binary');
    // the checker knows the value (cv = 20), but constant folding is off for
    // the trace build, so the code computes it at run time instead of loading 20
    expect(t.stmt?.init?.cv).toBe(20);
    expect(t.asm.map((l) => l.text).join('\n')).not.toMatch(/\b20\b/);
    expect(t.slot).toEqual({ name: 'result', offset: -1, type: 'int' });
    expect(t.asm.length).toBeGreaterThan(1);
    expect(t.asm.some((l) => /\bADD\b/.test(l.text))).toBe(true);
  });

  test('execution: every instruction recorded clock by clock', () => {
    expect(t.instrs.length).toBe(t.asm.length);
    for (const i of t.instrs) {
      expect(i.cycles.slice(0, 3).map((c) => c.stage)).toEqual(['F', 'F', 'D']);
      expect(i.cycles[i.cycles.length - 1].done).toBe(true);
    }
  });

  test('the ALU adds 13 and 7 with gates, and the carries are right', () => {
    expect(t.alu).not.toBeNull();
    const { rec, trace } = t.alu!;
    expect(rec.x!.val + rec.y!.val).toBe(20);
    expect([rec.x!.val, rec.y!.val].sort((a, b) => a - b)).toEqual([7, 13]);
    expect(rec.z).toBe(20);
    expect(trace.bits.length).toBe(16);
    // full adder by full adder: 13 = 01101, 7 = 00111
    let carry = trace.cinAdder;
    for (let i = 0; i < 16; i++) {
      const bit = trace.bits[i];
      const a = (rec.x!.val >> i) & 1;
      const b = (trace.bInv >> i) & 1;
      expect(bit.a).toBe(a);
      expect(bit.b).toBe(b);
      expect(bit.cin).toBe(carry);
      expect(bit.sum).toBe((a + b + carry) & 1);
      carry = (a + b + carry) >> 1;
      expect(bit.cout).toBe(carry);
    }
    // 13 + 7 ripples a carry through bits 0..3
    expect(trace.bits.slice(0, 5).map((b) => b.cout)).toEqual([1, 1, 1, 1, 0]);
    expect(trace.steps).toBeGreaterThan(4);
  });

  test('inside the adder: 15 NANDs per full adder, wired as half adders + OR', () => {
    const { gates, topology, outputs, rec, trace } = t.alu!;
    expect(gates.length).toBe(16);
    for (const fa of gates) expect(fa.length).toBe(15);
    // XOR(a,b) = 4 NANDs, AND(a,b) = 2, XOR(s1,cin) = 4, AND(s1,cin) = 2, OR(c1,c2) = 3
    expect(topology).toEqual([
      ['a', 'b'], ['a', 0], ['b', 0], [1, 2],
      ['a', 'b'], [4, 4],
      [3, 'cin'], [3, 6], ['cin', 6], [7, 8],
      [3, 'cin'], [10, 10],
      [5, 5], [11, 11], [12, 13],
    ]);
    expect(outputs).toEqual({ sum: 9, cout: 14 });
    // every gate really is a NAND of the values on its inputs
    gates.forEach((fa, bit) => {
      const pin = { a: (rec.x!.val >> bit) & 1, b: (trace.bInv >> bit) & 1, cin: trace.bits[bit].cin } as Record<string, number>;
      fa.forEach((g, i) => {
        const [x, y] = topology[i].map((s) => (typeof s === 'number' ? fa[s].out : pin[s]));
        expect([g.a, g.b]).toEqual([x, y]);
        expect(g.out).toBe(x & y ? 0 : 1);
      });
      expect(fa[outputs.sum].out).toBe(trace.bits[bit].sum);
      expect(fa[outputs.cout].out).toBe(trace.bits[bit].cout);
    });
  });

  test('writeback and memory: result = 20 in its stack slot', () => {
    expect(t.store).not.toBeNull();
    expect(t.store!.val).toBe(20);
    const last = t.instrs[t.instrs.length - 1];
    const fp = last.after.r[6];
    expect(t.store!.addr).toBe((fp - 1) & 0xffff);
    expect(t.output).toBe('13 + 7 = 20\n');
  });
});
