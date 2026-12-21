/**
 * 메모리 탐색기의 해석 도구.
 *
 * 65,536 낱말을 영역으로 나눈다. 고정된 경계(ROM, 벡터 표, 화면)는 isa.ts의 MEM에서,
 * 움직이는 경계(커널 힙의 끝, 사용자 프로그램과 힙, 두 스택의 꼭대기)는 실행 중인
 * 기계의 메모리와 레지스터에서 읽는다: 커널 전역 변수 k_brk·user_brk와 USP·KSP.
 * 기호(함수·전역 변수 이름)는 각 이미지를 만들 때 어셈블러가 낸 표에서 온다.
 */
import { MEM, SCREEN } from '../../core/isa/isa';

export type RegionKind = 'rom' | 'table' | 'code' | 'bss' | 'heap' | 'free' | 'stack' | 'video';

export interface Region {
  start: number;
  /** 끝(포함하지 않음). */
  end: number;
  kind: RegionKind;
  name: string;
  en: string;
  desc: string;
}

export interface MapInput {
  mem: Uint16Array;
  usp: number;
  ksp: number;
  kernelSyms: Map<string, number>;
  /** 지금 실행 중인 사용자 프로그램의 기호(없으면 null). */
  progSyms: Map<string, number> | null;
  /** 실행 중인 프로그램의 경로('' = 없음). */
  progName: string;
}

const KHEAP_END = 0x5400; // kernel/console.sd
const USER_HEAP_MAX = 0xd000; // kernel/kernel.sd

