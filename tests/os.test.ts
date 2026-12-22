/**
 * DAWN operating system tests. Every test boots the real system — boot ROM
 * (ZASM) → kernel loaded from disk (SEED) → /bin/sh (SEED) — on the Z16 and
 * drives it through the keyboard, then checks the screen, the serial line,
 * memory and the disk.
 */
import { describe, expect, it } from 'vitest';
import { DawnVM, system } from './os-helpers';
import { DawnFS } from '../src/sys/fs';
import { FastCPU } from '../src/core/cpu/fast';
import { MicroCPU } from '../src/core/cpu/micro';
import type { Machine } from '../src/core/machine/machine';
import { clone, diffMachines, gateAlu } from './helpers';

function booted(disk?: Uint16Array): DawnVM {
  const vm = new DawnVM(disk);
  vm.boot();
  return vm;
}

/** Position of the serpent's head on the text screen, or null. */
function headPos(vm: DawnVM): [number, number] | null {
  const lines = vm.screen().split('\n');
  for (let y = 3; y < 23; y++) {
    const x = lines[y].search(/[<>^v]/);
    if (x >= 0) return [x, y];
  }
  return null;
}

describe('boot', () => {
  it('goes from the boot ROM through the disk and kernel to the shell prompt', () => {
    const vm = new DawnVM();
    const out = vm.boot();
    const sys = system();
    expect(out).toContain('FROM ZERO  Z16 BOOT ROM 1.0');
    expect(out).toContain('ALU    SELF-TEST 6/6 OK');
    // On screen the progress counter overwrites itself; the serial log keeps every step.
    expect(out).toMatch(/MEMORY 1K2K3K[\dK]*55K WORDS \(0400-DFFF\) OK/);
    expect(vm.screen()).toContain('MEMORY 55K WORDS (0400-DFFF) OK');
    expect(out).toContain('DISK   2048 BLOCKS x 256 WORDS');
    expect(out).toContain(`KERNEL ............ ${sys.kernelImage.length} WORDS AT 0410`);
    expect(out).toMatch(/CHECKSUM [0-9A-F]{4} OK/);
    expect(out).toContain('DAWN kernel 1.0');
    // The kernel reports its real layout: the image end it prints is the
    // assembler's __end for the kernel build.
    const end = sys.kernel.asmResult!.symbols.get('__end')!;
    expect(out).toContain(`kernel 0410-${(end - 1).toString(16).toUpperCase().padStart(4, '0')}`);
    expect(out).toContain('ok timer: 60 Hz (period 8333 x 16 cycles)');
    expect(out).toMatch(/ok disk: 2048 blocks, DawnFS mounted, \d+ blocks free/);
    expect(out).toContain('DAWN OS 1.0');
    expect(out.endsWith('/home> ')).toBe(true);
    // Waiting for a key, the CPU sleeps in WAIT instead of spinning.
    expect(vm.m.state).toBe('waiting');
    expect(vm.m.cycles).toBeLessThan(12_000_000);
    // The same text is on the memory-mapped screen.
    expect(vm.screen()).toContain('/home>');
  });

  it('stops with a clear message when the kernel checksum is wrong', () => {
    const disk = system().disk.slice();
    disk[256 + 100] ^= 1; // flip one bit of the kernel image on disk
    const vm = new DawnVM(disk);
    vm.runFor(10_000_000);
    expect(vm.serial).toContain('MISMATCH');
    expect(vm.serial).toContain('SYSTEM HALTED');
    expect(vm.serial).not.toContain('DAWN kernel');
  });
});

