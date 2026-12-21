/**
 * 소스 화면의 자료.
 *
 * 가상 컴퓨터의 메모리에 놓이는 기계어는 모두 여기 모은 파일에서 나옵니다:
 * 부트 ROM(ZASM), 커널과 라이브러리와 프로그램(SEED), 그리고 컴파일러가
 * 이미지마다 덧붙이는 런타임(시작 코드, 나눗셈 루틴; ZASM).
 *
 * 각 파일의 개요(함수, 상수, 전역 변수, 레이블)는 소스 글자에서 읽고, 실제
 * 주소와 크기는 시스템 빌드가 만든 기호 표(가상 컴퓨터 워커가 보내 줌)와
 * 맞대어 구합니다. 한 컴파일 단위 안에서 함수 이름은 하나뿐이므로 이름으로
 * 이을 수 있습니다. 크기는 '다음 기호의 주소 - 이 기호의 주소'입니다.
 */
import { PROGRAMS, SYSTEM_SOURCES, KERNEL_ORIGIN, USER_ORIGIN } from '../../sys/build';
import { RUNTIME_ASM, TARGETS } from '../../core/seed/runtime';
import { MEM } from '../../core/isa/isa';

export type SrcGroup = 'boot' | 'kernel' | 'shell' | 'app' | 'game' | 'lib' | 'runtime';

export const SRC_GROUPS: { id: SrcGroup; label: string; en: string; layer: string }[] = [
  { id: 'boot', label: '부트 ROM', en: 'boot ROM', layer: 'L7' },
  { id: 'kernel', label: '커널', en: 'kernel', layer: 'L7' },
  { id: 'shell', label: '셸', en: 'shell', layer: 'L7' },
  { id: 'app', label: '응용 프로그램', en: 'apps', layer: 'L8' },
  { id: 'game', label: '게임', en: 'games', layer: 'L8' },
  { id: 'lib', label: '라이브러리', en: 'libraries', layer: 'L6' },
  { id: 'runtime', label: '런타임', en: 'compiler runtime', layer: 'L6' },
];

/** 'rom', 'kernel' 또는 프로그램 이름(/bin의 이름). */
export type ImageId = string;

export interface SourceFile {
  /** 화면과 주소창(#/sources?file=)에서 쓰는 경로. */
  path: string;
  /** 저장소 안의 실제 위치. */
  repo: string;
  text: string;
  lang: 'seed' | 'zasm';
  group: SrcGroup;
  lines: number;
  /** 이 파일이 하는 일 (한국어). */
  role: string;
  /** 가상 컴퓨터 디스크에 담긴 소스 글자의 경로. */
  diskPath: string | null;
  /** 실행 파일 경로 (프로그램만). */
  binPath: string | null;
  /** IDE 파일 id (#/ide?file=). */
  ideId: string | null;
  /** 프로그램 이름 (bin/ 파일만). */
  program: string | null;
  /** 이 파일의 코드가 들어갈 수 있는 이미지들. 실제로 들어갔는지는 기호 표로 확인한다. */
  images: ImageId[];
}

const PROGRAM_NAMES = PROGRAMS.map((p) => p.name);