export function memoryRegions(x: MapInput): Region[] {
  const out: Region[] = [];
  const add = (start: number, end: number, kind: RegionKind, name: string, en: string, desc: string) => {
    start = Math.max(0, Math.min(0x10000, start));
    end = Math.max(start, Math.min(0x10000, end));
    if (end > start) out.push({ start, end, kind, name, en, desc });
  };
  add(MEM.ROM_START, MEM.ROM_END, 'rom', '부트 ROM', 'boot ROM', '전원을 켜면 CPU가 0번지부터 실행하는 코드입니다. 디스크에서 커널을 읽어 0410번지에 싣습니다. 읽기만 할 수 있습니다.');
  add(MEM.IVT_BASE, MEM.KERNEL_START, 'table', '인터럽트 벡터 표', 'interrupt vector table', '인터럽트나 시스템 호출이 오면 CPU가 여기서 처리 함수의 주소를 읽어 뜁니다. 칸 하나가 사건 하나입니다.');

  const k = x.kernelSyms;
  const kEnd = k.get('__end');
  const kBss = k.get('__bss_end');
  if (kEnd !== undefined && kBss !== undefined && kEnd > MEM.KERNEL_START && kEnd <= kBss && kBss < MEM.USER_START) {
    add(MEM.KERNEL_START, kEnd, 'code', '커널 코드·데이터', 'kernel', 'DAWN 커널: 파일 시스템, 프로그램 적재, 시스템 호출 처리, 콘솔. 부트 ROM이 디스크에서 읽어 온 이미지입니다.');
    add(kEnd, kBss, 'bss', '커널 전역 변수 (BSS)', 'kernel BSS', '처음에 0으로 시작하는 커널의 전역 변수들입니다. 이미지에는 들어 있지 않고 자리만 잡혀 있습니다.');
    const kbrkAddr = k.get('k_brk');
    const kbrk = kbrkAddr !== undefined ? x.mem[kbrkAddr] : 0;
    const used = kbrk > kBss && kbrk <= KHEAP_END ? kbrk : kBss;
    add(kBss, used, 'heap', '커널 힙 (쓰는 중)', 'kernel heap', '커널이 malloc으로 받아 쓰는 메모리입니다. 끝은 커널 변수 k_brk가 가리킵니다.');
    add(used, KHEAP_END, 'free', '커널 힙 (빈 곳)', 'kernel heap, free', '커널 힙이 더 자랄 수 있는 빈 곳입니다 (5400번지까지).');
  } else add(MEM.KERNEL_START, KHEAP_END, 'code', '커널', 'kernel', '커널 이미지와 힙.');
  const ks = x.ksp > KHEAP_END && x.ksp <= MEM.KERNEL_STACK_TOP ? x.ksp : MEM.KERNEL_STACK_TOP;
  add(KHEAP_END, ks, 'free', '커널 스택 (빈 곳)', 'kernel stack, free', '커널 스택이 아래로 자랄 수 있는 빈 곳입니다.');
  add(ks, MEM.KERNEL_STACK_TOP, 'stack', '커널 스택 (쓰는 중)', 'kernel stack', '시스템 호출이나 인터럽트를 처리하는 동안 커널 함수들의 지역 변수와 돌아갈 주소가 쌓입니다. 6000번지에서 아래로 자랍니다.');

  const p = x.progSyms;
  const pEnd = p?.get('__end');
  const pBss = p?.get('__bss_end');
  const us = x.usp > MEM.USER_START && x.usp <= MEM.USER_STACK_TOP ? x.usp : MEM.USER_STACK_TOP;
  if (p && pEnd !== undefined && pBss !== undefined && pEnd > MEM.USER_START && pEnd <= pBss && pBss < USER_HEAP_MAX) {
    const ubrkAddr = k.get('user_brk');
    const ubrk = ubrkAddr !== undefined ? x.mem[ubrkAddr] : 0;
    const heapEnd = ubrk >= pBss && ubrk <= USER_HEAP_MAX ? ubrk : pBss;
    add(MEM.USER_START, pEnd, 'code', `사용자 프로그램 ${x.progName}`, 'user program', '커널이 디스크에서 읽어 6000번지에 실은 프로그램의 코드와 데이터입니다.');
    add(pEnd, pBss, 'bss', '프로그램 전역 변수 (BSS)', 'program BSS', '프로그램의 0으로 시작하는 전역 변수들입니다.');
    add(pBss, heapEnd, 'heap', '사용자 힙 (쓰는 중)', 'user heap', '프로그램이 malloc으로 받은 메모리입니다. 끝은 커널 변수 user_brk가 가리킵니다.');
    add(heapEnd, Math.min(us, USER_HEAP_MAX), 'free', '빈 곳', 'free', '힙과 스택 사이의 빈 곳입니다. 힙은 위로, 스택은 아래로 자랍니다.');
    add(USER_HEAP_MAX, us, 'free', '사용자 스택 (빈 곳)', 'user stack, free', '스택 몫으로 남겨 둔 4K 낱말 중 아직 쓰지 않은 곳입니다.');
  } else if (x.progName)
    add(MEM.USER_START, us, 'code', `사용자 프로그램 ${x.progName}`, 'user program', '기호 표가 없는 프로그램이라 코드·데이터·힙의 경계를 알 수 없습니다. 6000번지부터 스택까지를 한 영역으로 보여 줍니다.');
  else
    add(MEM.USER_START, us, 'free', '사용자 영역 (실행 중인 프로그램 없음)', 'user space', '프로그램이 실행되면 6000번지부터 실립니다. 앞서 실행한 프로그램의 흔적이 남아 있을 수 있습니다.');
  add(us, MEM.USER_STACK_TOP, 'stack', '사용자 스택 (쓰는 중)', 'user stack', '프로그램 함수들의 지역 변수, 인자, 돌아갈 주소가 쌓입니다. E000번지에서 아래로 자랍니다.');

  add(MEM.FB_START, MEM.FB_START + MEM.FB_WORDS, 'video', '그림 화면', 'framebuffer', `${SCREEN.W}×${SCREEN.H} 점. 낱말 하나에 점 4개(점마다 4비트 색 번호)가 들어 있습니다. 여기에 쓰면 곧바로 화면이 바뀝니다.`);
  add(MEM.FB_START + MEM.FB_WORDS, MEM.TEXT_START, 'free', '쓰지 않는 곳', 'unused', '어디에도 쓰이지 않는 주소입니다.');
  add(MEM.TEXT_START, MEM.TEXT_START + MEM.TEXT_WORDS, 'video', '글자 화면', 'text screen', `${SCREEN.COLS}×${SCREEN.ROWS} 칸. 낱말 하나가 한 칸입니다: 아래 8비트는 글자, 위 8비트는 글자색과 배경색.`);
  add(MEM.TEXT_START + MEM.TEXT_WORDS, 0x10000, 'free', '쓰지 않는 곳', 'unused', '어디에도 쓰이지 않는 주소입니다.');
  return out;
}

