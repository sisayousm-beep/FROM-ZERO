/**
 * Test harness for DAWN: boots the real system image (boot ROM → disk →
 * kernel → shell) on the fast CPU and drives it through the keyboard,
 * the way a person at the machine would.
 */
import { buildSystem, type SystemImage } from '../src/sys/build';
import { Machine } from '../src/core/machine/machine';
import { FastCPU } from '../src/core/cpu/fast';
import { DawnFS } from '../src/sys/fs';

let cached: SystemImage | null = null;
export function system(): SystemImage {
  return (cached ??= buildSystem());
}

export function screenText(m: Machine): string {
  const rows: string[] = [];
  for (let y = 0; y < 25; y++) {
    let s = '';
    for (let x = 0; x < 80; x++) {
      const c = m.mem[0xf000 + y * 80 + x] & 0xff;
      s += c >= 32 && c < 127 ? String.fromCharCode(c) : ' ';
    }
    rows.push(s.trimEnd());
  }
  return rows.join('\n');
}

export class DawnVM {
  readonly m: Machine;
  readonly cpu: FastCPU;
  private mark = 0;

  constructor(disk?: Uint16Array) {
    const sys = system();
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

  /** The disk as the host sees it (to check what the kernel wrote). */
  fs(): DawnFS {
    return new DawnFS(this.m.dev.disk);
  }
}