const ROLES: Record<string, string> = {
  'boot/bootrom.asm':
    '전원을 켜면 CPU가 주소 0x0000에서 가장 먼저 실행하는 코드입니다. 손으로 쓴 어셈블리(ZASM)로, 화면을 켜고, CPU 번호를 읽고, ALU를 스스로 시험하고, RAM 전체를 써 보고 읽어 확인한 뒤, 디스크의 부트 블록을 검사하고 커널을 0x0410으로 읽어 체크섬을 맞춰 보고 커널로 뛰어듭니다.',
  'kernel/kernel.sd':
    'DAWN 커널의 본체입니다. 인터럽트 벡터 표를 채우고, 시스템 호출(SYS)을 번호로 나눠 처리하고, 디스크에서 실행 파일을 읽어 0x6000에 올려 사용자 모드로 실행합니다. 사용자 프로그램이 0x6000 아래를 건드리거나 특권 명령을 쓰면 CPU가 잘못(fault)을 일으키고, 커널은 그 프로그램만 끝냅니다.',
  'kernel/console.sd':
    '커널의 입출력 모듈입니다. 80×25 글자 화면(커서, 색, 스크롤), 키보드 인터럽트와 입력 버퍼, 1/60초 타이머 틱을 다룹니다. 표준 라이브러리가 기대하는 putc, getc, sbrk 같은 함수를 커널 방식으로 제공합니다.',
  'kernel/fs.sd':
    '디스크 드라이버와 파일 시스템 DawnFS입니다. 256워드 블록을 포트로 읽고 쓰며, FAT(블록 연결표)와 디렉터리를 관리해 파일을 만들고, 열고, 읽고, 쓰고, 지웁니다.',
  'lib/std.sd':
    'SEED 표준 라이브러리입니다. 문자열, 메모리 복사, 수 출력과 변환, 한 줄 입력, malloc/free가 들어 있습니다. 커널과 모든 프로그램에 함께 컴파일되며, 그 프로그램이 쓰지 않는 함수는 빠집니다.',
  'lib/io_dawn.sd':
    'DAWN 사용자 프로그램의 입출력 모듈입니다. 사용자 모드에서는 IN/OUT 명령이 막혀 있으므로 화면, 키보드, 파일을 모두 시스템 호출(SYS)로 커널에 부탁합니다. 화면 메모리는 0x6000 위에 있어 직접 쓸 수도 있습니다.',
  'lib/io_bare.sd':
    '운영체제 없이 도는 프로그램의 입출력 모듈입니다. 장치 포트를 IN/OUT 명령으로, 글자 화면을 0xF000의 메모리로 직접 다룹니다. DAWN 프로그램용 io 모듈(io_dawn.sd)과 함수 이름이 같아서, 같은 프로그램을 두 환경에서 모두 컴파일할 수 있습니다.',
  'lib/gfx.sd':
    '그림 화면 라이브러리입니다. 160×100 점, 16색의 그림 메모리(0xE000)에 점, 가로·세로선, 사각형, 선을 그리고, 그 위에 겹치는 글자 화면에 글자를 씁니다. 두 게임이 씁니다.',
  'runtime/div.asm':
    'Z16에는 나눗셈 명령이 없습니다. SEED의 / 와 % 는 이 루틴(자리 이동 후 빼기를 16번)을 부르도록 컴파일됩니다. 컴파일러가 나눗셈을 쓰는 이미지 끝에 덧붙입니다.',
  'runtime/crt0_dawn.asm':
    'DAWN 사용자 프로그램의 시작 코드(crt0)입니다. 실행 파일 머리 4워드(서명 ZP, 이미지 크기, 진입점, BSS 크기)를 두고, main을 부른 뒤 그 반환값으로 SYS exit을 부릅니다. 0으로 나눈 경우의 처리기도 함께 붙습니다.',
  'runtime/crt0_kernel.asm':
    '커널의 시작 코드(crt0)입니다. 커널 스택을 0x6000 아래에 두고, 0으로 시작해야 하는 전역 변수 영역(BSS)을 0으로 채운 뒤 커널의 main을 부릅니다.',
};

const PROGRAM_ROLES: Record<string, string> = {
  sh: '셸입니다. 한 줄을 읽어 낱말로 나누고, 내장 명령(help, ls, cd, mkdir, cat, echo, rm, mem, sysinfo, reboot 등)은 직접 처리하고, 나머지는 /bin에서 같은 이름의 프로그램을 찾아 실행합니다. 셸도 0x6000에서 사용자 모드로 도는 평범한 프로그램입니다.',
  hello: '가장 작은 사용자 프로그램입니다. 색을 바꿔 인사를 쓰고, 명령줄 인자를 받았으면 그대로 다시 씁니다.',
  calc: '계산기입니다. 식을 재귀 하향 파서로 읽어 계산합니다 (괄호, 우선순위, 음수, 0으로 나눔 검사).',
  fib: '피보나치 수를 큰 수 덧셈(자릿수 배열)으로 계산해 16비트를 넘는 수도 정확히 씁니다.',
  fact: '계승 n!을 큰 수 곱셈으로 계산합니다.',
  primes: '에라토스테네스의 체로 소수를 찾습니다.',
  edit: '글 편집기입니다. 빈틈 버퍼(gap buffer)에 글을 담고, 화면 메모리에 직접 그리며, 파일을 저장하고 불러옵니다.',
  serpent: '실시간 뱀 장르 게임입니다. 타이머 틱(1/60초)마다 깨어나 키를 읽고, 정해진 틱마다 뱀을 움직이며, 글자 화면 메모리에 직접 그립니다.',
  bricks: '벽돌 깨기 장르 게임입니다. 160×100 그림 화면에 그리고, 공의 위치와 속도를 고정 소수점(×16)으로 계산합니다.',
};