describe('shell and file system', () => {
  it('runs the file commands', () => {
    const vm = booted();
    expect(vm.cmd('ls')).toMatch(/notes\.txt\s+\d+[\s\S]*readme\.txt/);
    expect(vm.cmd('mkdir work')).not.toContain('work:');
    expect(vm.cmd('cd work')).toContain('/home/work> ');
    expect(vm.cmd('pwd')).toContain('\n/home/work\n');
    vm.cmd('echo hello there > a.txt');
    vm.cmd('echo second line >> a.txt');
    expect(vm.cmd('cat a.txt')).toContain('hello there\nsecond line\n');
    expect(vm.cmd('cp a.txt b.txt')).toContain('24 words copied');
    vm.cmd('mv b.txt c.txt');
    const ls = vm.cmd('ls');
    expect(ls).toContain('a.txt');
    expect(ls).toContain('c.txt');
    expect(ls).not.toContain('b.txt');
    vm.cmd('mkdir sub');
    vm.cmd('mv c.txt sub');
    expect(vm.cmd('cat sub/c.txt')).toContain('hello there');
    vm.cmd('rm a.txt sub/c.txt');
    vm.cmd('rm sub');
    vm.cmd('cd ..');
    vm.cmd('rm work');
    expect(vm.cmd('ls')).not.toContain('work');
    expect(vm.fs().check()).toEqual([]);
  });

  it('reports file-system errors from the kernel', () => {
    const vm = booted();
    expect(vm.cmd('cat nosuch.txt')).toContain('nosuch.txt: no such file or directory');
    expect(vm.cmd('rm /bin')).toContain('/bin: directory not empty');
    expect(vm.cmd('rm /home')).toContain('/home: busy'); // the current directory
    expect(vm.cmd('mkdir /bin')).toContain('/bin: already exists');
    expect(vm.cmd('cd notes.txt')).toContain('notes.txt: not a directory');
    expect(vm.cmd('mkdir averyveryverylongname')).toContain('bad name');
    expect(vm.cmd('run /home/notes.txt')).toContain('not an executable');
    expect(vm.cmd('frobnicate')).toContain('frobnicate: command not found');
    expect(vm.cmd('rm /')).toContain('/: busy');
  });

  it('kernel and host read each other’s writes (same disk format)', () => {
    const sys = system();
    const disk = sys.disk.slice();
    const hostFs = new DawnFS(disk);
    hostFs.writeFile('/home/host.txt', 'written by the host\n');
    const vm = booted(disk);
    expect(vm.cmd('cat host.txt')).toContain('written by the host');
    vm.cmd('echo written by the kernel > kern.txt');
    expect(vm.fs().readText('/home/kern.txt')).toBe('written by the kernel\n');
    // A multi-block file: the 22 K-word kernel file-system source.
    expect(vm.cmd('cp /src/kernel/fs.sd /home/big.sd', 200_000_000)).toMatch(/\d+ words copied/);
    const original = vm.fs().readText('/src/kernel/fs.sd')!;
    expect(original.length).toBeGreaterThan(256 * 40);
    expect(vm.fs().readText('/home/big.sd')).toBe(original);
    expect(vm.fs().check()).toEqual([]);
  });

  it('keeps files across a reboot', () => {
    const vm = booted();
    vm.cmd('echo still here > keep.txt');
    vm.take();
    vm.type('reboot\n');
    const out = vm.untilPrompt(100_000_000);
    expect(out).toContain('restarting');
    expect(out).toContain('Z16 BOOT ROM');
    expect(vm.cmd('cat keep.txt')).toContain('still here');
  });

  it('remembers commands (history kept by the kernel across shell reloads)', () => {
    const vm = booted();
    vm.cmd('echo one');
    vm.cmd('hello');
    const h = vm.cmd('history');
    expect(h).toMatch(/1\s+echo one/);
    expect(h).toMatch(/2\s+hello/);
    // Up arrow recalls the previous command.
    vm.take();
    vm.key(0x80);
    vm.key(10);
    expect(vm.untilPrompt()).toContain('history');
  });
});

