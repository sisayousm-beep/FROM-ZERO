/**
 * Peripheral devices of the FROM ZERO computer, reached by the CPU through
 * the IN / OUT instructions (port I/O). Video memory is memory-mapped and
 * lives in Machine.mem; the display device here only holds control state.
 *
 * Timing rule: device time advances only at instruction boundaries (and
 * during WAIT idle cycles). Every read/write receives `now`, the cycle count
 * at the start of the current instruction. This makes device behaviour
 * identical in the precise (cycle-by-cycle) and fast (instruction-by-
 * instruction) CPU modes.
 */
import { CPUID_VALUE, PORT, VEC } from '../isa/isa';

export const BLOCK_WORDS = 256;

/** Keyboard state bits (port KBD_KEYS). */
export const KEYBIT = {
  UP: 1 << 0,
  DOWN: 1 << 1,
  LEFT: 1 << 2,
  RIGHT: 1 << 3,
  SPACE: 1 << 4,
  ENTER: 1 << 5,
  ESC: 1 << 6,
  W: 1 << 7,
  A: 1 << 8,
  S: 1 << 9,
  D: 1 << 10,
  SHIFT: 1 << 11,
  CTRL: 1 << 12,
  P: 1 << 13,
  R: 1 << 14,
  Q: 1 << 15,
} as const;

/** Character codes placed in the keyboard buffer for special keys. */
export const KEYCODE = {
  BACKSPACE: 8,
  TAB: 9,
  ENTER: 10,
  ESC: 27,
  DELETE: 127,
  UP: 0x80,
  DOWN: 0x81,
  LEFT: 0x82,
  RIGHT: 0x83,
  HOME: 0x84,
  END: 0x85,
  PGUP: 0x86,
  PGDN: 0x87,
  F1: 0x90,
} as const;

/** Default 16-colour palette, 12-bit 0xRGB. */
export const DEFAULT_PALETTE = [
  0x111, 0x237, 0x384, 0x288, 0xa33, 0x739, 0x962, 0xbba,
  0x555, 0x59e, 0x7c6, 0x6cc, 0xe53, 0xd7c, 0xec4, 0xeed,
];

export interface DeviceHooks {
  serial?: (ch: number) => void;
  tone?: (freq: number, durationMs: number) => void;
}

export class Devices {
  hooks: DeviceHooks = {};

  // Interrupt controller
  pending = 0;
  mask = 0xffff;

  // Serial line
  serialOut: number[] = [];
  serialIn: number[] = [];

  // Timer
  timerCtrl = 0;
  timerPeriod = 0;
  ticks = 0;
  nextTick = Infinity;
  private cycLatch = 0;

  // Keyboard
  kbdBuf: number[] = [];
  kbdKeys = 0;
  kbdCtrl = 0;
  keyEvents = 0;

  // Disk
  readonly disk: Uint16Array;
  readonly diskBlocks: number;
  diskBlock = 0;
  diskIndex = 0;
  diskStatus = 1;
  readonly diskBuf = new Uint16Array(BLOCK_WORDS);
  dirtyBlocks = new Set<number>();
  diskReads = 0;
  diskWrites = 0;

  // Display
  dispMode = 1;
  cursor = 0xffff;
  border = 0;
  palIndex = 0;
  readonly palette = new Uint16Array(DEFAULT_PALETTE);
  paletteVersion = 0;

  // Sound
  sndFreq = 0;
  tones = 0;

  // Random number generator (xorshift16)
  rng = 0xace1;
  rngSeed = 0xace1;

  // Power controller: 0 = none, 1 = off, 2 = reset
  powerRequest = 0;

  /** Log of I/O writes (port, value) for differential testing; null = off. */
  ioLog: number[] | null = null;

  constructor(diskBlocks = 2048, disk?: Uint16Array) {
    this.diskBlocks = diskBlocks;
    this.disk = disk ?? new Uint16Array(diskBlocks * BLOCK_WORDS);
  }

  reset(): void {
    this.pending = 0;
    this.mask = 0xffff;
    this.serialIn.length = 0;
    this.timerCtrl = 0;
    this.timerPeriod = 0;
    this.ticks = 0;
    this.nextTick = Infinity;
    this.cycLatch = 0;
    this.kbdBuf.length = 0;
    this.kbdCtrl = 0;
    this.diskBlock = 0;
    this.diskIndex = 0;
    this.diskStatus = 1;
    this.dispMode = 1;
    this.cursor = 0xffff;
    this.border = 0;
    this.palIndex = 0;
    this.palette.set(DEFAULT_PALETTE);
    this.paletteVersion++;
    this.sndFreq = 0;
    this.rng = this.rngSeed || 0xace1;
    this.powerRequest = 0;
  }

