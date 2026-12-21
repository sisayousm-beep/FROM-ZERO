import { describe, expect, it } from 'vitest';
import { AluBench, BENCH_OPS, seeded } from '../src/app/lib/aluBench';
import { ALUOP } from '../src/core/logic/chips';

describe('ALU bench (gate-level recording)', () => {
  const bench = new AluBench();

  it('13 + 7: gate result equals the arithmetic reference, frames end in the result', () => {
    const r = bench.run(ALUOP.ADD, 13, 7, 0);
    expect(r.gate.r).toBe(20);
    expect(r.same).toBe(true);
    expect(r.frames.length).toBe(r.steps + 1);
    const last = r.frames[r.frames.length - 1];
    expect(last.r).toBe(20);
    expect(last.sum & 0xffff).toBe(20);
    expect(r.frames[0].r).toBe(0); // 입력을 막 넣은 순간: 아직 아무것도 전파되지 않음
    console.log('13+7 steps', r.steps, 'evals', r.evaluations, 'toggles', r.toggles, r.units.map((u) => `${u.key}:${u.gates}/${u.toggles}`).join(' '));
  });

  it('units cover every gate of the ALU', () => {
    const r = bench.run(ALUOP.AND, 0x0f0f, 0x00ff, 0);
    expect(r.units.reduce((s, u) => s + u.gates, 0)).toBe(bench.gateCount);
    expect(r.units.filter((u) => u.selected).map((u) => u.key)).toEqual(['logic', 'select', 'flags']);
    // 모든 장치가 동시에 계산한다: AND를 골라도 산술 장치의 게이트가 바뀐다
    expect(r.units.find((u) => u.key === 'arith')!.toggles).toBeGreaterThan(0);
  });

  it('FFFF + 1: the carry ripples bit by bit (each carry settles later than the one below)', () => {
    const r = bench.run(ALUOP.ADD, 0xffff, 1, 0);
    expect(r.gate.r).toBe(0);
    expect(r.gate.c).toBe(1);
    expect(r.gate.z).toBe(1);
    const t = r.bits.map((b) => b.tCout);
    for (let i = 1; i < 16; i++) expect(t[i]).toBeGreaterThan(t[i - 1]);
    console.log('FFFF+1 steps', r.steps, 'tCout', t.join(','));
    // 프레임만으로 자리올림이 한 자리씩 켜지는 모습이 재현된다
    const onAt = (i: number) => r.frames.findIndex((f) => (f.cout >>> i) & 1);
    for (let i = 1; i < 16; i++) expect(onAt(i)).toBeGreaterThan(onAt(i - 1));
  });

  it('every bench op matches the reference on a few values', () => {
    for (const o of BENCH_OPS) for (const [a, b] of [[13, 7], [0x8000, 1], [5, 9], [0x7fff, 0x7fff], [0xabcd, 3]]) {
      const r = bench.run(o.op, a, b, 1, 'prev');
      expect(r.same, `${o.key} ${a} ${b}`).toBe(true);
    }
  });

  it('compare(): 2,000 random cases agree and report timings', () => {
    const c = bench.compare(2000, seeded(7));
    expect(c.bad).toEqual([]);
    expect(c.gateMs).toBeGreaterThan(0);
    console.log('compare 2000: gate', c.gateMs.toFixed(1), 'ms, fast', c.fastMs.toFixed(2), 'ms');
  });
});
