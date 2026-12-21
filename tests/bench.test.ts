/**
 * The IDE debugger engine: breakpoints at source lines, call stack from the
 * frame-pointer chain, watches, clock/instruction/line stepping, and booting
 * the whole system from an edited boot ROM / kernel.
 */
import { describe, expect, test } from 'vitest';
import { Bench } from '../src/app/lib/bench';
import { ideCompile, systemFor } from '../src/app/lib/ideBuild';
import { BUILTIN_FILES } from '../src/app/lib/ideFiles';

const file = (id: string) => BUILTIN_FILES.find((f) => f.id === id)!;
const out = (b: Bench) => String.fromCharCode(...b.m.dev.serialOut);
const lineAddr = (b: Bench, file: string, line: number) =>
  [...b.b!.asm!.srcLines].filter(([, l]) => l.file === file && l.line === line).map(([a]) => a).sort((x, y) => x - y)[0];

describe('debugger engine', () => {
  test('breakpoint in a recursive function, call stack, watches', () => {
    const f = file('ex:fib.sd');
    const build = ideCompile(f, f.original);
    expect(build.ok).toBe(true);
    const b = new Bench();
    b.loadProgram(build);
    // line 6: `return n;` inside fib
    const bp = lineAddr(b, 'fib.sd', 6);
    expect(bp).toBeDefined();
    b.breakpoints.add(bp);
    let stop = null;
    for (let i = 0; i < 100 && !stop; i++) stop = b.run(100_000);
    expect(stop).toBe('breakpoint');
    expect(b.m.pc).toBe(bp);
    const stack = b.callStack();
    expect(stack[0].fn).toBe('fib');
    expect(stack[stack.length - 1].fn).toBe('main');
    // fib(0) is reached through main → fib(i)... the base case has n < 2
    const n = stack[0].args.find((a) => a.name === 'n')!.value;
    expect(n).toBeLessThan(2);
    expect(b.watch('n').value).toBe(n);
    expect(b.locOf(b.m.pc)).toEqual({ file: 'fib.sd', line: 6 });
    // every frame between the top and main is a fib call with a larger n
    for (let i = 1; i < stack.length - 1; i++) expect(stack[i].fn).toBe('fib');
    // step one instruction precisely: at least the 3 fetch cycles were recorded
    expect(b.stepInstruction()).toBe('step');
    expect(b.cycles.length).toBeGreaterThanOrEqual(3);
    expect(b.cycles.slice(0, 3).map((c) => c.stage)).toEqual(['F', 'F', 'D']);
    expect(b.cycles[b.cycles.length - 1].done).toBe(true);
    // one clock at a time
    const rec = b.stepClock();
    expect(rec?.stage).toBe('F');
    expect(b.cycles.length).toBe(1);
    // run to the end without breakpoints
    b.breakpoints.clear();
    for (let i = 0; i < 200 && b.alive; i++) b.run(200_000);
    expect(b.m.state).toBe('halted');
    expect(out(b)).toContain('fib(14) = 377');
    expect(b.historyPcs().length).toBeGreaterThan(10);
  });

  test('step over a line and step out of a function', () => {
    const f = file('ex:sum.sd');
    const build = ideCompile(f, f.original, { fold: false, optimize: false, prune: true });
    const b = new Bench();
    b.loadProgram(build);
    const l5 = lineAddr(b, 'sum.sd', 5);
    b.breakpoints.add(l5);
    expect(b.run(100_000)).toBe('breakpoint');
    b.breakpoints.clear();
    expect(b.stepLine()).toBe('step');
    expect(b.locOf(b.m.pc)?.line).toBe(6);
    expect(b.watch('result').value).toBe(20);
    expect(b.stepLine()).toBe('step'); // print("13 + 7 = ") runs as one line
    expect(out(b)).toBe('13 + 7 = ');
    expect(b.locOf(b.m.pc)?.line).toBe(7);
    // step into print_int and out again
    for (let i = 0; i < 40 && b.fnAt(b.m.pc)?.name !== 'print_int'; i++) b.stepInstruction();
    expect(b.fnAt(b.m.pc)?.name).toBe('print_int');
    expect(b.callStack().map((f) => f.fn)).toEqual(['print_int', 'main']);
    expect(b.stepOut()).toBe('step');
    expect(b.fnAt(b.m.pc)?.name).toBe('main');
    expect(out(b)).toBe('13 + 7 = 20');
  });

  test('assembly program: labels, breakpoints, registers as watches', () => {
    const f = file('ex:count.asm');
    const build = ideCompile(f, f.original);
    expect(build.ok).toBe(true);
    const b = new Bench();
    b.loadProgram(build);
    const loop = build.asm!.symbols.get('loop')!;
    b.breakpoints.add(loop);
    b.run(1000);
    b.run(1000); // second visit of `loop`
    expect(b.m.pc).toBe(loop);
    expect(b.watch('R0').value).toBe(1);
    expect(b.fnAt(b.m.pc)?.name).toBe('loop');
    expect(b.disasm(loop)).toBe('MOV R1, R0');
  });

  test('booting the whole system with an edited kernel', () => {
    const f = file('sys:kernel/kernel.sd');
    const edited = f.original.replace('DAWN kernel 1.0', 'DAWN kernel 1.0+');
    expect(edited).not.toBe(f.original);
    const build = ideCompile(f, edited);
    expect(build.ok).toBe(true);
    const { rom, disk } = systemFor(f, build);
    const b = new Bench();
    b.loadSystem(build, rom, disk);
    // stop at the kernel's main
    const main = build.asm!.symbols.get('main')!;
    b.breakpoints.add(main);
    let stop = null;
    for (let i = 0; i < 400 && !stop; i++) stop = b.run(100_000);
    expect(stop).toBe('breakpoint');
    expect(b.fnAt(b.m.pc)?.name).toBe('main');
    expect(b.locOf(b.m.pc)?.file).toBe('kernel.sd');
    b.breakpoints.clear();
    for (let i = 0; i < 400; i++) b.run(100_000);
    const text = String.fromCharCode(...Array.from(b.m.mem.subarray(0xf000, 0xf000 + 2000), (w) => w & 0xff || 32));
    expect(text).toContain('DAWN kernel 1.0+');
    expect(text).toContain('/home>');
  });
});