  raise(vec: number): void {
    this.pending |= 1 << vec;
  }

  /** Lowest pending, unmasked interrupt vector, or 0. */
  irqVector(): number {
    const p = this.pending & this.mask;
    if (!p) return 0;
    for (let v = 0; v < 16; v++) if (p & (1 << v)) return v;
    return 0;
  }

  /** Advance device time to `now` (an instruction boundary). */
  tick(now: number): void {
    if (now >= this.nextTick) {
      const period = this.timerPeriod * 16;
      if (period <= 0) {
        this.nextTick = Infinity;
        return;
      }
      while (now >= this.nextTick) {
        this.ticks = (this.ticks + 1) & 0xffff;
        this.nextTick += period;
      }
      if (this.timerCtrl & 2) this.raise(VEC.TIMER);
    }
  }

  nextEvent(): number {
    return this.nextTick;
  }

  private reschedule(now: number): void {
    const period = this.timerPeriod * 16;
    this.nextTick = this.timerCtrl & 1 && period > 0 ? now + period : Infinity;
  }

  read(port: number, now: number): number {
    switch (port) {
      case PORT.SERIAL_DATA:
        return this.serialIn.length ? this.serialIn.shift()! & 0xffff : 0;
      case PORT.SERIAL_STATUS:
        return this.serialIn.length ? 1 : 0;
      case PORT.TIMER_CTRL:
        return this.timerCtrl;
      case PORT.TIMER_PERIOD:
        return this.timerPeriod;
      case PORT.TIMER_TICKS:
        return this.ticks;
      case PORT.TIMER_CYC_LO:
        this.cycLatch = Math.floor(now / 65536) & 0xffff;
        return now & 0xffff;
      case PORT.TIMER_CYC_HI:
        return this.cycLatch;
      case PORT.KBD_STATUS:
        return this.kbdBuf.length;
      case PORT.KBD_DATA:
        return this.kbdBuf.length ? this.kbdBuf.shift()! : 0;
      case PORT.KBD_KEYS:
        return this.kbdKeys;
      case PORT.KBD_CTRL:
        return this.kbdCtrl;
      case PORT.DISK_BLOCK:
        return this.diskBlock;
      case PORT.DISK_DATA: {
        const v = this.diskBuf[this.diskIndex & (BLOCK_WORDS - 1)];
        this.diskIndex = (this.diskIndex + 1) & (BLOCK_WORDS - 1);
        return v;
      }
      case PORT.DISK_STATUS:
        return this.diskStatus;
      case PORT.DISK_INDEX:
        return this.diskIndex;
      case PORT.DISK_SIZE:
        return this.diskBlocks;
      case PORT.DISP_MODE:
        return this.dispMode;
      case PORT.DISP_CURSOR:
        return this.cursor;
      case PORT.DISP_BORDER:
        return this.border;
      case PORT.PAL_INDEX:
        return this.palIndex;
      case PORT.PAL_DATA:
        return this.palette[this.palIndex & 15];
      case PORT.SND_FREQ:
        return this.sndFreq;
      case PORT.RNG: {
        let x = this.rng;
        x ^= (x << 7) & 0xffff;
        x ^= x >>> 9;
        x ^= (x << 8) & 0xffff;
        this.rng = x & 0xffff;
        return this.rng;
      }
      case PORT.INT_PENDING:
        return this.pending;
      case PORT.INT_MASK:
        return this.mask;
      case PORT.CPUID:
        return CPUID_VALUE;
      case PORT.MEMSIZE:
        return 64;
      default:
        return 0;
    }
  }

