/**
 * DAWN without a screen: boots the real system image (boot ROM → disk →
 * kernel → shell) on the fast CPU and drives it through the keyboard, the
 * way a person at the machine would. The OS tests use it, and so does the
 * Journey grader, which runs a learner's program on a private copy of the
 * disk and reads back what the machine printed, drew and wrote.
 */
import { buildSystem, type SystemImage } from './build';
import { Machine } from '../core/machine/machine';
import { FastCPU } from '../core/cpu/fast';
import { DawnFS } from './fs';
import { MEM } from '../core/isa/isa';

let cached: SystemImage | null = null;
/** The system image, built once per page (or test run). */
export function system(): SystemImage {
  return (cached ??= buildSystem());
}

export function screenText(m: Machine): string {
  const rows: string[] = [];
  for (let y = 0; y < 25; y++) {
    let s = '';
    for (let x = 0; x < 80; x++) {
      const c = m.mem[MEM.TEXT_START + y * 80 + x] & 0xff;
      s += c >= 32 && c < 127 ? String.fromCharCode(c) : ' ';
    }
    rows.push(s.trimEnd());
  }
  return rows.join('\n');
}

/** Colour number (0–15) of one point of the 160 × 100 picture screen. */
export function pixelAt(m: Machine, x: number, y: number): number {
  const w = m.mem[MEM.FB_START + y * 40 + (x >> 2)];
  return (w >> ((3 - (x & 3)) * 4)) & 15;
}

export class DawnVM {
  readonly m: Machine;
  readonly cpu: FastCPU;
  private mark = 0;

  /** `sys` defaults to the cached image; the fault-injection tests pass a fresh build. */
  constructor(disk?: Uint16Array, sys: SystemImage = system()) {
    this.m = new Machine(2048, disk ?? sys.disk.slice());
    this.m.loadROM(sys.rom);
    this.m.reset();
    this.cpu = new FastCPU(this.m);
  }

  get serial(): string {
    return String.fromCharCode(...this.m.dev.serialOut);
  }

  /** Output since the last call. */
  take(): string {
    const s = this.serial.slice(this.mark);
    this.mark = this.serial.length;
    return s;
  }

  /** Run until the shell shows its prompt (or the budget runs out). */
  untilPrompt(maxCycles = 60_000_000): string {
    const start = this.m.cycles;
    const from = this.mark;
    while (this.m.cycles - start < maxCycles) {
      this.cpu.run(200_000);
      if (this.m.state !== 'running' && this.m.state !== 'waiting') break;
      const out = this.serial.slice(from);
      if (this.m.state === 'waiting' && this.m.dev.kbdBuf.length === 0 && /> $/.test(out)) break;
    }
    return this.take();
  }

  boot(): string {
    return this.untilPrompt(80_000_000);
  }

  type(text: string): void {
    for (const ch of text) this.m.dev.typeKey(ch === '\n' ? 10 : ch.charCodeAt(0));
  }

  key(code: number): void {
    this.m.dev.typeKey(code);
  }

  /** Type a command line and return everything printed until the next prompt. */
  cmd(line: string, maxCycles = 60_000_000): string {
    this.take();
    this.type(line + '\n');
    return this.untilPrompt(maxCycles);
  }

  /** Run a fixed number of cycles (for real-time programs). */
  runFor(cycles: number): void {
    this.cpu.run(cycles);
  }

  screen(): string {
    return screenText(this.m);
  }

  pixel(x: number, y: number): number {
    return pixelAt(this.m, x, y);
  }

  /** The disk as the host sees it (to check what the kernel wrote). */
  fs(): DawnFS {
    return new DawnFS(this.m.dev.disk);
  }
}

/** A fresh copy of the system disk with extra files written on it (before boot). */
export function diskWith(files: { path: string; data: ArrayLike<number> | string }[]): Uint16Array {
  const disk = system().disk.slice();
  const fs = new DawnFS(disk);
  for (const f of files) {
    const dir = f.path.slice(0, f.path.lastIndexOf('/'));
    if (dir && !fs.lookup(dir)) fs.mkdir(dir);
    fs.writeFile(f.path, f.data);
  }
  return disk;
}