describe('programs', () => {
  it('pass arguments and return to the shell', () => {
    const vm = booted();
    expect(vm.cmd('hello world 42')).toContain('you said: world 42');
    expect(vm.cmd('fib 100')).toContain('F(100) = 354224848179261915075');
    expect(vm.cmd('fact 30')).toContain('30! = 265252859812191058636308480000000');
    expect(vm.cmd('primes 100')).toContain('25 primes up to 100');
    expect(vm.cmd('primes 20000', 200_000_000)).toContain('2262 primes up to 20000');
  });

  it('calc evaluates expressions and reports errors', () => {
    const vm = booted();
    expect(vm.cmd('calc (13 + 7) * 3')).toContain('= 60   hex 003C   bin 0000000000111100');
    expect(vm.cmd('calc 0x1F & 12 | 1 << 10')).toContain('= 1036');
    expect(vm.cmd('calc -7 / 2')).toContain('= -3');
    expect(vm.cmd('calc 32767 + 1')).toContain('overflow');
    expect(vm.cmd('calc 10 / (5 - 5)')).toContain('division by zero');
    expect(vm.cmd('calc 2 +* 3')).toContain('syntax error');
    vm.take();
    vm.type('calc\n');
    vm.untilPrompt();
    vm.type('x = 6 * 7\nx + ans\nquit\n');
    const out = vm.untilPrompt();
    expect(out).toContain('= 42');
    expect(out).toContain('= 84');
  });

  it('the editor creates, edits and saves a file', () => {
    const vm = booted();
    vm.take();
    vm.type('edit memo.txt\n');
    vm.runFor(3_000_000);
    vm.type('Hello editor\nsecond line');
    vm.runFor(20_000_000);
    vm.key(0x80); // up
    vm.key(0x84); // home
    vm.type('>> ');
    vm.runFor(10_000_000);
    const screen = vm.screen().split('\n');
    expect(screen[0]).toContain('memo.txt  [modified]');
    expect(screen[1]).toBe('>> Hello editor');
    expect(screen[2]).toBe('second line');
    vm.key(19); // Ctrl+S
    vm.runFor(5_000_000);
    expect(vm.screen().split('\n')[24]).toContain('saved 27 characters');
    vm.key(27);
    vm.untilPrompt();
    expect(vm.fs().readText('/home/memo.txt')).toBe('>> Hello editor\nsecond line');
  });
});