  write(port: number, value: number, now: number): void {
    value &= 0xffff;
    if (this.ioLog) this.ioLog.push(port, value);
    switch (port) {
      case PORT.SERIAL_DATA:
        this.serialOut.push(value);
        if (this.serialOut.length > 65536) this.serialOut.splice(0, 32768);
        this.hooks.serial?.(value);
        break;
      case PORT.TIMER_CTRL:
        this.timerCtrl = value & 3;
        this.reschedule(now);
        break;
      case PORT.TIMER_PERIOD:
        this.timerPeriod = value;
        this.reschedule(now);
        break;
      case PORT.TIMER_TICKS:
        this.ticks = value;
        break;
      case PORT.KBD_CTRL:
        this.kbdCtrl = value & 1;
        break;
      case PORT.DISK_BLOCK:
        this.diskBlock = value;
        break;
      case PORT.DISK_CMD:
        this.diskIndex = 0;
        if (value === 1 || value === 2) {
          if (this.diskBlock >= this.diskBlocks) {
            this.diskStatus = 3; // ready + error
            break;
          }
          const base = this.diskBlock * BLOCK_WORDS;
          if (value === 1) {
            this.diskBuf.set(this.disk.subarray(base, base + BLOCK_WORDS));
            this.diskReads++;
          } else {
            this.disk.set(this.diskBuf, base);
            this.dirtyBlocks.add(this.diskBlock);
            this.diskWrites++;
          }
          this.diskStatus = 1;
        }
        break;
      case PORT.DISK_DATA:
        this.diskBuf[this.diskIndex & (BLOCK_WORDS - 1)] = value;
        this.diskIndex = (this.diskIndex + 1) & (BLOCK_WORDS - 1);
        break;
      case PORT.DISK_INDEX:
        this.diskIndex = value & (BLOCK_WORDS - 1);
        break;
      case PORT.DISP_MODE:
        this.dispMode = value & 3;
        break;
      case PORT.DISP_CURSOR:
        this.cursor = value;
        break;
      case PORT.DISP_BORDER:
        this.border = value & 15;
        break;
      case PORT.PAL_INDEX:
        this.palIndex = value & 15;
        break;
      case PORT.PAL_DATA:
        this.palette[this.palIndex & 15] = value & 0xfff;
        this.paletteVersion++;
        break;
      case PORT.SND_FREQ:
        this.sndFreq = value;
        break;
      case PORT.SND_DUR:
        this.tones++;
        this.hooks.tone?.(this.sndFreq, value);
        break;
      case PORT.RNG:
        this.rng = value || 0xace1;
        break;
      case PORT.INT_ACK:
        this.pending &= ~value;
        break;
      case PORT.INT_MASK:
        this.mask = value;
        break;
      case PORT.POWER:
        if (value === 1 || value === 2) this.powerRequest = value;
        break;
      default:
        break;
    }
  }

  // ───────────── host side (the physical world outside the computer) ─────────────

  /** A key was typed: put its character code into the buffer. */
  typeKey(code: number): void {
    if (this.kbdBuf.length < 64) this.kbdBuf.push(code & 0xffff);
    this.keyEvents++;
    if (this.kbdCtrl & 1) this.raise(VEC.KEYBOARD);
  }

  setKeys(bits: number): void {
    this.kbdKeys = bits & 0xffff;
  }

  /** Copy of the state that must survive a worker hand-off or mode switch. */
  snapshot() {
    return {
      pending: this.pending,
      mask: this.mask,
      timerCtrl: this.timerCtrl,
      timerPeriod: this.timerPeriod,
      ticks: this.ticks,
      nextTick: this.nextTick,
      kbdBuf: this.kbdBuf.slice(),
      kbdKeys: this.kbdKeys,
      kbdCtrl: this.kbdCtrl,
      diskBlock: this.diskBlock,
      diskIndex: this.diskIndex,
      diskStatus: this.diskStatus,
      diskBuf: this.diskBuf.slice(),
      dispMode: this.dispMode,
      cursor: this.cursor,
      border: this.border,
      palIndex: this.palIndex,
      palette: this.palette.slice(),
      sndFreq: this.sndFreq,
      rng: this.rng,
      powerRequest: this.powerRequest,
      serialIn: this.serialIn.slice(),
    };
  }

  restore(s: ReturnType<Devices['snapshot']>): void {
    Object.assign(this, {
      pending: s.pending, mask: s.mask, timerCtrl: s.timerCtrl, timerPeriod: s.timerPeriod, ticks: s.ticks,
      nextTick: s.nextTick, kbdBuf: s.kbdBuf.slice(), kbdKeys: s.kbdKeys, kbdCtrl: s.kbdCtrl, diskBlock: s.diskBlock,
      diskIndex: s.diskIndex, diskStatus: s.diskStatus, dispMode: s.dispMode, cursor: s.cursor, border: s.border,
      palIndex: s.palIndex, sndFreq: s.sndFreq, rng: s.rng, powerRequest: s.powerRequest, serialIn: s.serialIn.slice(),
    });
    this.diskBuf.set(s.diskBuf);
    this.palette.set(s.palette);
    this.paletteVersion++;
  }
}
