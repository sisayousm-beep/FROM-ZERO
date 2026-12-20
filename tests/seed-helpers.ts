import { build, formatDiagnostic, type BuildResult, type CompileOptions } from '../src/core/seed/compiler';
import type { Diagnostic } from '../src/core/seed/sema';
import { Machine } from '../src/core/machine/machine';
import { FastCPU } from '../src/core/cpu/fast';
import { MicroCPU } from '../src/core/cpu/micro';
import { gateAlu } from './helpers';

export interface SeedRun {
  m: Machine;
  out: string;
  build: BuildResult;
}

export interface RunOpts extends CompileOptions {
  input?: string;
  maxCycles?: number;
  precise?: boolean;
}

export function buildOrThrow(src: string, opts: CompileOptions = {}): BuildResult {
  const b = build(src, { target: 'bare', ...opts });
  if (!b.ok) throw new Error('compile failed:\n' + b.errors.map(formatDiagnostic).join('\n'));
  return b;
}

export function loadBuild(b: BuildResult, input = ''): Machine {
  const m = new Machine(16);
  m.reset();
  for (const [a, w] of b.asmResult!.memory) m.mem[a] = w;
  m.pc = b.asmResult!.entry!;
  for (const ch of input) m.dev.typeKey(ch === '\n' ? 10 : ch.charCodeAt(0));
  return m;
}

export function runSeed(src: string, opts: RunOpts = {}): SeedRun {
  const b = buildOrThrow(src, opts);
  const m = loadBuild(b, opts.input ?? '');
  const max = opts.maxCycles ?? 20_000_000;
  if (opts.precise) {
    const cpu = new MicroCPU(m, gateAlu());
    cpu.recording = false;
    while ((m.state === 'running' || m.state === 'waiting') && m.cycles < max) cpu.step();
  } else {
    new FastCPU(m).run(max);
  }
  return { m, out: String.fromCharCode(...m.dev.serialOut), build: b };
}

export function compileErrors(src: string, opts: CompileOptions = {}): Diagnostic[] {
  const b = build(src, { target: 'bare', ...opts });
  return b.errors;
}

export { formatDiagnostic };
