import { describe, expect, it } from 'vitest';
import { CPU_PROGRAMS, buildProgram, compareModes, loadMachine } from '../src/app/lib/cpuPrograms';
import { Bench } from '../src/app/lib/bench';

const prog = (id: string) => CPU_PROGRAMS.find((p) => p.id === id)!;

describe('CPU observatory programs', () => {
  it('all programs assemble', () => {
    for (const p of CPU_PROGRAMS) {
      const b = buildProgram(p);
      expect(b.ok, p.id + ' ' + JSON.stringify(b.errors)).toBe(true);
    }
  });

  it('fast and precise modes end in the same state, with the expected results', () => {
    const expected: Record<string, (c: ReturnType<typeof compareModes>, b: ReturnType<typeof buildProgram>) => void> = {
      sum10: (c) => expect(c.precise.regs[0]).toBe(55),
      call: (c) => expect(c.precise.regs[0]).toBe(144),
      out: (c) => expect(c.precise.out).toBe('HI!'),
      copy: (_c, b) => {
        // 정밀 모드로 실제 메모리를 확인
        const m = loadMachine(b);
        const bench = new Bench();
        bench.loadProgram(b);
        for (let i = 0; i < 100_000 && bench.m.state === 'running'; i++) bench.stepInstruction();
        const dst = b.asm!.symbols.get('dst')!;
        expect(Array.from(bench.m.mem.slice(dst, dst + 5))).toEqual([3, 1, 4, 1, 5]);
        expect(m.mem[dst]).toBe(0);
      },
    };
    for (const p of CPU_PROGRAMS) {
      const b = buildProgram(p);
      const c = compareModes(b);
      expect(c.fast.state, p.id).toBe('halted');
      expect(c.all, p.id + ' ' + JSON.stringify(c.same)).toBe(true);
      expected[p.id]?.(c, b);
      console.log(p.id, 'cycles', c.precise.cycles, 'instr', c.precise.instret, 'precise ms', c.precise.ms.toFixed(1), 'fast ms', c.fast.ms.toFixed(2));
    }
  });

  it('a clock step records the datapath activity of that cycle', () => {
    const bench = new Bench();
    bench.loadProgram(buildProgram(prog('sum10')));
    const r1 = bench.stepClock()!;
    expect(r1.stage).toBe('F');
    expect(r1.x?.src).toBe('PC');
    expect(r1.writes.map((w) => w.dst).sort()).toEqual(['IPC', 'MAR']);
    const r2 = bench.stepClock()!;
    expect(r2.mem?.op).toBe('fetch');
    expect(r2.aluName).toBe('ADD');
    expect(r2.y?.src).toBe('ONE');
    const r3 = bench.stepClock()!;
    expect(r3.stage).toBe('D');
    expect(r3.signals).toContain('IR LOAD');
  });

  it('MUL runs as 16 shift-and-add rounds in microcode', () => {
    const bench = new Bench();
    bench.loadProgram(buildProgram(prog('call')));
    let found = 0;
    for (let i = 0; i < 2000 && bench.m.state === 'running'; i++) {
      bench.stepInstruction();
      const steps = bench.cycles.filter((c) => /step \d+\/16/.test(c.rtl)).length;
      if (steps) found = steps;
    }
    expect(found).toBe(16);
    expect(bench.m.r[0]).toBe(144);
  });
});