export function regionAt(regions: Region[], addr: number): Region | undefined {
  return regions.find((r) => addr >= r.start && addr < r.end);
}

/** 주소가 아니라 크기·경계를 적은 기호(이름으로 보여 주지 않는다). */
const META_SYMBOLS = new Set(['__end', '__bss_end', '__bss_size']);

/** 컴파일러와 런타임(src/core/seed/runtime.ts)이 만든 이름의 뜻. */
export function runtimeSymbolNote(name: string): string | null {
  if (/^__str\d+$/.test(name)) return '컴파일러가 문자열 상수에 붙인 이름입니다.';
  switch (name) {
    case '__header':
      return "실행 파일 머리(4낱말): 서명 'ZP'(5A50), 이미지 크기, 진입점, BSS 크기. 커널이 프로그램을 실을 때 읽습니다.";
    case '__start':
      return '커널 시작 코드: 스택 포인터를 6000에 놓고 BSS를 0으로 채운 뒤 main을 부릅니다.';
    case '__start_code':
      return '시작 코드: main을 부르고, main이 돌아오면 exit 시스템 호출로 커널에 돌아갑니다.';
    case '__udiv':
    case '__divu':
    case '__modu':
    case '__divs':
    case '__mods':
      return 'Z16에는 나눗셈 명령이 없어서, 컴파일러가 / 와 % 를 이 런타임 함수 호출로 바꿉니다.';
    case '__rt_divzero':
    case '__rt_divmsg':
      return '0으로 나누었을 때 메시지를 내고 프로그램을 끝내는 런타임 코드입니다.';
  }
  return null;
}

/** 주소 → 이름. 이미지마다 그 이미지의 주소 범위에 든 기호만 쓴다. */
export class SymbolIndex {
  private addrs: number[] = [];
  private names: string[] = [];
  readonly byName = new Map<string, number>();
  /** 주소 → 이름(주소마다 첫 이름). 역어셈블러에 넘긴다. */
  readonly byAddr = new Map<number, string>();

  /** 그 기호가 속한 이미지의 끝: near()가 다른 이미지로 넘어가지 않게 한다. */
  private limits: number[] = [];

  constructor(lists: { syms: [string, number][]; lo: number; hi: number }[]) {
    const all: [number, string, number][] = [];
    for (const l of lists)
      for (const [n, a] of l.syms) {
        if (a < l.lo || a >= l.hi || META_SYMBOLS.has(n) || n.startsWith('.') || n.includes('@')) continue;
        all.push([a, n, l.hi]);
        if (!this.byName.has(n)) this.byName.set(n, a);
      }
    all.sort((x, y) => x[0] - y[0] || x[1].localeCompare(y[1]));
    for (const [a, n, hi] of all) {
      if (this.addrs.length && this.addrs[this.addrs.length - 1] === a) continue; // 같은 주소면 첫 이름
      this.addrs.push(a);
      this.names.push(n);
      this.limits.push(hi);
      this.byAddr.set(a, n);
    }
  }

  get size(): number {
    return this.addrs.length;
  }

  /** 정확히 그 주소에서 시작하는 이름. */
  at(addr: number): string | undefined {
    const i = this.find(addr);
    return i >= 0 && this.addrs[i] === addr ? this.names[i] : undefined;
  }

  /** 그 주소 바로 앞(또는 그 주소)의 이름과 거리. */
  near(addr: number, maxOff = 0x800): { name: string; off: number } | null {
    const i = this.find(addr);
    if (i < 0 || addr >= this.limits[i]) return null;
    const off = addr - this.addrs[i];
    return off <= maxOff ? { name: this.names[i], off } : null;
  }

  /** a ≤ 주소 < b 인 이름들. */
  inRange(a: number, b: number): { addr: number; name: string }[] {
    const out: { addr: number; name: string }[] = [];
    let i = Math.max(0, this.find(a));
    if (i < this.addrs.length && this.addrs[i] < a) i++;
    for (; i < this.addrs.length && this.addrs[i] < b; i++) out.push({ addr: this.addrs[i], name: this.names[i] });
    return out;
  }