describe('protection and control', () => {
  it('a user program cannot read kernel memory: the CPU traps and the kernel stops it', () => {
    const vm = booted();
    expect(vm.cmd('peek F000 2')).toMatch(/F000: [0-9A-F]{4} [0-9A-F]{4}/);
    const out = vm.cmd('peek 0410');
    expect(out).toContain('program crashed: PROTECTION (kernel memory)');
    expect(out).toContain('address=0410');
    expect(out).toContain('[program stopped by the kernel]');
    expect(out.endsWith('/home> ')).toBe(true);
    expect(vm.cmd('sysinfo')).toContain('1 stopped by faults');
  });

  it('Ctrl+C stops a program that is waiting in the kernel and one that is computing', () => {
    const vm = booted();
    vm.take();
    vm.type('serpent\n');
    vm.runFor(20_000_000);
    expect(vm.screen()).toContain('SERPENT');
    vm.key(3);
    expect(vm.untilPrompt()).toContain('^C');
    vm.take();
    vm.type('primes 20000\n');
    vm.runFor(2_500_000);
    vm.key(3);
    const out = vm.untilPrompt();
    expect(out).toContain('^C');
    expect(out).not.toContain('2262 primes');
  });

  it('the timer interrupt keeps time: one tick every 133,328 cycles (60 Hz at 8 MHz)', () => {
    const vm = booted();
    const read = () => {
      const m = /up .*\((\d+) timer ticks/.exec(vm.cmd('uptime'));
      return [Number(m![1]), vm.m.cycles] as const;
    };
    const [t1, c1] = read();
    vm.runFor(40_000_000);
    const [t2, c2] = read();
    const expected = (c2 - c1) / (8333 * 16);
    expect(Math.abs(t2 - t1 - expected)).toBeLessThanOrEqual(2);
  });

  it('uptime stays right after 65,536 ticks (18.2 minutes), where a 16-bit counter wraps', () => {
    const vm = booted();
    for (const target of [70_000, 140_000]) {
      vm.runFor(70_000 * 8333 * 16);
      const m = /up (\d+) min (\d+) s \((\d+) timer ticks/.exec(vm.cmd('uptime'))!;
      const ticks = Number(m[3]);
      expect(ticks).toBeGreaterThan(target);
      expect(Math.abs(ticks - vm.m.cycles / (8333 * 16))).toBeLessThan(120); // the timer starts late in the boot
      expect(Number(m[1]) * 60 + Number(m[2])).toBe(Math.floor(ticks / 60));
    }
  });
});

describe('games', () => {
  it('serpent moves in real time, turns with the keys and ends at a wall', () => {
    const vm = booted();
    vm.take();
    vm.type('serpent\n');
    vm.runFor(10_000_000);
    expect(vm.screen()).toMatch(/SERPENT\s+score 0\s+level 1\s+length 4/);
    const a = headPos(vm)!;
    vm.runFor(10_000_000);
    const b = headPos(vm)!;
    expect(b[1]).toBe(a[1]);
    expect(b[0]).toBeGreaterThan(a[0]); // moving right by itself
    vm.key(0x81); // down
    vm.runFor(5_000_000);
    const c = headPos(vm)!;
    expect(c[1]).toBeGreaterThan(b[1]);
    expect(vm.screen()).toContain('v');
    vm.runFor(60_000_000);
    expect(vm.screen()).toContain('GAME  OVER');
    vm.key(27);
    expect(vm.untilPrompt()).toContain('serpent: final score');
  });

  it('bricks draws on the graphics screen and the ball breaks bricks', () => {
    const vm = booted();
    vm.take();
    vm.type('bricks\n');
    vm.runFor(15_000_000);
    expect(vm.m.dev.dispMode).toBe(3);
    const countLit = () => {
      let n = 0;
      for (let i = 0xe000; i < 0xe000 + 4000; i++) if (vm.m.mem[i]) n++;
      return n;
    };
    const before = countLit();
    expect(before).toBeGreaterThan(800);
    expect(vm.screen().split('\n')[0]).toMatch(/BRICKS\s+score 0\s+lives 3/);
    vm.type(' ');
    vm.runFor(40_000_000);
    const hud = vm.screen().split('\n')[0];
    const score = Number(/score (\d+)/.exec(hud)![1]);
    expect(score).toBeGreaterThan(0);
    expect(countLit()).toBeLessThan(before);
    vm.key(27);
    expect(vm.untilPrompt()).toContain('bricks: score');
    expect(vm.m.dev.dispMode).toBe(1);
  });
});

/** Run to the first instruction boundary at or after `cycles`. */
function runTo(m: Machine, mode: 'fast' | 'micro', cycles: number): void {
  if (mode === 'fast') {
    new FastCPU(m).run(Math.max(0, cycles - m.cycles));
    return;
  }
  const u = new MicroCPU(m, gateAlu());
  u.recording = false;
  while ((m.state === 'running' || m.state === 'waiting') && !((u.atBoundary || m.state === 'waiting') && m.cycles >= cycles)) {
    u.step();
  }
}

describe('precise and fast CPUs on the real OS', () => {
  it('agree on every register, memory word and device after running the shell', () => {
    const vm = booted();
    const a = vm.m;
    a.dev.serialOut.length = 0;
    const b = clone(a);
    for (const m of [a, b]) for (const ch of 'ls\n') m.dev.typeKey(ch === '\n' ? 10 : ch.charCodeAt(0));
    const target = a.cycles + 120_000;
    runTo(a, 'fast', target);
    runTo(b, 'micro', target);
    expect(diffMachines(a, b)).toEqual([]);
    expect(a.instret).toBeGreaterThan(5_000);
  }, 120_000);
});
