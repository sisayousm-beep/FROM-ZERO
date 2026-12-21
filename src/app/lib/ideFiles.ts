/**
 * Files the IDE can open: examples (bare machine), the DAWN programs, the
 * system sources (boot ROM, kernel, libraries) and the user's own files.
 * Edits are kept in localStorage; the originals stay untouched.
 */
import { PROGRAMS, SYSTEM_SOURCES } from '../../sys/build';
import SUM from '../examples/sum.sd?raw';
import HELLO from '../examples/hello.sd?raw';
import FIB from '../examples/fib.sd?raw';
import SORT from '../examples/sort.sd?raw';
import LIST from '../examples/list.sd?raw';
import ECHO from '../examples/echo.sd?raw';
import PIXELS from '../examples/pixels.sd?raw';
import COUNT from '../examples/count.asm?raw';

/**
 * bare   : SEED program that runs directly on the machine (no OS) — debuggable
 * asm    : ZASM program that runs directly on the machine — debuggable
 * dawn   : DAWN user program — compiled here, installed and run on the virtual computer
 * kernel : the DAWN kernel — the debugger boots the whole system with it
 * rom    : the boot ROM — the debugger boots the whole system with it
 * lib    : library module (read only, compiled as part of programs)
 */
export type IdeTarget = 'bare' | 'asm' | 'dawn' | 'kernel' | 'rom' | 'lib';

export interface IdeFile {
  id: string;
  name: string;
  group: string;
  lang: 'seed' | 'zasm';
  target: IdeTarget;
  original: string;
  title: string;
  readOnly?: boolean;
}

const ex = (name: string, text: string, title: string, lang: 'seed' | 'zasm' = 'seed'): IdeFile => ({
  id: 'ex:' + name,
  name,
  group: '예제 (운영체제 없이 실행)',
  lang,
  target: lang === 'seed' ? 'bare' : 'asm',
  original: text,
  title,
});

export const BUILTIN_FILES: IdeFile[] = [
  ex('sum.sd', SUM, '13 + 7: 대표 추적 예제'),
  ex('hello.sd', HELLO, '첫 프로그램과 반복문'),
  ex('fib.sd', FIB, '재귀 호출과 호출 스택'),
  ex('sort.sd', SORT, '배열과 거품 정렬'),
  ex('list.sd', LIST, '구조체, 포인터, malloc'),
  ex('echo.sd', ECHO, '키보드 입력'),
  ex('pixels.sd', PIXELS, '그림 화면 (160×100)'),
  ex('count.asm', COUNT, 'ZASM 어셈블리', 'zasm'),
  ...PROGRAMS.map(
    (p): IdeFile => ({
      id: 'bin:' + p.name,
      name: p.file,
      group: 'DAWN 프로그램 (가상 컴퓨터에 설치)',
      lang: 'seed',
      target: 'dawn',
      original: p.source,
      title: p.title,
    }),
  ),
  ...SYSTEM_SOURCES.filter((s) => !s.path.startsWith('bin/')).map((s): IdeFile => {
    const name = s.path.slice(s.path.lastIndexOf('/') + 1);
    const target: IdeTarget = s.path === 'boot/bootrom.asm' ? 'rom' : s.path === 'kernel/kernel.sd' ? 'kernel' : 'lib';
    return {
      id: 'sys:' + s.path,
      name: s.path,
      group: '시스템 소스',
      lang: s.lang,
      target,
      original: s.text,
      title:
        target === 'rom'
          ? '부트 ROM: 디버거에서 시스템 전체를 부팅'
          : target === 'kernel'
            ? 'DAWN 커널: 디버거에서 시스템 전체를 부팅'
            : '라이브러리 모듈 (읽기 전용)',
      readOnly: target === 'lib',
    };
  }),
];

const KEY = (id: string) => `fz.ide.file.${id}`;
const USER_LIST = 'fz.ide.userfiles';

export function loadEdit(f: IdeFile): string {
  try {
    return localStorage.getItem(KEY(f.id)) ?? f.original;
  } catch {
    return f.original;
  }
}

export function saveEdit(f: IdeFile, text: string): void {
  try {
    if (text === f.original) localStorage.removeItem(KEY(f.id));
    else localStorage.setItem(KEY(f.id), text);
  } catch {
    /* storage full or disabled: edits stay in memory */
  }
}

export function isEdited(f: IdeFile): boolean {
  try {
    return localStorage.getItem(KEY(f.id)) !== null;
  } catch {
    return false;
  }
}

export function userFiles(): IdeFile[] {
  try {
    const list = JSON.parse(localStorage.getItem(USER_LIST) ?? '[]') as { name: string; lang: 'seed' | 'zasm' }[];
    return list.map((u) => ({
      id: 'user:' + u.name,
      name: u.name,
      group: '내 파일',
      lang: u.lang,
      target: u.lang === 'seed' ? (u.name.startsWith('dawn_') ? 'dawn' : 'bare') : 'asm',
      original: '',
      title: '내가 만든 파일',
    }));
  } catch {
    return [];
  }
}

export function createUserFile(name: string, lang: 'seed' | 'zasm', text: string): IdeFile {
  const list = JSON.parse(localStorage.getItem(USER_LIST) ?? '[]') as { name: string; lang: string }[];
  if (!list.some((u) => u.name === name)) list.push({ name, lang });
  localStorage.setItem(USER_LIST, JSON.stringify(list));
  const f = userFiles().find((u) => u.name === name)!;
  localStorage.setItem(KEY(f.id), text);
  return f;
}

export function deleteUserFile(f: IdeFile): void {
  const list = JSON.parse(localStorage.getItem(USER_LIST) ?? '[]') as { name: string }[];
  localStorage.setItem(USER_LIST, JSON.stringify(list.filter((u) => 'user:' + u.name !== f.id)));
  localStorage.removeItem(KEY(f.id));
}

export const NEW_SEED = `// 새 SEED 프로그램 (운영체제 없이 기계에서 바로 실행)
fn main() {
    println("Hello!");
}
`;

export const NEW_ZASM = `; 새 ZASM 프로그램
.org 0x0410
.entry start
start:  MOV  R0, 1
        ADD  R0, 2
        HALT
`;
