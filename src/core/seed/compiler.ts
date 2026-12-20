/**
 * SEED compiler driver: source → tokens → AST → checked AST → ZASM →
 * (assembler) → Z16 machine code. Every intermediate result is returned so
 * the IDE can show each stage.
 */
import { assemble, type AsmResult, type AsmSource } from '../asm/assembler';
import type { Program } from './ast';
import { generate, InternalError, type GenOutput } from './codegen';
import { CompileError, lex, type Token } from './lexer';
import { parse } from './parser';
import { RUNTIME_ASM, TARGETS, type Target } from './runtime';
import { analyze, type Checked, type Diagnostic } from './sema';
import STD_SRC from '../../sys/lib/std.sd?raw';
import IO_BARE_SRC from '../../sys/lib/io_bare.sd?raw';
import CONSOLE_SRC from '../../sys/kernel/console.sd?raw';
import KFS_SRC from '../../sys/kernel/fs.sd?raw';
import IO_DAWN_SRC from '../../sys/lib/io_dawn.sd?raw';
import GFX_SRC from '../../sys/lib/gfx.sd?raw';

export type { Target };

/** Library modules available to `import`, per target. */
export const LIBRARIES: Record<string, Record<string, string>> = {
  bare: { std: STD_SRC, io: IO_BARE_SRC },
  kernel: { std: STD_SRC, io: CONSOLE_SRC, fs: KFS_SRC },
  none: {},
  dawn: { std: STD_SRC, io: IO_DAWN_SRC, gfx: GFX_SRC },
};

export function registerLibrary(target: string, name: string, source: string): void {
  (LIBRARIES[target] ??= {})[name] = source;
}

export interface CompileOptions {
  /** File name used in messages and source maps. */
  file?: string;
  target?: Target;
  /** Extra importable modules (name → source). */
  modules?: Record<string, string>;
  /** Constant folding (default true; the trace build turns it off). */
  fold?: boolean;
  /** Peephole optimisation (default true). */
  optimize?: boolean;
  /** Dead-code elimination: drop unused functions and data (default true). */
  prune?: boolean;
  /** Import `std` automatically (default true for targets other than 'none'). */
  prelude?: boolean;
}

export type Stage = 'lex' | 'parse' | 'sema' | 'codegen' | 'asm' | 'done';

export interface CompileResult {
  ok: boolean;
  stage: Stage;
  file: string;
  errors: Diagnostic[];
  warnings: Diagnostic[];
  tokens: Token[];
  ast: Program | null;
  programs: Program[];
  checked: Checked | null;
  gen: GenOutput | null;
  /** The compiled program as ZASM (without start-up code and runtime). */
  asm: string;
  /** All assembler inputs: crt0, program, runtime. */
  sources: AsmSource[];
  timings: Record<string, number>;
}

export interface BuildResult extends CompileResult {
  asmResult: AsmResult | null;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function compile(source: string, opts: CompileOptions = {}): CompileResult {
  const file = opts.file ?? 'main.sd';
  const target: Target = opts.target ?? 'bare';
  const modules = { ...(LIBRARIES[target] ?? {}), ...(opts.modules ?? {}) };
  const res: CompileResult = {
    ok: false, stage: 'lex', file, errors: [], warnings: [], tokens: [], ast: null, programs: [], checked: null, gen: null,
    asm: '', sources: [], timings: {},
  };
  const fail = (e: unknown): CompileResult => {
    if (e instanceof CompileError) res.errors.push({ file: e.file || file, line: e.line, col: e.col, message: e.message });
    else if (e instanceof InternalError) res.errors.push({ file, line: 1, col: 1, message: `컴파일러 내부 오류: ${e.message}` });
    else throw e;
    return res;
  };

  let t0 = now();
  try {
    res.tokens = lex(source, file);
  } catch (e) {
    return fail(e);
  }
  res.timings.lex = now() - t0;

  // Parse the main file and everything it imports (each module once).
  res.stage = 'parse';
  t0 = now();
  const loaded = new Map<string, Program>();
  const order: Program[] = [];
  const load = (name: string, src: string, fname: string, at: { line: number; col: number; file: string } | null): void => {
    if (loaded.has(name)) return;
    let prog: Program;
    const toks = name === '<main>' ? res.tokens : lex(src, fname);
    prog = parse(toks, fname);
    loaded.set(name, prog);
    for (const d of prog.decls) {
      if (d.k !== 'import') continue;
      const m = modules[d.path];
      if (m === undefined) {
        const avail = Object.keys(modules);
        throw new CompileError(`모듈 '${d.path}'을(를) 찾을 수 없습니다${avail.length ? ` (사용 가능: ${avail.join(', ')})` : ''}`, d.line, d.col, d.file);
      }
      load(d.path, m, `${d.path}.sd`, d);
    }
    order.push(prog);
    void at;
  };
  try {
    load('<main>', source, file, null);
    const usePrelude = opts.prelude ?? target !== 'none';
    if (usePrelude && modules.std !== undefined) load('std', modules.std, 'std.sd', null);
  } catch (e) {
    return fail(e);
  }
  res.ast = loaded.get('<main>')!;
  // Main program first so its declarations come first in the output.
  res.programs = [res.ast, ...order.filter((p) => p !== res.ast)];
  res.timings.parse = now() - t0;

  res.stage = 'sema';
  t0 = now();
  let checked: Checked;
  try {
    checked = analyze(res.programs);
  } catch (e) {
    return fail(e);
  }
  res.checked = checked;
  res.errors.push(...checked.errors);
  res.warnings.push(...checked.warnings.filter((w) => w.file === file));
  res.timings.sema = now() - t0;
  if (res.errors.length) return res;

  res.stage = 'codegen';
  t0 = now();
  try {
    res.gen = generate(checked, { fold: opts.fold, optimize: opts.optimize, prune: opts.prune });
  } catch (e) {
    return fail(e);
  }
  res.asm = `; ═══ SEED 컴파일러 출력: ${file} ═══\n${res.gen.text}\n`;
  res.timings.codegen = now() - t0;
  const info = TARGETS[target];
  res.sources = [
    { name: 'crt0.asm', text: info.crt0 },
    { name: file.replace(/\.sd$/, '') + '.asm', text: res.asm },
    { name: 'runtime.asm', text: RUNTIME_ASM + info.extra + '\n.noloc\n__end:\n' },
  ];
  res.stage = 'done';
  res.ok = true;
  return res;
}

/** Compile and assemble. */
export function build(source: string, opts: CompileOptions = {}): BuildResult {
  const c = compile(source, opts) as BuildResult;
  c.asmResult = null;
  if (!c.ok) return c;
  c.stage = 'asm';
  const t0 = now();
  const a = assemble(c.sources);
  c.timings.asm = now() - t0;
  c.asmResult = a;
  if (!a.ok) {
    c.ok = false;
    c.errors.push(...a.errors.map((e) => ({ file: e.file, line: e.line, col: 1, message: `어셈블러: ${e.message}` })));
    return c;
  }
  c.stage = 'done';
  return c;
}

export function formatDiagnostic(d: Diagnostic): string {
  return `${d.file}:${d.line}:${d.col}: ${d.message}`;
}
