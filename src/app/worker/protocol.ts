/**
 * Messages between the page and the virtual-computer worker.
 *
 * The worker owns the machine: it builds the system from source, runs the
 * CPU paced to a target clock, keeps the disk in IndexedDB and sends the
 * screen and machine state back about 60 times a second. The page only
 * draws frames and forwards keys; it never computes anything the machine
 * computes (see docs/ARCHITECTURE.md, "host ↔ VM interface").
 */
import type { CpuState, RegSnapshot } from '../../core/machine/machine';

export type ToWorker =
  | { type: 'init' }
  | { type: 'power'; on: boolean }
  | { type: 'reset' }
  | { type: 'pause'; paused: boolean }
  | { type: 'speed'; hz: number }
  | { type: 'precise'; on: boolean }
  | { type: 'key'; code: number }
  | { type: 'keys'; bits: number }
  /** Type a line into the shell as soon as it is waiting for input. */
  | { type: 'type'; text: string }
  /** Memory window sent with every frame; `follow` re-centres it on PC or SP. */
  | { type: 'watch'; addr: number; count: number; follow?: 'pc' | 'sp' | null }
  | { type: 'frames'; on: boolean }
  | { type: 'snapshot'; id: number }
  /** Write files onto the disk (then restart, since the kernel caches the allocation table). */
  | { type: 'install'; id: number; files: { path: string; words?: number[]; text?: string }[]; run?: string }
  | { type: 'readfile'; id: number; path: string }
  | { type: 'listdir'; id: number; path: string }
  | { type: 'factory'; id: number }
  | { type: 'poke'; id: number; addr: number; value: number }
  | { type: 'flush' };

export interface KernelView {
  /** Path of the user program the kernel is running ('' before the shell starts). */
  prog: string;
  userRunning: boolean;
  syscalls: number;
  programsRun: number;
  faults: number;
  depth: number;
  ticks: number;
  /**
   * Memory of the user program in words, read from its executable header at
   * 6000, the kernel's user_brk and the user stack pointer (null when none runs).
   */
  userMem: { image: number; bss: number; heap: number; stack: number } | null;
}

export interface VmStats {
  /** Number of the one-second statistics window the rates below come from. */
  window: number;
  cycles: number;
  instret: number;
  /**
   * Rates below are measured over the last second of wall time.
   * cyclesPerSec: how fast virtual time ran, idle (WAIT) cycles included. When
   * the clock is not paced (최대), a waiting machine skips to its next timer
   * tick, so this can be far above what the CPU executes.
   */
  cyclesPerSec: number;
  /** Cycles the Z16 actually executed (WAIT idle cycles excluded) per second of wall time. */
  execPerSec: number;
  instrPerSec: number;
  framesPerSec: number;
  /** Fraction of wall time the worker spent executing the CPU. */
  load: number;
  /** Fraction of machine cycles that were not idle (WAIT). */
  busy: number;
  diskReads: number;
  diskWrites: number;
  keyEvents: number;
  kbdBuffered: number;
  tones: number;
  timerTicks: number;
}

export interface Frame {
  type: 'frame';
  seq: number;
  powered: boolean;
  paused: boolean;
  precise: boolean;
  hz: number;
  state: CpuState;
  haltReason: string;
  /** 80×25 text cells (only when video memory changed since the last frame). */
  text?: Uint16Array;
  /** 160×100 framebuffer words (only when video memory changed). */
  fb?: Uint16Array;
  mode: number;
  cursor: number;
  border: number;
  palette: number[];
  keys: number;
  regs: RegSnapshot;
  /** The two words at PC (the next instruction, for the disassembler). */
  next: [number, number];
  stats: VmStats;
  kernel: KernelView;
  watch?: { addr: number; words: Uint16Array; stamps: Uint32Array };
  /** Disk blocks written by the machine that are not in IndexedDB yet (a save in progress counts); 0 = all saved. */
  diskUnsaved: number;
}

export interface ReadyInfo {
  buildMs: number;
  disk: 'fresh' | 'restored' | 'migrated' | 'memory';
  diskNote: string;
  kernelWords: number;
  programs: { name: string; words: number; title: string; kind: string }[];
  kernelSymbols: [string, number][];
  programSymbols: Record<string, [string, number][]>;
  romWords: number;
  bootRomSymbols: [string, number][];
}

export type FromWorker =
  | { type: 'progress'; msg: string }
  | ({ type: 'ready' } & ReadyInfo)
  | Frame
  | { type: 'tone'; freq: number; ms: number }
  | { type: 'saved'; at: number; ok: boolean; error?: string }
  | { type: 'reply'; id: number; ok: boolean; error?: string; data?: unknown }
  | { type: 'fatal'; message: string };

export interface SnapshotData {
  mem: Uint16Array;
  stamps: Uint32Array;
  regs: RegSnapshot;
  instret: number;
  kernel: KernelView;
  powered: boolean;
  palette: number[];
}

export interface DirListing {
  name: string;
  type: number;
  size: number;
  stamp: number;
}
