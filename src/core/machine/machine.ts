/**
 * The architectural state of the FROM ZERO computer, shared by both CPU
 * executors (precise/microcoded and fast/instruction-level). Switching
 * execution mode never copies or converts state: both executors operate on
 * this very object.
 *
 * Memory is a 65 536-word array (an abstraction of RAM: see LIMITATIONS.md);
 * the first 1 024 words are ROM.
 */
import { F, MEM } from '../isa/isa';
import { Devices } from './devices';

export type CpuState = 'running' | 'waiting' | 'halted' | 'poweroff' | 'fault';

/** Global fault-injection switches (all neutral by default). */
export const MEMFAULT = { writeXor: 0, readXor: 0 };

export interface RegSnapshot {
  r: number[]; // R0..R7 as the program sees them (R7 = active SP)
  usp: number;
  ksp: number;
  pc: number;
  flags: number;
  ipc: number;
  cause: number;
  faddr: number;
  cycles: number;
  instret: number;
  state: CpuState;
  haltReason: string;
}

export class Machine {
  readonly mem = new Uint16Array(MEM.SIZE);
  readonly rom = new Uint16Array(MEM.ROM_END);
  /** R0..R6, [7] = active stack pointer, [8] = the banked (inactive) one. */
  readonly r = new Uint16Array(9);
  pc = 0;
  flags = 0;
  ipc = 0;
  cause = 0;
  faddr = 0;
  cycles = 0;
  instret = 0;
  state: CpuState = 'running';
  haltReason = '';
  readonly dev: Devices;
  /** instret (+1) of the last write to each address; 0 = never written. */
  readonly writeStamp = new Uint32Array(MEM.SIZE);
  vramDirty = true;
  /** Count of memory reads/writes (statistics). */
  memReads = 0;
  memWrites = 0;
  /** Cycles spent idle inside WAIT (statistics: VM utilisation). */
  idleCycles = 0;
  /** Called after a reset requested through the POWER port. */
  onReset: (() => void) | null = null;

  constructor(diskBlocks = 2048, disk?: Uint16Array) {
    this.dev = new Devices(diskBlocks, disk);
  }

  loadROM(words: ArrayLike<number>): void {
    this.rom.fill(0);
    for (let i = 0; i < Math.min(words.length, this.rom.length); i++) this.rom[i] = words[i] & 0xffff;
    this.mem.set(this.rom, 0);
  }

  /** Power-on / hard reset: clears RAM and CPU, keeps ROM and disk contents. */
  reset(): void {
    this.mem.fill(0);
    this.mem.set(this.rom, 0);
    this.r.fill(0);
    this.pc = MEM.ROM_START;
    this.flags = 0;
    this.ipc = 0;
    this.cause = 0;
    this.faddr = 0;
    this.cycles = 0;
    this.instret = 0;
    this.state = 'running';
    this.haltReason = '';
    this.writeStamp.fill(0);
    this.vramDirty = true;
    this.memReads = 0;
    this.memWrites = 0;
    this.idleCycles = 0;
    this.dev.reset();
  }

  get user(): boolean {
    return (this.flags & F.U) !== 0;
  }

  /** Write FLAGS; switching between user and kernel mode swaps the stack pointers. */
  setFlags(f: number): void {
    f &= 0x3f;
    if ((f ^ this.flags) & F.U) {
      const t = this.r[7];
      this.r[7] = this.r[8];
      this.r[8] = t;
    }
    this.flags = f;
  }

  get usp(): number {
    return this.user ? this.r[7] : this.r[8];
  }
  set usp(v: number) {
    if (this.user) this.r[7] = v;
    else this.r[8] = v;
  }
  get ksp(): number {
    return this.user ? this.r[8] : this.r[7];
  }
  set ksp(v: number) {
    if (this.user) this.r[8] = v;
    else this.r[7] = v;
  }

  /** Fault vector for a data read at addr (0 = allowed). */
  readFault(addr: number): number {
    return this.flags & F.U && addr < MEM.USER_START ? 3 : 0;
  }

  /** Fault vector for a write at addr (0 = allowed). */
  writeFault(addr: number): number {
    if (this.flags & F.U && addr < MEM.USER_START) return 3;
    if (addr < MEM.ROM_END) return 4;
    return 0;
  }

  /** Raw memory write used by both executors after the fault check. */
  store(addr: number, value: number): void {
    const v = (value ^ MEMFAULT.writeXor) & 0xffff;
    this.mem[addr] = v;
    this.writeStamp[addr] = (this.instret + 1) >>> 0;
    this.memWrites++;
    if (addr >= MEM.FB_START) this.vramDirty = true;
  }

  load(addr: number): number {
    this.memReads++;
    return (this.mem[addr] ^ MEMFAULT.readXor) & 0xffff;
  }

  regs(): RegSnapshot {
    const r: number[] = [];
    for (let i = 0; i < 8; i++) r.push(this.r[i]);
    return {
      r,
      usp: this.usp,
      ksp: this.ksp,
      pc: this.pc,
      flags: this.flags,
      ipc: this.ipc,
      cause: this.cause,
      faddr: this.faddr,
      cycles: this.cycles,
      instret: this.instret,
      state: this.state,
      haltReason: this.haltReason,
    };
  }

  /** Handle a pending POWER-port request (called at instruction boundaries). */
  servicePower(): boolean {
    const req = this.dev.powerRequest;
    if (!req) return false;
    this.dev.powerRequest = 0;
    if (req === 1) {
      this.state = 'poweroff';
      this.haltReason = 'power off';
    } else {
      this.reset();
      this.onReset?.();
    }
    return true;
  }

  /** Copy every piece of state into a plain object (for snapshots and tests). */
  serialize() {
    return {
      mem: this.mem.slice(),
      r: this.r.slice(),
      pc: this.pc,
      flags: this.flags,
      ipc: this.ipc,
      cause: this.cause,
      faddr: this.faddr,
      cycles: this.cycles,
      instret: this.instret,
      state: this.state,
      haltReason: this.haltReason,
      dev: this.dev.snapshot(),
    };
  }

  deserialize(s: ReturnType<Machine['serialize']>): void {
    this.mem.set(s.mem);
    this.r.set(s.r);
    this.pc = s.pc;
    this.flags = s.flags;
    this.ipc = s.ipc;
    this.cause = s.cause;
    this.faddr = s.faddr;
    this.cycles = s.cycles;
    this.instret = s.instret;
    this.state = s.state;
    this.haltReason = s.haltReason;
    this.dev.restore(s.dev);
    this.vramDirty = true;
  }
}
