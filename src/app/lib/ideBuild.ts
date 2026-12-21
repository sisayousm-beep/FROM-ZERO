/**
 * Compiling a file the way the IDE needs it: every stage is kept so it can
 * be shown, and the result says how to run it (directly on the machine, or
 * by booting the whole system).
 */
import { assemble, type AsmResult } from '../../core/asm/assembler';
import { build, compile, type BuildResult, type CompileResult } from '../../core/seed/compiler';
import { buildSystem, programImage, type SystemImage } from '../../sys/build';
import { DawnFS } from '../../sys/fs';
import type { IdeFile } from './ideFiles';

export interface Diag {
  file: string;
  line: number;
  col: number;
  message: string;
}

export interface IdeBuild {
  /** Which IDE file this was built from. */
  fileId: string;
  ok: boolean;
  errors: Diag[];
  warnings: Diag[];
  /** SEED stages (null for assembly files). */
  seed: CompileResult | BuildResult | null;
  asm: AsmResult | null;
  /** File name used in source maps for the edited file. */
  srcFile: string;
  /** Assembly sources fed to the assembler (crt0, program, runtime — or the file itself). */
  asmFiles: { name: string; text: string }[];
  ms: number;
  options: BuildOptions;
}

export interface BuildOptions {
  fold: boolean;
  optimize: boolean;
  prune: boolean;
}

export const DEFAULT_OPTIONS: BuildOptions = { fold: true, optimize: true, prune: true };

const base = (n: string) => n.slice(n.lastIndexOf('/') + 1);

export function ideCompile(f: IdeFile, text: string, options: BuildOptions = DEFAULT_OPTIONS): IdeBuild {
  const t0 = performance.now();
  const srcFile = base(f.name);
  if (f.lang === 'zasm') {
    const a = assemble([{ name: srcFile, text }]);
    return {
      fileId: f.id,
      ok: a.ok,
      errors: a.errors.map((e) => ({ file: e.file, line: e.line, col: 1, message: e.message })),
      warnings: [],
      seed: null,
      asm: a,
      srcFile,
      asmFiles: [{ name: srcFile, text }],
      ms: performance.now() - t0,
      options,
    };
  }
  if (f.target === 'lib') {
    // A library module has no main: show the front-end stages only.
    const c = compile(text, { target: 'none', file: srcFile, prelude: false });
    return { fileId: f.id, ok: false, errors: c.errors, warnings: c.warnings, seed: c, asm: null, srcFile, asmFiles: [], ms: performance.now() - t0, options };
  }
  const target = f.target === 'dawn' ? 'dawn' : f.target === 'kernel' ? 'kernel' : 'bare';
  const b = build(text, { target, file: srcFile, fold: options.fold, optimize: options.optimize, prune: options.prune });
  return {
    fileId: f.id,
    ok: b.ok,
    errors: b.errors,
    warnings: b.warnings,
    seed: b,
    asm: b.asmResult,
    srcFile,
    asmFiles: b.sources,
    ms: performance.now() - t0,
    options,
  };
}

let system: SystemImage | null = null;
/** The complete system (boot ROM + disk), built once on demand. */
export function getSystem(): SystemImage {
  return (system ??= buildSystem());
}

/** ROM and disk for booting the whole system with an edited boot ROM or kernel. */
export function systemFor(f: IdeFile, b: IdeBuild): { rom: Uint16Array; disk: Uint16Array } {
  const sys = getSystem();
  const disk = sys.disk.slice();
  let rom = sys.rom;
  if (f.target === 'rom' && b.asm) {
    rom = new Uint16Array(0x400);
    for (const [a, w] of b.asm.memory) if (a < 0x400) rom[a] = w;
  }
  if (f.target === 'kernel' && b.asm) {
    const img = programImage(b.asm, 0x0410);
    new DawnFS(disk).installKernel(img, 0x0410, b.asm.entry ?? 0x0410);
  }
  return { rom, disk };
}
