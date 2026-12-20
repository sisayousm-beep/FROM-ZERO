/**
 * Builds the complete DAWN system from source, the way a real system is
 * built: the boot ROM is assembled with ZASM, the kernel and every program
 * are compiled with the SEED compiler, and the results are written onto a
 * freshly formatted DawnFS disk. Nothing here is precompiled: the browser
 * runs this at start-up and the tests run it too.
 */
import { assemble, type AsmResult } from '../core/asm/assembler';
import { build, formatDiagnostic, type BuildResult } from '../core/seed/compiler';
import { DawnFS } from './fs';
import BOOTROM_SRC from './boot/bootrom.asm?raw';
import KERNEL_SRC from './kernel/kernel.sd?raw';
import CONSOLE_SRC from './kernel/console.sd?raw';
import KFS_SRC from './kernel/fs.sd?raw';
import STD_SRC from './lib/std.sd?raw';
import IO_BARE_SRC from './lib/io_bare.sd?raw';
import IO_DAWN_SRC from './lib/io_dawn.sd?raw';
import GFX_SRC from './lib/gfx.sd?raw';

/** Program sources in src/sys/bin, discovered at build time. */
const BIN_SOURCES = import.meta.glob('./bin/*.sd', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
/** Text files placed in /home. */
const HOME_FILES = import.meta.glob('./home/*.txt', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

export const USER_ORIGIN = 0x6000;
export const KERNEL_ORIGIN = 0x0410;

export interface ProgramSource {
  /** Name in /bin. */
  name: string;
  /** Source file name (shown in /src and in error messages). */
  file: string;
  source: string;
  /** One-line description (Korean, for the UI). */
  title: string;
  kind: 'system' | 'app' | 'game';
}

const PROGRAM_INFO: Record<string, Pick<ProgramSource, 'title' | 'kind'>> = {
  sh: { title: '셸: 명령을 읽고 실행합니다', kind: 'system' },
  hello: { title: '첫 프로그램: 인사와 인자 출력', kind: 'app' },
  calc: { title: '계산기: 식을 읽어 계산 (재귀 하향 파서)', kind: 'app' },
  fib: { title: '피보나치 수 (큰 수 덧셈)', kind: 'app' },
  fact: { title: '계승 n! (큰 수 곱셈)', kind: 'app' },
  primes: { title: '소수 (에라토스테네스의 체)', kind: 'app' },
  edit: { title: '글 편집기: 입력, 수정, 저장, 불러오기', kind: 'app' },
  serpent: { title: '서펀트: 실시간 뱀 장르 게임', kind: 'game' },
  bricks: { title: '브릭스: 벽돌 깨기 장르 게임 (그림 화면)', kind: 'game' },
};

const ORDER = Object.keys(PROGRAM_INFO);

export const PROGRAMS: ProgramSource[] = Object.entries(BIN_SOURCES)
  .map(([path, source]) => {
    const file = path.slice(path.lastIndexOf('/') + 1);
    const name = file.replace(/\.sd$/, '');
    const info = PROGRAM_INFO[name] ?? { title: name, kind: 'app' as const };
    return { name, file, source, ...info };
  })
  .sort((a, b) => (ORDER.indexOf(a.name) + 1 || 99) - (ORDER.indexOf(b.name) + 1 || 99));

/** Every source file of the system, as shown in /src and in the source viewer. */
export const SYSTEM_SOURCES: { path: string; text: string; lang: 'seed' | 'zasm' }[] = [
  { path: 'boot/bootrom.asm', text: BOOTROM_SRC, lang: 'zasm' },
  { path: 'kernel/kernel.sd', text: KERNEL_SRC, lang: 'seed' },
  { path: 'kernel/console.sd', text: CONSOLE_SRC, lang: 'seed' },
  { path: 'kernel/fs.sd', text: KFS_SRC, lang: 'seed' },
  { path: 'lib/std.sd', text: STD_SRC, lang: 'seed' },
  { path: 'lib/io_bare.sd', text: IO_BARE_SRC, lang: 'seed' },
  { path: 'lib/io_dawn.sd', text: IO_DAWN_SRC, lang: 'seed' },
  { path: 'lib/gfx.sd', text: GFX_SRC, lang: 'seed' },
  ...PROGRAMS.map((p) => ({ path: `bin/${p.file}`, text: p.source, lang: 'seed' as const })),
];

export class BuildError extends Error {}

/** Words [origin, __end) of an assembled program (gaps filled with 0). */
export function programImage(a: AsmResult, origin: number): Uint16Array {
  const end = a.symbols.get('__end');
  if (end === undefined) throw new BuildError('__end not defined');
  const img = new Uint16Array(end - origin);
  for (const [addr, w] of a.memory) {
    if (addr < origin || addr >= end) throw new BuildError(`word outside the image at ${addr.toString(16)}`);
    img[addr - origin] = w;
  }
  return img;
}

export function assembleBootROM(): AsmResult {
  const a = assemble([{ name: 'bootrom.asm', text: BOOTROM_SRC }]);
  if (!a.ok) throw new BuildError('boot ROM: ' + a.errors.map((e) => `${e.file}:${e.line}: ${e.message}`).join('\n'));
  return a;
}

export function compileKernel(): BuildResult {
  const b = build(KERNEL_SRC, { target: 'kernel', file: 'kernel.sd' });
  if (!b.ok) throw new BuildError('kernel:\n' + b.errors.map(formatDiagnostic).join('\n'));
  return b;
}

export function compileProgram(source: string, file: string): BuildResult {
  return build(source, { target: 'dawn', file });
}

export interface SystemImage {
  rom: Uint16Array;
  disk: Uint16Array;
  fs: DawnFS;
  romAsm: AsmResult;
  kernel: BuildResult;
  kernelImage: Uint16Array;
  programs: Map<string, { spec: ProgramSource; build: BuildResult; image: Uint16Array }>;
  buildMs: number;
}

/** Text files are stored one character per word (like SEED strings), ASCII only. */
export function toAscii(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/[^\n\t\x20-\x7e]/g, '?');
}

export function buildSystem(blocks = 2048, onProgress?: (msg: string) => void): SystemImage {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const say = onProgress ?? (() => {});
  say('ASSEMBLING BOOT ROM  bootrom.asm');
  const romAsm = assembleBootROM();
  const rom = new Uint16Array(0x400);
  for (const [a, w] of romAsm.memory) rom[a] = w;

  say(`  -> ${romAsm.size} WORDS`);
  say('COMPILING KERNEL     kernel.sd + console.sd + fs.sd');
  const kernel = compileKernel();
  say(`  -> ${kernel.asmResult!.size} WORDS`);
  const kernelImage = programImage(kernel.asmResult!, KERNEL_ORIGIN);
  const fs = DawnFS.format(blocks, 'FROMZERO');
  fs.installKernel(kernelImage, KERNEL_ORIGIN, kernel.asmResult!.entry ?? KERNEL_ORIGIN);

  fs.mkdir('/bin');
  fs.mkdir('/home');
  fs.mkdir('/src');
  const programs: SystemImage['programs'] = new Map();
  for (const spec of PROGRAMS) {
    say(`COMPILING /bin/${spec.name.padEnd(8)} ${spec.file}`);
    const b = compileProgram(spec.source, spec.file);
    if (!b.ok) throw new BuildError(`${spec.file}:\n` + b.errors.map(formatDiagnostic).join('\n'));
    const image = programImage(b.asmResult!, USER_ORIGIN);
    fs.writeFile(`/bin/${spec.name}`, image);
    programs.set(spec.name, { spec, build: b, image });
  }
  for (const [path, text] of Object.entries(HOME_FILES)) fs.writeFile(`/home/${path.slice(path.lastIndexOf('/') + 1)}`, toAscii(text));
  // Program sources (the files are long, so they live in /src for `cat`).
  for (const spec of PROGRAMS) fs.writeFile(`/src/${spec.file}`, toAscii(spec.source));
  fs.mkdir('/src/kernel');
  fs.writeFile('/src/kernel/kernel.sd', toAscii(KERNEL_SRC));
  fs.writeFile('/src/kernel/console.sd', toAscii(CONSOLE_SRC));
  fs.writeFile('/src/kernel/fs.sd', toAscii(KFS_SRC));
  fs.mkdir('/src/lib');
  fs.writeFile('/src/lib/std.sd', toAscii(STD_SRC));
  fs.writeFile('/src/lib/io_dawn.sd', toAscii(IO_DAWN_SRC));
  fs.writeFile('/src/lib/io_bare.sd', toAscii(IO_BARE_SRC));
  fs.writeFile('/src/lib/gfx.sd', toAscii(GFX_SRC));
  fs.writeFile('/src/bootrom.asm', toAscii(BOOTROM_SRC));
  say('CHECKING FILE SYSTEM');
  const problems = fs.check();
  if (problems.length) throw new BuildError('file system check failed: ' + problems.join('; '));
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return { rom, disk: fs.disk, fs, romAsm, kernel, kernelImage, programs, buildMs: t1 - t0 };
}