function file(
  path: string,
  repo: string,
  text: string,
  lang: 'seed' | 'zasm',
  group: SrcGroup,
  extra: Partial<SourceFile> = {},
): SourceFile {
  return {
    path,
    repo,
    text,
    lang,
    group,
    lines: countLines(text),
    role: ROLES[path] ?? '',
    diskPath: null,
    binPath: null,
    ideId: null,
    program: null,
    images: [],
    ...extra,
  };
}

export function countLines(text: string): number {
  if (!text) return 0;
  return text.endsWith('\n') ? text.split('\n').length - 1 : text.split('\n').length;
}

function buildList(): SourceFile[] {
  const out: SourceFile[] = [];
  for (const s of SYSTEM_SOURCES) {
    const repo = 'src/sys/' + s.path;
    if (s.path === 'boot/bootrom.asm') {
      out.push(file(s.path, repo, s.text, s.lang, 'boot', { diskPath: '/src/bootrom.asm', ideId: 'sys:' + s.path, images: ['rom'] }));
    } else if (s.path.startsWith('kernel/')) {
      out.push(file(s.path, repo, s.text, s.lang, 'kernel', { diskPath: '/src/' + s.path, ideId: 'sys:' + s.path, images: ['kernel'] }));
    } else if (s.path.startsWith('lib/')) {
      const images =
        s.path === 'lib/std.sd' ? ['kernel', ...PROGRAM_NAMES] : s.path === 'lib/io_bare.sd' ? [] : [...PROGRAM_NAMES];
      out.push(file(s.path, repo, s.text, s.lang, 'lib', { diskPath: '/src/' + s.path, ideId: 'sys:' + s.path, images }));
    } else if (s.path.startsWith('bin/')) {
      const p = PROGRAMS.find((q) => 'bin/' + q.file === s.path)!;
      const group: SrcGroup = p.kind === 'system' ? 'shell' : p.kind === 'game' ? 'game' : 'app';
      out.push(
        file(s.path, repo, s.text, s.lang, group, {
          role: PROGRAM_ROLES[p.name] ?? p.title,
          diskPath: '/src/' + p.file,
          binPath: '/bin/' + p.name,
          ideId: 'bin:' + p.name,
          program: p.name,
          images: [p.name],
        }),
      );
    }
  }
  const rt = 'src/core/seed/runtime.ts';
  out.push(file('runtime/crt0_kernel.asm', rt + ' · TARGETS.kernel', TARGETS.kernel.crt0 + TARGETS.kernel.extra, 'zasm', 'runtime', { images: ['kernel'] }));
  out.push(file('runtime/crt0_dawn.asm', rt + ' · TARGETS.dawn', TARGETS.dawn.crt0 + TARGETS.dawn.extra, 'zasm', 'runtime', { images: [...PROGRAM_NAMES] }));
  out.push(file('runtime/div.asm', rt + ' · RUNTIME_ASM', RUNTIME_ASM, 'zasm', 'runtime', { images: ['kernel', ...PROGRAM_NAMES] }));
  const order = (f: SourceFile) => SRC_GROUPS.findIndex((g) => g.id === f.group);
  return out.map((f, i) => ({ f, i })).sort((a, b) => order(a.f) - order(b.f) || a.i - b.i).map(({ f }) => f);
}

export const SOURCE_FILES: SourceFile[] = buildList();

export function sourceByPath(path: string | undefined): SourceFile | undefined {
  return SOURCE_FILES.find((f) => f.path === path);
}

export function sourceTotals(files = SOURCE_FILES): { files: number; lines: number; seed: number; zasm: number } {
  let seed = 0;
  let zasm = 0;
  for (const f of files) {
    if (f.lang === 'seed') seed += f.lines;
    else zasm += f.lines;
  }
  return { files: files.length, lines: seed + zasm, seed, zasm };
}

// ── 개요 ──────────────────────────────────────────────────────────

