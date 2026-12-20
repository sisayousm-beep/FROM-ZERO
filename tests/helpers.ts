import { assemble, type AsmResult } from '../src/core/asm/assembler';
import { Machine } from '../src/core/machine/machine';
import { FastCPU } from '../src/core/cpu/fast';
import { MicroCPU } from '../src/core/cpu/micro';
import { GateALU } from '../src/core/logic/alu';

let sharedAlu: GateALU | null = null;
export function gateAlu(): GateALU {
  return (sharedAlu ??= new GateALU(16));
}

export interface Loaded {
  m: Machine;
  asm: AsmResult;
}

/** Assemble and load a bare-metal program (kernel mode, KSP = 0x5F00). */
export function load(src: string, opts: { pc?: number; sp?: number; diskBlocks?: number } = {}): Loaded {
  const asm = assemble(src);
  if (!asm.ok) throw new Error('assembly failed: ' + asm.errors.map((e) => `${e.line}: ${e.message}`).join('; '));
  const m = new Machine(opts.diskBlocks ?? 16);
  m.reset();
  for (const [a, w] of asm.memory) {
    if (a < 0x400) m.rom[a] = w;
    m.mem[a] = w;
  }
  m.pc = opts.pc ?? asm.entry ?? asm.symbols.get('start') ?? asm.origin;
  m.r[7] = opts.sp ?? 0x5f00;
  return { m, asm };
}

export function runFast(m: Machine, maxCycles = 5_000_000): FastCPU {
  const cpu = new FastCPU(m);
  cpu.run(maxCycles);
  return cpu;
}

export function runMicro(m: Machine, maxCycles = 2_000_000): MicroCPU {
  const cpu = new MicroCPU(m, gateAlu());
  cpu.recording = false;
  const start = m.cycles;
  while ((m.state === 'running' || m.state === 'waiting') && m.cycles - start < maxCycles) {
    if (m.state === 'waiting' && m.dev.nextTick === Infinity && !(m.dev.pending & m.dev.mask)) break;
    cpu.step();
  }
  return cpu;
}

export function clone(m: Machine): Machine {
  const c = new Machine(m.dev.diskBlocks, m.dev.disk.slice());
  c.rom.set(m.rom);
  c.deserialize(m.serialize());
  c.dev.rngSeed = m.dev.rngSeed;
  return c;
}

/** Architectural differences between two machines ('' = identical). */
export function diffMachines(a: Machine, b: Machine): string[] {
  const out: string[] = [];
  const cmp = (name: string, x: unknown, y: unknown) => {
    if (x !== y) out.push(`${name}: ${String(x)} ≠ ${String(y)}`);
  };
  for (let i = 0; i < 9; i++) cmp(`r[${i}]`, a.r[i], b.r[i]);
  cmp('pc', a.pc, b.pc);
  cmp('flags', a.flags, b.flags);
  cmp('cause', a.cause, b.cause);
  cmp('faddr', a.faddr, b.faddr);
  cmp('cycles', a.cycles, b.cycles);
  cmp('instret', a.instret, b.instret);
  cmp('state', a.state, b.state);
  cmp('haltReason', a.haltReason, b.haltReason);
  cmp('serial', a.dev.serialOut.join(','), b.dev.serialOut.join(','));
  cmp('pending', a.dev.pending, b.dev.pending);
  cmp('ticks', a.dev.ticks, b.dev.ticks);
  for (let i = 0; i < 65536; i++) {
    if (a.mem[i] !== b.mem[i]) {
      out.push(`mem[0x${i.toString(16)}]: ${a.mem[i]} ≠ ${b.mem[i]}`);
      if (out.length > 20) break;
    }
  }
  return out;
}