  /** addr 이하인 마지막 항목의 번호(없으면 −1). */
  private find(addr: number): number {
    let lo = 0;
    let hi = this.addrs.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.addrs[mid] <= addr) {
        ans = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return ans;
  }
}

/** "0x1F", "1F"(16진 글자가 있으면), "123", "-5", 기호 이름 → 주소/값. */
export function parseAddress(s: string, syms?: SymbolIndex): number | null {
  const t = s.trim();
  if (!t) return null;
  if (/^0x[0-9a-f]{1,4}$/i.test(t)) return parseInt(t.slice(2), 16);
  if (/^[0-9a-f]{1,4}$/i.test(t) && /[a-f]/i.test(t)) return parseInt(t, 16);
  if (/^[0-9a-f]{4}$/i.test(t)) return parseInt(t, 16); // 네 자리는 주소로 흔히 16진
  if (/^-?\d{1,5}$/.test(t)) {
    const n = parseInt(t, 10);
    return n >= -32768 && n <= 65535 ? n & 0xffff : null;
  }
  const v = syms?.byName.get(t);
  return v === undefined ? null : v;
}

/**
 * 칸에 쓸 값: "0x1F41"(16진), "0b101"(2진), "65"·"-1"(10진), "'A'"(글자: 위 8비트는 old에서 그대로),
 * 16진 글자가 섞인 "1F41"(16진), 기호 이름(그 주소). 주소 입력과 달리 숫자만 있으면 10진이다.
 */
export function parseValue(s: string, old = 0, syms?: SymbolIndex): number | null {
  const t = s.trim();
  if (!t) return null;
  const ch = /^'(.)'$/.exec(t);
  if (ch) return (old & 0xff00) | (ch[1].charCodeAt(0) & 0xff);
  if (/^0x[0-9a-f]{1,4}$/i.test(t)) return parseInt(t.slice(2), 16);
  if (/^0b[01]{1,16}$/i.test(t)) return parseInt(t.slice(2), 2);
  if (/^-?\d{1,5}$/.test(t)) {
    const n = parseInt(t, 10);
    return n >= -32768 && n <= 65535 ? n & 0xffff : null;
  }
  const v = syms?.byName.get(t);
  if (v !== undefined) return v;
  if (/^[0-9a-f]{1,4}$/i.test(t)) return parseInt(t, 16);
  return null;
}

/** 찾기: 값 하나(16진/10진) 또는 따옴표 안의 글자들(낱말 하나에 한 글자). */
export function searchMemory(mem: Uint16Array, query: string, limit = 2000): { pattern: number[]; hits: number[] } | null {
  const q = query.trim();
  let pattern: number[];
  const m = /^"(.*)"$/.exec(q) ?? /^'(.*)'$/.exec(q);
  if (m) {
    if (!m[1]) return null;
    pattern = [...m[1]].map((c) => c.charCodeAt(0) & 0xffff);
  } else {
    const v = parseAddress(q);
    if (v === null) return null;
    pattern = [v];
  }
  const hits: number[] = [];
  const n = pattern.length;
  outer: for (let a = 0; a + n <= mem.length; a++) {
    if ((mem[a] & (n > 1 ? 0xff : 0xffff)) !== pattern[0]) continue;
    for (let j = 1; j < n; j++) if ((mem[a + j] & 0xff) !== pattern[j]) continue outer;
    hits.push(a);
    if (hits.length >= limit) break;
  }
  return { pattern, hits };
}

/** 글자 화면 낱말 하나: 글자와 색. */
export function textCell(w: number): { ch: string; fg: number; bg: number } {
  const c = w & 0xff;
  return { ch: c >= 32 && c < 127 ? String.fromCharCode(c) : '·', fg: (w >> 8) & 15, bg: (w >> 12) & 15 };
}

/** 그림 화면 낱말 하나: 점 4개의 색 번호(왼쪽 점부터). */
export function pixels(w: number): number[] {
  return [(w >> 12) & 15, (w >> 8) & 15, (w >> 4) & 15, w & 15];
}

export function printable(w: number): string {
  const c = w & 0xff;
  return w < 0x100 && c >= 32 && c < 127 ? String.fromCharCode(c) : '.';
}