export type OutlineKind = 'fn' | 'label' | 'let' | 'const' | 'equ' | 'struct' | 'import';

export interface OutlineItem {
  kind: OutlineKind;
  name: string;
  /** 1부터 세는 시작 줄과 끝 줄. */
  line: number;
  end: number;
  /** 서명, 형, 값 등 (주석 제외). */
  detail: string;
}

const stripComment = (s: string, mark: string) => {
  // 문자열 안의 표시는 건너뛴다
  let q: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '\\') i++;
      else if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (s.startsWith(mark, i)) return s.slice(0, i);
  }
  return s;
};

export function outline(text: string, lang: 'seed' | 'zasm'): OutlineItem[] {
  const lines = text.split('\n');
  const items: OutlineItem[] = [];
  const closeAt = (i: number) => {
    for (let j = i + 1; j < lines.length; j++) if (/^\}/.test(lines[j])) return j + 1;
    return i + 1;
  };
  if (lang === 'seed') {
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const s = stripComment(raw, '//').trimEnd();
      let m: RegExpExecArray | null;
      if ((m = /^(interrupt\s+)?fn\s+(\w+)\s*(.*)$/.exec(s))) {
        // interrupt fn: 인터럽트 처리기 (레지스터를 모두 보존하고 IRET으로 돌아감)
        const detail = (m[1] ? 'interrupt ' : '') + m[3].replace(/\{\s*$/, '').trim();
        items.push({ kind: 'fn', name: m[2], line: i + 1, end: /\{\s*$/.test(s) ? closeAt(i) : i + 1, detail });
      } else if ((m = /^const\s+(\w+)\s*(?::\s*[^=]+)?=\s*(.+?)\s*;$/.exec(s))) {
        items.push({ kind: 'const', name: m[1], line: i + 1, end: i + 1, detail: m[2] });
      } else if ((m = /^let\s+(\w+)\s*(?::\s*(.+?))?\s*(?:=\s*(.+?))?\s*;$/.exec(s))) {
        const detail = (m[2] ?? '') + (m[3] !== undefined ? (m[2] ? ' = ' : '= ') + m[3] : '');
        items.push({ kind: 'let', name: m[1], line: i + 1, end: i + 1, detail });
      } else if ((m = /^struct\s+(\w+)/.exec(s))) {
        items.push({ kind: 'struct', name: m[1], line: i + 1, end: /\{\s*$/.test(s) ? closeAt(i) : i + 1, detail: '' });
      } else if ((m = /^import\s+(\w+)\s*;/.exec(s))) {
        items.push({ kind: 'import', name: m[1], line: i + 1, end: i + 1, detail: '' });
      } else if ((m = /^\s*"([A-Za-z_]\w*):/.exec(raw))) {
        // asm { ... } 블록 안의 레이블 (예: "__sys_entry:")
        items.push({ kind: 'label', name: m[1], line: i + 1, end: i + 1, detail: 'asm' });
      }
    }
    return items;
  }
  for (let i = 0; i < lines.length; i++) {
    const s = stripComment(lines[i], ';').trimEnd();
    let m: RegExpExecArray | null;
    if ((m = /^([A-Za-z_]\w*):\s*(.*)$/.exec(s))) {
      items.push({ kind: 'label', name: m[1], line: i + 1, end: i + 1, detail: m[2].trim() });
    } else if ((m = /^([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(s))) {
      items.push({ kind: 'equ', name: m[1], line: i + 1, end: i + 1, detail: m[2].trim() });
    }
  }
  // 레이블은 다음 레이블 바로 앞 줄까지 이어진다 (빈 줄과 주석은 뺀다)
  const labels = items.filter((it) => it.kind === 'label');
  for (let k = 0; k < labels.length; k++) {
    const next = k + 1 < labels.length ? labels[k + 1].line - 1 : lines.length;
    let end = next;
    while (end > labels[k].line && /^\s*(;.*)?$/.test(lines[end - 1] ?? '')) end--;
    labels[k].end = end;
  }
  return items;
}

/** 주어진 줄을 품는 개요 항목 (가장 안쪽). */
export function itemAtLine(items: OutlineItem[], line: number): OutlineItem | null {
  let best: OutlineItem | null = null;
  for (const it of items) if (line >= it.line && line <= it.end && (!best || it.line >= best.line)) best = it;
  return best;
}

// ── 이미지와 기호 ─────────────────────────────────────────────────

export interface ImageInfo {
  id: ImageId;
  /** 화면에 쓰는 짧은 이름. */
  short: string;
  origin: number;
  /** 이미지의 끝(다음 칸). 기호 크기를 잴 때 마지막 기호의 끝으로 쓴다. */
  end: number;
  words: number;
  bySym: Map<string, number>;
  /** 주소 순서로 늘어놓은 공개 기호. */
  sorted: [string, number][];
}

const META = new Set(['__end', '__bss_end', '__bss_size']);

export function isPublicSymbol(name: string): boolean {
  return !META.has(name) && !name.startsWith('.') && !name.startsWith('@') && !name.includes('@');
}

export function makeImage(id: ImageId, short: string, origin: number, words: number, syms: [string, number][], bssEnd?: number): ImageInfo {
  const pub = syms.filter(([n]) => isPublicSymbol(n));
  const sorted = [...pub].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
  const meta = new Map(syms);
  const end = bssEnd ?? meta.get('__bss_end') ?? origin + words;
  return { id, short, origin, end, words, bySym: new Map(pub), sorted };
}

/** 기호의 크기 = 같은 이미지에서 주소가 더 큰 다음 기호까지의 거리. */
export function symbolSize(img: ImageInfo, name: string): number | null {
  const a = img.bySym.get(name);
  if (a === undefined) return null;
  // 이분 탐색으로 a보다 큰 첫 주소를 찾는다
  let lo = 0;
  let hi = img.sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (img.sorted[mid][1] <= a) lo = mid + 1;
    else hi = mid;
  }
  const next = lo < img.sorted.length ? img.sorted[lo][1] : img.end;
  return Math.max(0, next - a);
}

/** SEED 이름이 레지스터 이름과 같으면 컴파일러가 레이블 앞에 _를 붙인다 (sema.ts의 labelFor). */
export function labelIn(img: ImageInfo, name: string): string | null {
  if (img.bySym.has(name)) return name;
  if (img.bySym.has('_' + name)) return '_' + name;
  return null;
}

export interface Placement {
  image: ImageId;
  addr: number;
  words: number;
}

/** 개요 항목 하나가 이미지들 안에서 놓인 곳. 상수와 import는 주소가 없다. */
export function placements(item: OutlineItem, f: SourceFile, images: Map<ImageId, ImageInfo>): Placement[] {
  if (item.kind === 'const' || item.kind === 'equ' || item.kind === 'import' || item.kind === 'struct') return [];
  const out: Placement[] = [];
  for (const id of f.images) {
    const img = images.get(id);
    if (!img) continue;
    const label = labelIn(img, item.name);
    if (label === null) continue;
    out.push({ image: id, addr: img.bySym.get(label)!, words: symbolSize(img, label) ?? 0 });
  }
  return out;
}

export interface FileFootprint {
  image: ImageId;
  fns: number;
  fnWords: number;
  vars: number;
  varWords: number;
}

/** 이미지마다 이 파일에서 나온 함수(와 레이블), 전역 변수의 수와 크기. */
export function footprint(f: SourceFile, items: OutlineItem[], images: Map<ImageId, ImageInfo>): FileFootprint[] {
  const rows = new Map<ImageId, FileFootprint>();
  for (const id of f.images) if (images.has(id)) rows.set(id, { image: id, fns: 0, fnWords: 0, vars: 0, varWords: 0 });
  for (const it of items) {
    for (const p of placements(it, f, images)) {
      const r = rows.get(p.image)!;
      if (it.kind === 'let') {
        r.vars++;
        r.varWords += p.words;
      } else {
        r.fns++;
        r.fnWords += p.words;
      }
    }
  }
  return [...rows.values()];
}

/** 이미지가 실행될 때 놓이는 곳의 설명. */
export function imageWhere(id: ImageId): string {
  if (id === 'rom') return `ROM ${hex(MEM.ROM_START)}–${hex(MEM.ROM_END - 1)}: 쓰기가 막힌 메모리. 전원을 켜면 언제나 여기 있습니다.`;
  if (id === 'kernel') return `커널 영역 ${hex(KERNEL_ORIGIN)}–: 부트 ROM이 디스크에서 읽어 올리고, 전원이 켜져 있는 동안 계속 메모리에 있습니다 (커널 모드).`;
  return `사용자 영역 ${hex(USER_ORIGIN)}–: 셸이 이 프로그램을 실행할 때 커널이 디스크의 /bin/${id}를 여기로 읽어 들입니다 (사용자 모드). 끝나면 셸이 다시 이 자리에 올라옵니다.`;
}

const hex = (n: number) => '0x' + n.toString(16).toUpperCase().padStart(4, '0');


// ── 기호 → 소스 ───────────────────────────────────────────────────

const outlineCache = new Map<string, OutlineItem[]>();

export function fileOutline(f: SourceFile): OutlineItem[] {
  let o = outlineCache.get(f.path);
  if (!o) {
    o = outline(f.text, f.lang);
    outlineCache.set(f.path, o);
  }
  return o;
}

/** 전역 변수, 또는 어셈블리에서 .str/.word 같은 자료를 붙인 레이블. */
export function isDataItem(it: OutlineItem): boolean {
  return it.kind === 'let' || (it.kind === 'label' && /^\.(str|ascii|word|byte|fill|space|zero)\b/.test(it.detail));
}

/** 이미지 안의 기호 이름을 정의한 소스 파일과 그 개요 항목. */
export function symbolSource(image: ImageId, name: string): { file: SourceFile; item: OutlineItem } | null {
  // 레지스터 이름과 겹친 SEED 이름은 레이블 앞에 _가 붙어 있다
  const bare = /^_[^_]/.test(name) ? name.slice(1) : null;
  for (const f of SOURCE_FILES) {
    if (!f.images.includes(image)) continue;
    const item = fileOutline(f).find((it) => (it.name === name || it.name === bare) && (it.kind === 'fn' || it.kind === 'label' || it.kind === 'let'));
    if (item) return { file: f, item };
  }
  return null;
}

/** 소스 화면에서 기호를 여는 주소. */
export function sourceHref(file: SourceFile, item?: OutlineItem | null): string {
  return '#/sources?file=' + encodeURIComponent(file.path) + (item ? '&sym=' + encodeURIComponent(item.name) : '');
}

// ── 이미지 구성 ───────────────────────────────────────────────────

export interface Segment {
  /** 소스 파일 경로, 또는 'strings' (문자열 상수), 'data' (어느 파일에도 없는 기호). */
  key: string;
  kind: 'code' | 'data' | 'strings' | 'bss';
  from: number;
  to: number;
  symbols: number;
}

/**
 * 이미지를 주소 순서로 훑어, 이어진 기호들을 출처(소스 파일)별 구간으로 묶는다.
 * 함수·레이블은 code, 전역 변수는 data, __strN은 strings, __end 뒤의 전역 변수는 bss.
 */
export function composition(img: ImageInfo): Segment[] {
  const owner = new Map<string, { path: string; data: boolean }>();
  for (const f of SOURCE_FILES) {
    if (!f.images.includes(img.id)) continue;
    for (const it of fileOutline(f)) {
      if (it.kind !== 'fn' && it.kind !== 'label' && it.kind !== 'let') continue;
      const label = labelIn(img, it.name);
      if (label !== null && !owner.has(label)) owner.set(label, { path: f.path, data: isDataItem(it) });
    }
  }
  const segs: Segment[] = [];
  const codeEnd = img.origin + img.words;
  for (let i = 0; i < img.sorted.length; i++) {
    const [name, addr] = img.sorted[i];
    if (addr < img.origin || addr >= img.end) continue;
    const next = i + 1 < img.sorted.length ? Math.min(img.sorted[i + 1][1], img.end) : img.end;
    if (next <= addr) continue;
    let key: string;
    let kind: Segment['kind'];
    const o = owner.get(name);
    if (/^__str\d+$/.test(name)) {
      key = 'strings';
      kind = 'strings';
    } else if (o) {
      key = o.path;
      kind = o.data ? (addr >= codeEnd ? 'bss' : 'data') : 'code';
    } else {
      key = 'other';
      kind = addr >= codeEnd ? 'bss' : 'data';
    }
    const last = segs[segs.length - 1];
    if (last && last.key === key && last.kind === kind && last.to === addr) {
      last.to = next;
      last.symbols++;
    } else segs.push({ key, kind, from: addr, to: next, symbols: 1 });
  }
  return segs;
}
