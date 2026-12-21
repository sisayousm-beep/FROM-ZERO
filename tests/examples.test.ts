/**
 * The IDE's example programs: each one is compiled (or assembled) and run on
 * the bare machine, and its output is checked. They are what a learner first
 * runs, so they must actually work.
 */
import { describe, expect, test } from 'vitest';
import { runSeed } from './seed-helpers';
import { load, runFast } from './helpers';
import SUM from '../src/app/examples/sum.sd?raw';
import HELLO from '../src/app/examples/hello.sd?raw';
import FIB from '../src/app/examples/fib.sd?raw';
import SORT from '../src/app/examples/sort.sd?raw';
import LIST from '../src/app/examples/list.sd?raw';
import ECHO from '../src/app/examples/echo.sd?raw';
import PIXELS from '../src/app/examples/pixels.sd?raw';
import COUNT from '../src/app/examples/count.asm?raw';

describe('IDE examples', () => {
  test('sum: 13 + 7', () => {
    expect(runSeed(SUM).out).toBe('13 + 7 = 20\n');
    // the trace build keeps the addition (no constant folding)
    expect(runSeed(SUM, { fold: false }).out).toBe('13 + 7 = 20\n');
  });
  test('hello', () => {
    const out = runSeed(HELLO).out;
    expect(out).toContain('Hello, FROM ZERO!\n');
    expect(out).toContain('line 5  0101\n');
  });
  test('fib (recursion)', () => {
    const out = runSeed(FIB).out;
    expect(out).toContain('fib(0) = 0\n');
    expect(out).toContain('fib(14) = 377\n');
  });
  test('sort', () => {
    const out = runSeed(SORT).out.trim().split('\n');
    expect(out[0].trim()).toBe('29 3 71 14 -5 42 8 0 16 7');
    expect(out[1].trim()).toBe('-5 0 3 7 8 14 16 29 42 71');
  });
  test('list (structs, pointers, malloc)', () => {
    const out = runSeed(LIST).out;
    expect(out).toContain('36 -> 25 -> 16 -> 9 -> 4 -> 1 -> null\n');
    expect(out).toContain('sum = 91\n');
  });
  test('echo (keyboard input)', () => {
    const out = runSeed(ECHO, { input: 'ada\n' }).out;
    expect(out).toContain('Hello, ADA!');
  });
  test('pixels (framebuffer)', () => {
    const r = runSeed(PIXELS);
    expect(r.m.dev.dispMode).toBe(3);
    // pixel (x, y) has colour ((x + y) >> 3) & 15; check a few
    const px = (x: number, y: number) => (r.m.mem[0xe000 + y * 40 + (x >> 2)] >> ((3 - (x & 3)) * 4)) & 15;
    expect(px(0, 0)).toBe(0);
    expect(px(8, 0)).toBe(1);
    expect(px(100, 60)).toBe(((160 >> 3) & 15));
    expect(r.out).toContain('160x100, 16 colours');
  });
  test('count.asm (assembly)', () => {
    const { m } = load(COUNT);
    runFast(m, 100_000);
    expect(m.state).toBe('halted');
    expect(String.fromCharCode(...m.dev.serialOut)).toBe('0123456789');
    expect(m.mem[0xf000] & 0xff).toBe('0'.charCodeAt(0));
    expect(m.mem[0xf000 + 18] & 0xff).toBe('9'.charCodeAt(0));
  });
});
