/**
 * Journey 실습 정의. 장마다 몇 개의 실습이 있고, 실습마다
 *  - 목표 (무엇을 만들거나 쓰는가),
 *  - 시작 상태 (단자만 놓인 회로, 빈 함수 등),
 *  - 다섯 단계의 힌트 (방향 → 핵심 생각 → 거의 답),
 *  - 정답 (해답 넣기와 자동 시험에 쓰임),
 *  - 채점 명세 (grade.ts가 실제 엔진으로 돌려 보는 내용)
 * 가 있습니다. 모든 정답은 tests/journey.test.ts에서 채점기를 통과하는지,
 * 틀린 답은 떨어지는지 확인합니다.
 *
 * 회로 실습의 provides: 학습자의 회로가 통과하면, 뒤의 실습에서 그 종류의
 * 부품(예: XOR)은 기준 칩 대신 학습자의 회로로 만들어집니다 (누적 구축).
 */
import type { Circuit, Overrides, Part, PartKind, Wire } from '../lib/lab';
import { FETCH, executeSeq, type MicroOp } from '../../core/cpu/microcode';
import { assemble } from '../../core/asm/assembler';
import { system } from '../../sys/headless';
import type { AsmTest, CaseResult, CircuitSpec, MicroSetup, ProgramCheck, ProgramScenario, Required, SeedTest } from './grade';
import { s16, tidy } from './grade';

export type Depth = 'beginner' | 'standard' | 'advanced';
export const DEPTHS: { id: Depth; label: string; en: string; desc: string }[] = [
  { id: 'beginner', label: '처음', en: 'Beginner', desc: '꼭 필요한 개념과 실습만. 처음 배우는 사람에게 맞춥니다.' },
  { id: 'standard', label: '보통', en: 'Standard', desc: '실습이 더 있고, 설명이 한 걸음 더 들어갑니다.' },
  { id: 'advanced', label: '깊이', en: 'Advanced', desc: '도전 과제와 내부 구조까지. 앞 단계를 아는 사람에게.' },
];
export const DEPTH_RANK: Record<Depth, number> = { beginner: 0, standard: 1, advanced: 2 };
export const showsAt = (min: Depth, chosen: Depth) => DEPTH_RANK[chosen] >= DEPTH_RANK[min];

export interface ChapterMeta {
  n: number;
  title: string;
  en: string;
  layer: string;
  /** 이 장이 답하는 질문. */
  question: string;
  /** 읽고 데모를 해 보는 데 드는 시간 (분, 실습 제외). */
  reading: Record<Depth, number>;
}

export const CHAPTERS: ChapterMeta[] = [
  { n: 0, title: '비트', en: 'Bits', layer: 'L0', question: '스위치 몇 개로 수와 글자를 나타낼 수 있을까?', reading: { beginner: 6, standard: 8, advanced: 10 } },
  { n: 1, title: '게이트', en: 'Logic gates', layer: 'L1', question: 'NAND 하나로 모든 논리를 만들 수 있을까?', reading: { beginner: 6, standard: 8, advanced: 10 } },
  { n: 2, title: '계산하는 회로', en: 'Combinational logic', layer: 'L2', question: '게이트를 이어서 덧셈을 하려면?', reading: { beginner: 7, standard: 9, advanced: 12 } },
  { n: 3, title: '기억하는 회로', en: 'Sequential logic', layer: 'L3', question: '회로가 방금 일을 기억하려면?', reading: { beginner: 7, standard: 9, advanced: 12 } },
  { n: 4, title: 'CPU', en: 'Processor', layer: 'L4', question: '같은 회로가 어떻게 매번 다른 일을 할까?', reading: { beginner: 8, standard: 10, advanced: 14 } },
  { n: 5, title: '기계어와 어셈블리', en: 'ISA & assembly', layer: 'L5', question: 'CPU에게 일을 시키는 말은 어떻게 생겼을까?', reading: { beginner: 7, standard: 9, advanced: 11 } },
  { n: 6, title: '언어와 컴파일러', en: 'Language & compiler', layer: 'L6', question: '사람이 읽는 글이 어떻게 기계어가 될까?', reading: { beginner: 7, standard: 9, advanced: 12 } },
  { n: 7, title: '운영체제', en: 'Operating system', layer: 'L7', question: '여러 프로그램이 한 컴퓨터를 함께 쓰려면?', reading: { beginner: 7, standard: 9, advanced: 12 } },
  { n: 8, title: '응용 프로그램', en: 'Applications', layer: 'L8', question: '내가 쓴 프로그램이 이 컴퓨터에서 돌기까지', reading: { beginner: 5, standard: 7, advanced: 9 } },
];

type Hints = [string, string, string, string, string];

interface Base {
  id: string;
  chapter: number;
  title: string;
  /** 이 깊이부터 보입니다. */
  depth: Depth;
  minutes: number;
  goal: string;
  /** 이 실습이 실제 컴퓨터의 어디와 이어지는가. */
  link?: { text: string; href: string };
  hints: Hints;
}

export interface BitsEx extends Base {
  kind: 'bits';
  width: 8 | 16;
  target: number;
  /** 값을 어떻게 읽어 보여 줄지. */
  read: 'unsigned' | 'signed' | 'ascii';
}

export interface CircuitEx extends Base {
  kind: 'circuit';
  spec: CircuitSpec;
  /** 부품 상자 (spec.allowed와 같음, 보여 주는 순서). */
  palette: PartKind[];
  start: Circuit;
  solution: Circuit;
  provides?: PartKind;
}

export interface MicroEx extends Base {
  kind: 'micro';
  /** 실행할 명령 (어셈블리). */
  asm: string;
  words: number[];
  /** 카드 상자: 정답 카드와 함정 카드가 섞여 있습니다. */
  cards: MicroOp[];
  /** cards의 번호로 쓴 정답 순서. */
  solution: number[];
  setups: MicroSetup[];
}

export interface AsmEx extends Base {
  kind: 'asm';
  start: string;
  tests: AsmTest[];
  forbid?: string[];
  /** 꼭 써야 하는 명령. */
  require?: Required[];
  solution: string;
}

export interface PixelEx extends Base {
  kind: 'pixels';
  /** 목표 그림: 줄마다 1바이트 (맨 왼쪽 점이 128의 자리). */
  rows: number[];
}

export interface WordsEx extends Base {
  kind: 'words';
  /** 처음에 적혀 있는 워드 (16진수, ; 뒤는 주석). */
  start: string;
  /** 쓸 명령의 표: 워드, 이름, 하는 일. */
  table: [string, string, string][];
  tests: AsmTest[];
  require?: Required[];
  solution: string;
}

export interface RamEx extends Base {
  kind: 'ram';
  /** 저장되어 있어야 할 값 (주소 → 4비트). 나머지 칸은 0이어야 합니다. */
  cells: Record<number, number>;
  /** 마지막에 읽고 있어야 할 주소. */
  read: number;
}

export interface SeedEx extends Base {
  kind: 'seed';
  fn: string;
  start: string;
  tests: SeedTest[];
  solution: string;
}

export interface ShellEx extends Base {
  kind: 'shell';
  /** 셸에 칠 명령 (해답). */
  solution: string[];
  /** 살아 있는 컴퓨터의 디스크를 읽어 확인. */
  check: (fs: FsReader) => Promise<CaseResult[]>;
}

export interface ProgramEx extends Base {
  kind: 'program';
  /** /bin에 넣을 이름. */
  name: string;
  start: string;
  scenarios: ProgramScenario[];
  check: ProgramCheck;
  /** 확인할 내용을 사람이 읽는 말로. */
  expects: string[];
  solution: string;
}

export type Exercise = BitsEx | PixelEx | CircuitEx | RamEx | MicroEx | WordsEx | AsmEx | SeedEx | ShellEx | ProgramEx;

/** 가상 컴퓨터(작업자 스레드)의 디스크를 읽는 방법. */
export interface FsReader {
  list(path: string): Promise<{ name: string; type: number }[] | null>;
  read(path: string): Promise<string | null>;
}

// ── 회로를 짧게 쓰기 위한 도구 ───────────────────────────────────

let wid = 0;
const P = (id: string, kind: PartKind, x: number, y: number, label?: string): Part =>
  kind === 'in' ? { id, kind, x, y, label, value: 0 } : label ? { id, kind, x, y, label } : { id, kind, x, y };
const W = (from: string, fp: number, to: string, tp: number): Wire => ({ id: 'w' + ++wid, from: { part: from, pin: fp }, to: { part: to, pin: tp } });

/** 입력 단자는 왼쪽에, 출력 램프는 오른쪽에 세로로 놓는다. */
function terminals(ins: string[], outs: string[], outX = 600, gap = 96): Part[] {
  const top = 40;
  const hIn = (ins.length - 1) * gap;
  const hOut = (outs.length - 1) * gap;
  const outTop = top + Math.max(0, (hIn - hOut) / 2);
  return [
    ...ins.map((n, i) => P('i_' + n, 'in', 40, top + i * gap, n)),
    ...outs.map((n, i) => P('o_' + n, 'out', outX, outTop + i * gap + 0, n)),
  ];
}
const T = (n: string) => 'i_' + n;
const O = (n: string) => 'o_' + n;

function circuit(ins: string[], outs: string[], parts: Part[] = [], wires: Wire[] = [], outX?: number, gap?: number): Circuit {
  return { parts: [...terminals(ins, outs, outX, gap), ...parts], wires };
}

const GATES1: PartKind[] = ['nand', 'not', 'and', 'or'];

// ── 0장: 비트 ────────────────────────────────────────────────────

const ch0: Exercise[] = [
  {
    kind: 'bits',
    id: 'ch0.13',
    chapter: 0,
    title: '13을 비트로',
    depth: 'beginner',
    minutes: 2,
    width: 8,
    target: 13,
    read: 'unsigned',
    goal: '스위치 여덟 개를 켜고 꺼서 13을 만드세요. 가장 오른쪽 스위치가 1의 자리입니다.',
    hints: [
      '자리마다 값이 정해져 있습니다. 오른쪽부터 1, 2, 4, 8, 16, …처럼 두 배씩 커집니다.',
      '켠 자리의 값을 모두 더한 것이 이 비트들이 나타내는 수입니다.',
      '13보다 크지 않은 가장 큰 자리 값은 8입니다. 8을 켜면 5가 남습니다.',
      '남은 5는 4 + 1입니다.',
      '8, 4, 1 자리를 켜세요: 0000 1101.',
    ],
  },
  {
    kind: 'bits',
    id: 'ch0.42',
    chapter: 0,
    title: '42를 비트로',
    depth: 'beginner',
    minutes: 2,
    width: 8,
    target: 42,
    read: 'unsigned',
    goal: '같은 방법으로 42를 만드세요.',
    hints: [
      '자리 값은 오른쪽부터 1, 2, 4, 8, 16, 32, 64, 128입니다.',
      '42보다 크지 않은 가장 큰 자리 값부터 켜 보세요.',
      '32를 켜면 10이 남습니다.',
      '10은 8 + 2입니다.',
      '32, 8, 2 자리를 켜세요: 0010 1010.',
    ],
  },
  {
    kind: 'bits',
    id: 'ch0.255',
    chapter: 0,
    title: '8비트로 가장 큰 수',
    depth: 'beginner',
    minutes: 1,
    width: 8,
    target: 255,
    read: 'unsigned',
    goal: '여덟 비트로 나타낼 수 있는 가장 큰 수를 만드세요. 몇이 나오는지도 보세요.',
    hints: [
      '켠 자리가 많을수록 수가 커집니다.',
      '모든 자리를 켜면 어떻게 될까요?',
      '1 + 2 + 4 + … + 128을 더해 보세요.',
      '그 합은 256보다 1 작습니다. 그래서 8비트는 0부터 255까지 256가지를 나타냅니다.',
      '여덟 개를 모두 켜세요: 1111 1111 = 255.',
    ],
  },
  {
    kind: 'pixels',
    id: 'ch0.pixels',
    chapter: 0,
    title: '비트로 그림 그리기',
    depth: 'beginner',
    minutes: 4,
    rows: [0x3c, 0x42, 0xa5, 0x81, 0xa5, 0x99, 0x42, 0x3c],
    goal: '점 하나가 비트 하나입니다. 1은 칠한 점, 0은 빈 점입니다. 왼쪽 그림과 똑같이 8 × 8 점을 켜 보세요. 한 줄이 8비트, 곧 1바이트입니다.',
    link: { text: '그림 화면의 메모리 (E000부터)', href: '#/memory?addr=E000' },
    hints: [
      '한 줄씩 보세요. 첫 줄은 가운데 네 점만 켜져 있습니다.',
      '한 줄은 수 하나입니다. 맨 왼쪽 점이 128, 그다음이 64, …, 맨 오른쪽 점이 1의 자리입니다.',
      '첫 줄은 32 + 16 + 8 + 4 = 60입니다. 줄 오른쪽의 수가 목표와 같으면 그 줄은 맞습니다.',
      '그림은 좌우가 같습니다. 1번째 줄과 8번째 줄, 2번째 줄과 7번째 줄도 서로 같습니다.',
      '줄마다의 수: 60, 66, 165, 129, 165, 153, 66, 60.',
    ],
  },
  {
    kind: 'bits',
    id: 'ch0.ascii',
    chapter: 0,
    title: '글자 Z',
    depth: 'standard',
    minutes: 3,
    width: 16,
    target: 0x5a,
    read: 'ascii',
    goal: '이 컴퓨터의 글자 화면은 글자마다 번호(ASCII)를 한 워드에 적어 둡니다. 16비트 워드로 대문자 Z를 만드세요.',
    link: { text: '글자 화면 메모리 (0xF000부터)', href: '#/memory?addr=F000' },
    hints: [
      'ASCII에서 대문자 A는 65이고, B, C, …는 하나씩 커집니다.',
      'Z는 알파벳의 26번째 글자입니다.',
      'Z = 65 + 25 = 90입니다.',
      '90 = 64 + 16 + 8 + 2입니다.',
      '0000 0000 0101 1010 (16진수 005A)를 켜세요.',
    ],
  },
  {
    kind: 'bits',
    id: 'ch0.neg',
    chapter: 0,
    title: '−3 (2의 보수)',
    depth: 'advanced',
    minutes: 4,
    width: 16,
    target: 0xfffd,
    read: 'signed',
    goal: '이 CPU는 음수를 2의 보수로 나타냅니다. 16비트 워드로 −3을 만드세요.',
    link: { text: 'ALU에서 뺄셈 보기', href: '#/alu' },
    hints: [
      '2의 보수에서 맨 왼쪽 비트가 1이면 음수입니다.',
      '−1은 모든 비트가 1인 워드입니다 (1을 더하면 0이 되어야 하니까요).',
      '−3은 −1보다 2 작습니다.',
      '양수 3(0000 0000 0000 0011)의 모든 비트를 뒤집고 1을 더해도 됩니다.',
      '1111 1111 1111 1101 (16진수 FFFD)를 켜세요.',
    ],
  },
];

// ── 1장: 게이트 ──────────────────────────────────────────────────

const ch1: Exercise[] = [
  {
    kind: 'circuit',
    id: 'ch1.not',
    chapter: 1,
    title: 'NAND로 NOT',
    depth: 'beginner',
    minutes: 3,
    goal: 'NAND 게이트만 써서, 입력 a를 뒤집어 램프 y에 보내는 NOT을 만드세요.',
    spec: { inputs: ['a'], outputs: ['y'], fn: ([a]) => [a ^ 1], allowed: ['nand'] },
    palette: ['nand'],
    provides: 'not',
    start: circuit(['a'], ['y'], [], [], 460),
    solution: circuit(['a'], ['y'], [P('n1', 'nand', 220, 34)], [W(T('a'), 0, 'n1', 0), W(T('a'), 0, 'n1', 1), W('n1', 0, O('y'), 0)], 460),
    hints: [
      'NAND는 두 입력이 모두 1일 때만 0을 냅니다. 나머지 경우는 모두 1입니다.',
      'NOT은 a=0이면 1, a=1이면 0이어야 합니다. NAND 진리표에서 두 입력이 같은 줄만 보세요.',
      'NAND의 두 입력에 같은 신호를 넣으면 어떻게 될까요?',
      'NAND 하나를 놓고, 스위치 a의 출력에서 NAND의 두 입력 모두로 선을 이으세요.',
      'NAND 1개: a → 입력 1, a → 입력 2, NAND 출력 → y.',
    ],
  },
  {
    kind: 'circuit',
    id: 'ch1.and',
    chapter: 1,
    title: 'AND',
    depth: 'beginner',
    minutes: 3,
    goal: 'a와 b가 모두 1일 때만 y가 켜지는 AND를 만드세요. 앞에서 만든 NOT을 부품으로 쓸 수 있습니다.',
    spec: { inputs: ['a', 'b'], outputs: ['y'], fn: ([a, b]) => [a & b], allowed: ['nand', 'not'] },
    palette: ['nand', 'not'],
    provides: 'and',
    start: circuit(['a', 'b'], ['y'], [], [], 520),
    solution: circuit(['a', 'b'], ['y'], [P('n1', 'nand', 200, 64), P('n2', 'not', 340, 64)], [W(T('a'), 0, 'n1', 0), W(T('b'), 0, 'n1', 1), W('n1', 0, 'n2', 0), W('n2', 0, O('y'), 0)], 520),
    hints: [
      'NAND는 이름 그대로 "NOT AND"입니다.',
      'NAND의 출력은 AND의 출력과 언제나 반대입니다.',
      '반대인 것을 한 번 더 뒤집으면?',
      'NAND 뒤에 NOT을 하나 붙이세요.',
      'a, b → NAND → NOT → y.',
    ],
  },
  {
    kind: 'circuit',
    id: 'ch1.or',
    chapter: 1,
    title: 'OR',
    depth: 'beginner',
    minutes: 4,
    goal: 'a나 b 중 하나라도 1이면 y가 켜지는 OR를 만드세요.',
    spec: { inputs: ['a', 'b'], outputs: ['y'], fn: ([a, b]) => [a | b], allowed: ['nand', 'not'] },
    palette: ['nand', 'not'],
    provides: 'or',
    start: circuit(['a', 'b'], ['y'], [], [], 520),
    solution: circuit(
      ['a', 'b'],
      ['y'],
      [P('n1', 'not', 200, 22), P('n2', 'not', 200, 118), P('n3', 'nand', 340, 64)],
      [W(T('a'), 0, 'n1', 0), W(T('b'), 0, 'n2', 0), W('n1', 0, 'n3', 0), W('n2', 0, 'n3', 1), W('n3', 0, O('y'), 0)],
      520,
    ),
    hints: [
      'OR가 0인 경우는 하나뿐입니다: a=0이고 b=0일 때.',
      'NAND가 1인 경우는 "둘 다 1"이 아닌 모든 경우입니다. 입력을 뒤집어서 넣으면 어떻게 될까요?',
      'NAND(NOT a, NOT b)를 생각해 보세요 (드모르간의 법칙).',
      'a와 b에 NOT을 하나씩 붙이고, 두 NOT의 출력을 NAND 하나에 넣으세요.',
      'a → NOT → NAND 입력 1, b → NOT → NAND 입력 2, NAND → y.',
    ],
  },
  {
    kind: 'circuit',
    id: 'ch1.xor',
    chapter: 1,
    title: 'XOR',
    depth: 'standard',
    minutes: 5,
    goal: 'a와 b가 서로 다를 때만 y가 켜지는 XOR를 만드세요. 덧셈의 한 자리 합이 바로 이것입니다.',
    spec: { inputs: ['a', 'b'], outputs: ['y'], fn: ([a, b]) => [a ^ b], allowed: GATES1 },
    palette: GATES1,
    provides: 'xor',
    link: { text: 'ALU 안의 XOR', href: '#/alu' },
    start: circuit(['a', 'b'], ['y'], [], [], 560),
    solution: circuit(
      ['a', 'b'],
      ['y'],
      [P('g1', 'or', 200, 4), P('g2', 'nand', 200, 124), P('g3', 'and', 380, 64)],
      [W(T('a'), 0, 'g1', 0), W(T('b'), 0, 'g1', 1), W(T('a'), 0, 'g2', 0), W(T('b'), 0, 'g2', 1), W('g1', 0, 'g3', 0), W('g2', 0, 'g3', 1), W('g3', 0, O('y'), 0)],
      560,
    ),
    hints: [
      'XOR는 "하나라도 1"이면서 "둘 다 1은 아님"입니다.',
      '"하나라도 1"은 OR, "둘 다 1은 아님"은 NAND입니다.',
      '두 조건이 모두 맞아야 하니 AND로 묶으면 됩니다.',
      'OR(a, b)와 NAND(a, b)를 만들고, 두 출력을 AND에 넣으세요.',
      'a, b → OR, a, b → NAND, OR와 NAND → AND → y.',
    ],
  },
  {
    kind: 'circuit',
    id: 'ch1.xor4',
    chapter: 1,
    title: 'NAND 4개로 XOR',
    depth: 'advanced',
    minutes: 8,
    goal: 'NAND만 4개 이하로 써서 XOR를 만드세요. CPU의 덧셈기 안에 있는 XOR가 이 모양입니다.',
    spec: { inputs: ['a', 'b'], outputs: ['y'], fn: ([a, b]) => [a ^ b], allowed: ['nand'], maxNand: 4 },
    palette: ['nand'],
    link: { text: '회로 실험실의 예제: NAND 4개로 XOR', href: '#/lab?ex=xor4' },
    start: circuit(['a', 'b'], ['y'], [], [], 640),
    solution: circuit(
      ['a', 'b'],
      ['y'],
      [P('n1', 'nand', 180, 64), P('n2', 'nand', 330, 4), P('n3', 'nand', 330, 124), P('n4', 'nand', 480, 64)],
      [
        W(T('a'), 0, 'n1', 0),
        W(T('b'), 0, 'n1', 1),
        W(T('a'), 0, 'n2', 0),
        W('n1', 0, 'n2', 1),
        W('n1', 0, 'n3', 0),
        W(T('b'), 0, 'n3', 1),
        W('n2', 0, 'n4', 0),
        W('n3', 0, 'n4', 1),
        W('n4', 0, O('y'), 0),
      ],
      640,
    ),
    hints: [
      '앞의 방법(OR + NAND + AND)은 NAND로 바꾸면 3 + 1 + 2 = 6개입니다. 두 개를 줄여야 합니다.',
      '먼저 m = NAND(a, b)를 만듭니다. 이 m을 여러 곳에서 함께 쓰는 것이 열쇠입니다.',
      'NAND(a, m)은 "a=1이고 b=0"일 때만 0입니다. NAND(b, m)은 "b=1이고 a=0"일 때만 0입니다.',
      '두 경우 중 하나라도 0이면 출력이 1이어야 합니다. 그것이 바로 NAND입니다.',
      'm = NAND(a,b); p = NAND(a,m); q = NAND(b,m); y = NAND(p,q).',
    ],
  },
];

// ── 2장: 계산하는 회로 ───────────────────────────────────────────

const ADD_PARTS: PartKind[] = ['xor', 'and', 'or', 'not', 'nand'];

const ch2: Exercise[] = [
  {
    kind: 'circuit',
    id: 'ch2.ha',
    chapter: 2,
    title: '반가산기',
    depth: 'beginner',
    minutes: 4,
    goal: '한 자리 이진수 a와 b를 더해, 그 자리의 합(sum)과 윗자리로 올릴 값(carry)을 내는 반가산기를 만드세요.',
    spec: { inputs: ['a', 'b'], outputs: ['sum', 'carry'], fn: ([a, b]) => [a ^ b, a & b], allowed: ADD_PARTS },
    palette: ADD_PARTS,
    provides: 'ha',
    start: circuit(['a', 'b'], ['sum', 'carry'], [], [], 480),
    solution: circuit(
      ['a', 'b'],
      ['sum', 'carry'],
      [P('g1', 'xor', 220, 34), P('g2', 'and', 220, 130)],
      [W(T('a'), 0, 'g1', 0), W(T('b'), 0, 'g1', 1), W(T('a'), 0, 'g2', 0), W(T('b'), 0, 'g2', 1), W('g1', 0, O('sum'), 0), W('g2', 0, O('carry'), 0)],
      480,
    ),
    hints: [
      '네 경우를 손으로 더해 보세요: 0+0=0, 0+1=1, 1+0=1, 1+1=10(이진수).',
      '합(sum)의 열만 보면 0, 1, 1, 0입니다. 어떤 게이트의 진리표와 같나요?',
      '올림(carry)의 열은 0, 0, 0, 1입니다.',
      'sum은 XOR, carry는 AND입니다. 두 게이트 모두 a와 b를 입력으로 받습니다.',
      'a, b → XOR → sum; a, b → AND → carry.',
    ],
  },
  {
    kind: 'circuit',
    id: 'ch2.fa',
    chapter: 2,
    title: '전가산기',
    depth: 'beginner',
    minutes: 6,
    goal: 'a, b에 아랫자리에서 올라온 cin까지 세 비트를 더하는 전가산기를 만드세요. 이것을 16개 이으면 CPU의 덧셈기가 됩니다.',
    spec: {
      inputs: ['a', 'b', 'cin'],
      outputs: ['sum', 'cout'],
      fn: ([a, b, c]) => [(a + b + c) & 1, (a + b + c) >> 1],
      allowed: ['ha', ...ADD_PARTS],
    },
    palette: ['ha', ...ADD_PARTS],
    provides: 'fa',
    link: { text: 'CPU의 ALU에 든 전가산기 16개', href: '#/alu' },
    start: circuit(['a', 'b', 'cin'], ['sum', 'cout'], [], [], 600),
    solution: circuit(
      ['a', 'b', 'cin'],
      ['sum', 'cout'],
      [P('h1', 'ha', 170, 40), P('h2', 'ha', 330, 120), P('g3', 'or', 470, 40)],
      [
        W(T('a'), 0, 'h1', 0),
        W(T('b'), 0, 'h1', 1),
        W('h1', 0, 'h2', 0),
        W(T('cin'), 0, 'h2', 1),
        W('h1', 1, 'g3', 0),
        W('h2', 1, 'g3', 1),
        W('h2', 0, O('sum'), 0),
        W('g3', 0, O('cout'), 0),
      ],
      600,
    ),
    hints: [
      '세 비트를 한 번에 더하기 어렵다면, 둘을 먼저 더하고 그 결과에 나머지를 더하면 됩니다.',
      '반가산기 하나로 a + b를 더하고, 또 하나로 그 합 + cin을 더해 보세요.',
      '두 번째 반가산기의 sum이 최종 합입니다.',
      '올림은 두 반가산기 중 어느 하나에서라도 생기면 1입니다 (둘 다 생기는 경우는 없습니다).',
      'HA1(a, b); HA2(HA1.sum, cin) → sum; OR(HA1.carry, HA2.carry) → cout.',
    ],
  },
  {
    kind: 'circuit',
    id: 'ch2.add2',
    chapter: 2,
    title: '덧셈기를 이어 두 자리 더하기',
    depth: 'beginner',
    minutes: 5,
    goal: '두 자리 수 a(a1 a0)와 b(b1 b0)를 더해 s1 s0과 마지막 올림 c2를 내세요. 아랫자리의 올림을 윗자리에 넣어 주면 됩니다. 같은 방법으로 16개를 이은 것이 CPU의 덧셈기입니다.',
    spec: {
      inputs: ['a0', 'b0', 'a1', 'b1'],
      outputs: ['s0', 's1', 'c2'],
      fn: ([a0, b0, a1, b1]) => {
        const s = a0 + 2 * a1 + b0 + 2 * b1;
        return [s & 1, (s >> 1) & 1, s >> 2];
      },
      allowed: ['fa', 'ha', ...ADD_PARTS],
    },
    palette: ['fa', 'ha', ...ADD_PARTS],
    link: { text: '올림이 16자리를 지나가는 모습', href: '#/alu' },
    start: circuit(['a0', 'b0', 'a1', 'b1'], ['s0', 's1', 'c2']),
    solution: circuit(
      ['a0', 'b0', 'a1', 'b1'],
      ['s0', 's1', 'c2'],
      [P('h0', 'ha', 220, 50), P('f1', 'fa', 390, 200)],
      [
        W(T('a0'), 0, 'h0', 0),
        W(T('b0'), 0, 'h0', 1),
        W(T('a1'), 0, 'f1', 0),
        W(T('b1'), 0, 'f1', 1),
        W('h0', 1, 'f1', 2),
        W('h0', 0, O('s0'), 0),
        W('f1', 0, O('s1'), 0),
        W('f1', 1, O('c2'), 0),
      ],
    ),
    hints: [
      '종이에 두 자리 수를 더하듯이 하세요. 먼저 아랫자리(a0, b0), 그다음 윗자리(a1, b1).',
      '아랫자리에는 더 아래에서 올라오는 올림이 없으니 반가산기면 됩니다.',
      '윗자리는 a1, b1과 아랫자리의 올림까지 세 비트를 더합니다. 그래서 전가산기입니다.',
      '반가산기의 carry를 전가산기의 cin에 이으세요. 이 선이 자리올림이 지나가는 길입니다.',
      'HA(a0, b0) → s0, carry; FA(a1, b1, carry) → s1, cout; cout → c2.',
    ],
  },
  {
    kind: 'circuit',
    id: 'ch2.mux',
    chapter: 2,
    title: '멀티플렉서',
    depth: 'standard',
    minutes: 5,
    goal: 'sel이 0이면 a를, 1이면 b를 y로 내보내는 멀티플렉서를 만드세요. ALU는 이것으로 여러 연산의 결과 중 하나를 고릅니다.',
    spec: { inputs: ['a', 'b', 'sel'], outputs: ['y'], fn: ([a, b, s]) => [s ? b : a], allowed: GATES1 },
    palette: GATES1,
    provides: 'mux',
    start: circuit(['a', 'b', 'sel'], ['y'], [], [], 600),
    solution: circuit(
      ['a', 'b', 'sel'],
      ['y'],
      [P('n1', 'not', 160, 168), P('g2', 'and', 300, 20), P('g3', 'and', 300, 130), P('g4', 'or', 450, 76)],
      [
        W(T('sel'), 0, 'n1', 0),
        W(T('a'), 0, 'g2', 0),
        W('n1', 0, 'g2', 1),
        W(T('b'), 0, 'g3', 0),
        W(T('sel'), 0, 'g3', 1),
        W('g2', 0, 'g4', 0),
        W('g3', 0, 'g4', 1),
        W('g4', 0, O('y'), 0),
      ],
      600,
    ),
    hints: [
      'AND는 문처럼 쓸 수 있습니다: AND(x, 1) = x, AND(x, 0) = 0.',
      'a는 sel=0일 때만 통과해야 하고, b는 sel=1일 때만 통과해야 합니다.',
      'a의 문은 NOT sel로, b의 문은 sel로 여닫습니다.',
      '두 문 중 열린 쪽 하나만 값을 내므로, 두 출력을 OR로 합치면 됩니다.',
      'AND(a, NOT sel), AND(b, sel) → OR → y.',
    ],
  },
  {
    kind: 'circuit',
    id: 'ch2.add4',
    chapter: 2,
    title: '4비트 덧셈기',
    depth: 'advanced',
    minutes: 10,
    goal: '네 자리 수 a(a3a2a1a0)와 b(b3b2b1b0)를 더해 s3s2s1s0과 올림 c4를 내는 덧셈기를 만드세요. 256가지 경우를 모두 시험합니다.',
    spec: {
      inputs: ['a0', 'a1', 'a2', 'a3', 'b0', 'b1', 'b2', 'b3'],
      outputs: ['s0', 's1', 's2', 's3', 'c4'],
      fn: (x) => {
        const a = x[0] | (x[1] << 1) | (x[2] << 2) | (x[3] << 3);
        const b = x[4] | (x[5] << 1) | (x[6] << 2) | (x[7] << 3);
        const s = a + b;
        return [s & 1, (s >> 1) & 1, (s >> 2) & 1, (s >> 3) & 1, (s >> 4) & 1];
      },
      allowed: ['fa', 'ha', ...ADD_PARTS],
    },
    palette: ['fa', 'ha', ...ADD_PARTS],
    link: { text: '16비트 덧셈기가 자리올림을 전하는 모습', href: '#/alu' },
    start: circuit(['a0', 'a1', 'a2', 'a3', 'b0', 'b1', 'b2', 'b3'], ['s0', 's1', 's2', 's3', 'c4'], [], [], 640, 72),
    solution: circuit(
      ['a0', 'a1', 'a2', 'a3', 'b0', 'b1', 'b2', 'b3'],
      ['s0', 's1', 's2', 's3', 'c4'],
      [P('f0', 'ha', 260, 40), P('f1', 'fa', 400, 140), P('f2', 'fa', 260, 300), P('f3', 'fa', 400, 420)],
      [
        W(T('a0'), 0, 'f0', 0),
        W(T('b0'), 0, 'f0', 1),
        W(T('a1'), 0, 'f1', 0),
        W(T('b1'), 0, 'f1', 1),
        W('f0', 1, 'f1', 2),
        W(T('a2'), 0, 'f2', 0),
        W(T('b2'), 0, 'f2', 1),
        W('f1', 1, 'f2', 2),
        W(T('a3'), 0, 'f3', 0),
        W(T('b3'), 0, 'f3', 1),
        W('f2', 1, 'f3', 2),
        W('f0', 0, O('s0'), 0),
        W('f1', 0, O('s1'), 0),
        W('f2', 0, O('s2'), 0),
        W('f3', 0, O('s3'), 0),
        W('f3', 1, O('c4'), 0),
      ],
      640,
      72,
    ),
    hints: [
      '손으로 하는 덧셈처럼, 가장 낮은 자리부터 한 자리씩 더하고 올림을 다음 자리로 넘깁니다.',
      '자리마다 전가산기 하나를 씁니다. 가장 낮은 자리는 올라오는 값이 없으니 반가산기로도 됩니다.',
      'i번째 전가산기의 입력은 ai, bi, 그리고 i−1번째 가산기의 올림 출력입니다.',
      '마지막 자리의 올림 출력이 c4입니다.',
      'HA(a0,b0) → s0; FA(a1,b1,c) → s1; FA(a2,b2,c) → s2; FA(a3,b3,c) → s3, 마지막 c → c4.',
    ],
  },
];

// ── 3장: 기억하는 회로 ───────────────────────────────────────────

const ch3: Exercise[] = [
  {
    kind: 'circuit',
    id: 'ch3.sr',
    chapter: 3,
    title: 'SR 래치',
    depth: 'beginner',
    minutes: 6,
    goal: 'NAND 두 개로 1비트를 기억하는 회로를 만드세요. S̄를 잠깐 0으로 하면 Q가 1이 되고, R̄를 잠깐 0으로 하면 Q가 0이 되며, 둘 다 1이면 마지막 값을 그대로 기억해야 합니다.',
    spec: {
      inputs: ['S̄', 'R̄'],
      outputs: ['Q', 'Q̄'],
      seq: [
        { set: { 'S̄': 0, 'R̄': 1 }, expect: { Q: 1, 'Q̄': 0 }, note: '설정' },
        { set: { 'S̄': 1 }, expect: { Q: 1, 'Q̄': 0 }, note: '기억' },
        { set: { 'R̄': 0 }, expect: { Q: 0, 'Q̄': 1 }, note: '지움' },
        { set: { 'R̄': 1 }, expect: { Q: 0, 'Q̄': 1 }, note: '기억' },
        { set: { 'S̄': 0 }, expect: { Q: 1, 'Q̄': 0 }, note: '다시 설정' },
        { set: { 'S̄': 1 }, expect: { Q: 1, 'Q̄': 0 }, note: '기억' },
      ],
      allowed: ['nand'],
    },
    palette: ['nand'],
    provides: 'sr',
    link: { text: '레지스터 한 비트 = 이런 래치 몇 개', href: '#/cpu' },
    start: circuit(['S̄', 'R̄'], ['Q', 'Q̄'], [], [], 520, 120),
    solution: circuit(
      ['S̄', 'R̄'],
      ['Q', 'Q̄'],
      [P('n1', 'nand', 240, 40), P('n2', 'nand', 240, 150)],
      [W(T('S̄'), 0, 'n1', 0), W('n2', 0, 'n1', 1), W(T('R̄'), 0, 'n2', 1), W('n1', 0, 'n2', 0), W('n1', 0, O('Q'), 0), W('n2', 0, O('Q̄'), 0)],
      520,
      120,
    ),
    hints: [
      '지금까지의 회로는 출력이 입력만으로 정해졌습니다. 기억하려면 출력이 다시 입력으로 돌아와야 합니다 (되먹임).',
      'NAND 두 개를 놓고, 각자의 출력을 상대의 입력 하나에 이어 보세요 (엇갈려 잇기).',
      '남은 입력 하나씩에 S̄와 R̄를 연결합니다. S̄가 들어간 NAND의 출력이 Q입니다.',
      'S̄=0이면 그 NAND의 출력은 무조건 1이 됩니다. 그 1이 다른 NAND로 가서 Q̄를 0으로 만들고, 그 0이 돌아와 Q를 1로 붙잡습니다.',
      'Q = NAND(S̄, Q̄), Q̄ = NAND(R̄, Q).',
    ],
  },
  {
    kind: 'circuit',
    id: 'ch3.reg2',
    chapter: 3,
    title: '두 비트 레지스터',
    depth: 'beginner',
    minutes: 4,
    goal: 'CLK가 0에서 1로 오르는 순간 D1과 D0을 함께 저장하는 2비트 레지스터를 만드세요. D 플립플롭(DFF) 부품을 씁니다. CPU의 레지스터는 이것이 16비트일 뿐입니다.',
    spec: {
      inputs: ['D0', 'D1', 'CLK'],
      outputs: ['Q0', 'Q1'],
      seq: [
        { set: { D0: 1, D1: 0 }, note: '저장할 값을 준비' },
        { set: { CLK: 1 }, expect: { Q0: 1, Q1: 0 }, note: '오르는 순간 두 비트를 함께 저장' },
        { set: { D0: 0, D1: 1 }, expect: { Q0: 1, Q1: 0 }, note: 'CLK=1인 동안 D가 바뀌어도 그대로' },
        { set: { CLK: 0 }, expect: { Q0: 1, Q1: 0 }, note: '내려갈 때도 그대로' },
        { set: { CLK: 1 }, expect: { Q0: 0, Q1: 1 }, note: '다시 오르는 순간 새 값' },
        { set: { CLK: 0 }, expect: { Q0: 0, Q1: 1 }, note: '유지' },
        { set: { D0: 1 }, expect: { Q0: 0, Q1: 1 }, note: 'CLK=0인 동안 D가 바뀌어도 그대로' },
        { set: { CLK: 1 }, expect: { Q0: 1, Q1: 1 }, note: '오르는 순간 저장' },
      ],
      allowed: ['dff', 'dlatch', ...GATES1],
    },
    palette: ['dff', 'dlatch', ...GATES1],
    link: { text: 'CPU 레지스터 R0–R7 (각 16비트)', href: '#/cpu' },
    start: circuit(['D0', 'D1', 'CLK'], ['Q0', 'Q1']),
    solution: circuit(
      ['D0', 'D1', 'CLK'],
      ['Q0', 'Q1'],
      [P('f0', 'dff', 300, 40), P('f1', 'dff', 300, 160)],
      [W(T('D0'), 0, 'f0', 0), W(T('CLK'), 0, 'f0', 1), W(T('D1'), 0, 'f1', 0), W(T('CLK'), 0, 'f1', 1), W('f0', 0, O('Q0'), 0), W('f1', 0, O('Q1'), 0)],
    ),
    hints: [
      '플립플롭 하나가 한 비트를 기억합니다. 두 비트를 기억하려면 몇 개가 필요할까요?',
      '플립플롭의 D에는 저장할 비트를, CLK에는 클록을 넣습니다.',
      '두 비트가 같은 순간에 저장되어야 하므로 같은 CLK를 두 플립플롭에 모두 이으세요.',
      'D 래치를 쓰면 CLK=1인 동안 값이 계속 따라 바뀌어 셋째 단계에서 틀립니다. DFF를 쓰세요.',
      'DFF(D0, CLK) → Q0; DFF(D1, CLK) → Q1.',
    ],
  },
  {
    kind: 'ram',
    id: 'ch3.ram',
    chapter: 3,
    title: '주소로 쓰고 읽기',
    depth: 'beginner',
    minutes: 4,
    goal: '8칸 × 4비트 메모리입니다. 5번 칸(주소 101)에 1010을 쓰고, 2번 칸(주소 010)에 0110을 쓴 다음, 주소를 다시 5번으로 돌려 1010을 읽으세요. 다른 칸은 건드리지 않습니다.',
    cells: { 5: 0b1010, 2: 0b0110 },
    read: 5,
    link: { text: '64K 워드 메모리 전체 보기', href: '#/memory' },
    hints: [
      '쓰기에는 세 가지가 필요합니다: 어디에(주소), 무엇을(데이터), 지금 쓴다(WE).',
      '주소와 데이터를 맞추고 WE를 1로 한 뒤 "클록 한 번"을 누르면 그 칸에만 저장됩니다.',
      '두 번째 값을 쓰기 전에 주소와 데이터를 모두 바꾸세요. 주소를 바꾸지 않으면 같은 칸을 덮어씁니다.',
      '읽을 때는 클록이 필요 없습니다. 주소만 맞추면 그 칸의 값이 바로 출력에 나옵니다. WE는 0으로 돌려 두면 안전합니다.',
      '주소 101, 데이터 1010, WE 1, 클록 → 주소 010, 데이터 0110, 클록 → WE 0, 주소 101.',
    ],
  },
  {
    kind: 'circuit',
    id: 'ch3.dlatch',
    chapter: 3,
    title: 'D 래치',
    depth: 'standard',
    minutes: 7,
    goal: 'EN이 1인 동안 Q가 D를 따라가고, EN이 0이 되면 그 순간의 값을 붙잡는 D 래치를 만드세요.',
    spec: {
      inputs: ['D', 'EN'],
      outputs: ['Q', 'Q̄'],
      seq: [
        { set: { EN: 1, D: 1 }, expect: { Q: 1, 'Q̄': 0 }, note: '열림: 따라감' },
        { set: { D: 0 }, expect: { Q: 0, 'Q̄': 1 }, note: '열림: 따라감' },
        { set: { D: 1 }, expect: { Q: 1, 'Q̄': 0 }, note: '열림: 따라감' },
        { set: { EN: 0 }, expect: { Q: 1, 'Q̄': 0 }, note: '닫힘' },
        { set: { D: 0 }, expect: { Q: 1, 'Q̄': 0 }, note: '닫힌 동안 D가 바뀜' },
        { set: { EN: 1 }, expect: { Q: 0, 'Q̄': 1 }, note: '다시 열림' },
        { set: { EN: 0 }, expect: { Q: 0, 'Q̄': 1 }, note: '닫힘' },
        { set: { D: 1 }, expect: { Q: 0, 'Q̄': 1 }, note: '닫힌 동안 D가 바뀜' },
      ],
      allowed: ['sr', ...GATES1],
    },
    palette: ['sr', ...GATES1],
    provides: 'dlatch',
    start: circuit(['D', 'EN'], ['Q', 'Q̄'], [], [], 600, 120),
    solution: circuit(
      ['D', 'EN'],
      ['Q', 'Q̄'],
      [P('n1', 'not', 150, 0), P('g2', 'nand', 290, 20), P('g3', 'nand', 290, 130), P('s4', 'sr', 430, 60)],
      [
        W(T('D'), 0, 'n1', 0),
        W(T('D'), 0, 'g2', 0),
        W(T('EN'), 0, 'g2', 1),
        W('n1', 0, 'g3', 0),
        W(T('EN'), 0, 'g3', 1),
        W('g2', 0, 's4', 0),
        W('g3', 0, 's4', 1),
        W('s4', 0, O('Q'), 0),
        W('s4', 1, O('Q̄'), 0),
      ],
      600,
      120,
    ),
    hints: [
      'SR 래치를 그대로 쓰되, S̄와 R̄를 D와 EN으로 만들어 주면 됩니다.',
      'EN=0이면 S̄와 R̄가 모두 1이어야 합니다 (기억). NAND(x, 0)은 언제나 1입니다.',
      'EN=1이고 D=1이면 S̄만 0이 되어야 하고, EN=1이고 D=0이면 R̄만 0이 되어야 합니다.',
      'S̄ = NAND(D, EN), R̄ = NAND(NOT D, EN).',
      'NOT(D); NAND(D, EN) → SR의 S̄; NAND(NOT D, EN) → SR의 R̄; SR의 Q, Q̄ → 램프.',
    ],
  },
  {
    kind: 'circuit',
    id: 'ch3.cell',
    chapter: 3,
    title: '두 칸짜리 메모리 만들기',
    depth: 'standard',
    minutes: 9,
    goal: '1비트 칸 두 개로 된 메모리를 만드세요. A가 주소(0번 칸 또는 1번 칸), D가 쓸 값, WE가 쓰기입니다. WE=1인 동안 A가 고른 칸에만 D가 들어가고, Q에는 언제나 A가 고른 칸의 값이 나옵니다.',
    spec: {
      inputs: ['A', 'D', 'WE'],
      outputs: ['Q'],
      seq: [
        { set: { A: 0, D: 1, WE: 0 }, note: '0번 칸을 고르고 값을 준비' },
        { set: { WE: 1 }, expect: { Q: 1 }, note: '0번 칸에 1 쓰기' },
        { set: { WE: 0 }, expect: { Q: 1 }, note: '쓰기 끝' },
        { set: { A: 1, D: 0 }, note: '1번 칸을 고르고 값을 준비' },
        { set: { WE: 1 }, expect: { Q: 0 }, note: '1번 칸에 0 쓰기' },
        { set: { WE: 0 }, expect: { Q: 0 }, note: '쓰기 끝' },
        { set: { A: 0 }, expect: { Q: 1 }, note: '0번 칸을 읽으면 앞에 쓴 1' },
        { set: { D: 0 }, expect: { Q: 1 }, note: 'WE=0이면 D가 바뀌어도 그대로' },
        { set: { A: 1, D: 1 }, expect: { Q: 0 }, note: '1번 칸을 읽으면 0' },
        { set: { WE: 1 }, expect: { Q: 1 }, note: '1번 칸에 1 쓰기' },
        { set: { WE: 0 }, expect: { Q: 1 }, note: '쓰기 끝' },
        { set: { A: 0, D: 0 }, expect: { Q: 1 }, note: '0번 칸은 그대로 1' },
        { set: { WE: 1 }, expect: { Q: 0 }, note: '0번 칸에 0 쓰기' },
        { set: { WE: 0 }, expect: { Q: 0 }, note: '쓰기 끝' },
        { set: { A: 1 }, expect: { Q: 1 }, note: '1번 칸은 그대로 1' },
      ],
      allowed: ['dlatch', 'mux', ...GATES1],
    },
    palette: ['dlatch', 'mux', ...GATES1],
    link: { text: '메모리 탐색기', href: '#/memory' },
    start: circuit(['A', 'D', 'WE'], ['Q'], [], [], 720),
    solution: circuit(
      ['A', 'D', 'WE'],
      ['Q'],
      [P('n0', 'not', 160, 0), P('e0', 'and', 280, 20), P('e1', 'and', 280, 200), P('c0', 'dlatch', 420, 20), P('c1', 'dlatch', 420, 180), P('m', 'mux', 580, 90)],
      [
        W(T('A'), 0, 'n0', 0),
        W('n0', 0, 'e0', 0),
        W(T('WE'), 0, 'e0', 1),
        W(T('A'), 0, 'e1', 0),
        W(T('WE'), 0, 'e1', 1),
        W(T('D'), 0, 'c0', 0),
        W('e0', 0, 'c0', 1),
        W(T('D'), 0, 'c1', 0),
        W('e1', 0, 'c1', 1),
        W('c0', 0, 'm', 0),
        W('c1', 0, 'm', 1),
        W(T('A'), 0, 'm', 2),
        W('m', 0, O('Q'), 0),
      ],
      720,
    ),
    hints: [
      '일이 두 가지입니다. 쓸 때는 고른 칸의 문만 열고, 읽을 때는 고른 칸의 출력만 내보냅니다.',
      '칸 하나는 D 래치 하나입니다. D는 두 칸에 모두 이어도 됩니다. EN이 1인 칸만 받아들이니까요.',
      '0번 칸의 EN은 "WE이고 A가 0", 1번 칸의 EN은 "WE이고 A가 1"입니다. 작은 디코더입니다.',
      '읽기는 멀티플렉서입니다: A가 0이면 0번 칸, 1이면 1번 칸의 Q를 내보냅니다.',
      'EN0 = AND(NOT A, WE), EN1 = AND(A, WE); D 래치 둘; MUX(a=Q0, b=Q1, sel=A) → Q.',
    ],
  },
  {
    kind: 'circuit',
    id: 'ch3.reg',
    chapter: 3,
    title: '레지스터 한 비트',
    depth: 'advanced',
    minutes: 12,
    goal: 'CLK가 0에서 1로 오르는 순간에만, 그리고 LOAD가 1일 때만 D를 저장하는 레지스터 한 비트를 만드세요. CLK는 스위치로 직접 올리고 내립니다. D 플립플롭 부품은 없습니다. D 래치 두 개로 만드세요.',
    spec: {
      inputs: ['D', 'LOAD', 'CLK'],
      outputs: ['Q'],
      seq: [
        { set: { D: 1, LOAD: 1 }, note: '준비' },
        { set: { CLK: 1 }, expect: { Q: 1 }, note: '오르는 순간 저장' },
        { set: { D: 0 }, expect: { Q: 1 }, note: 'CLK=1인 동안 D가 바뀌어도 그대로' },
        { set: { CLK: 0 }, expect: { Q: 1 }, note: '유지' },
        { set: { CLK: 1 }, expect: { Q: 0 }, note: '오르는 순간 저장' },
        { set: { CLK: 0 }, expect: { Q: 0 }, note: '유지' },
        { set: { LOAD: 0 }, expect: { Q: 0 }, note: 'LOAD를 끔' },
        { set: { D: 1 }, expect: { Q: 0 }, note: '유지' },
        { set: { CLK: 1 }, expect: { Q: 0 }, note: 'LOAD=0: 저장하지 않음' },
        { set: { CLK: 0 }, expect: { Q: 0 }, note: '유지' },
        { set: { LOAD: 1 }, expect: { Q: 0 }, note: 'LOAD를 켬' },
        { set: { CLK: 1 }, expect: { Q: 1 }, note: '오르는 순간 저장' },
        { set: { D: 0 }, expect: { Q: 1 }, note: 'CLK=1인 동안 D가 바뀌어도 그대로' },
        { set: { CLK: 0 }, expect: { Q: 1 }, note: '유지' },
      ],
      allowed: ['dlatch', 'mux', 'sr', ...GATES1],
    },
    palette: ['dlatch', 'mux', 'sr', ...GATES1],
    link: { text: 'CPU 레지스터 R0–R7 (각 16비트)', href: '#/cpu' },
    start: circuit(['D', 'LOAD', 'CLK'], ['Q'], [], [], 720),
    solution: circuit(
      ['D', 'LOAD', 'CLK'],
      ['Q'],
      [P('m1', 'mux', 170, 10), P('n2', 'not', 300, 200), P('l3', 'dlatch', 420, 10), P('l4', 'dlatch', 570, 90)],
      [
        W('l4', 0, 'm1', 0),
        W(T('D'), 0, 'm1', 1),
        W(T('LOAD'), 0, 'm1', 2),
        W(T('CLK'), 0, 'n2', 0),
        W('m1', 0, 'l3', 0),
        W('n2', 0, 'l3', 1),
        W('l3', 0, 'l4', 0),
        W(T('CLK'), 0, 'l4', 1),
        W('l4', 0, O('Q'), 0),
      ],
      720,
    ),
    hints: [
      '래치 하나는 EN=1인 동안 계속 따라가므로 "오르는 순간"을 잡지 못합니다. 문 두 개를 번갈아 여닫으면 됩니다 (주-종 구조).',
      '첫 래치(주)는 CLK=0일 때 열려 D를 받아 두고, 둘째 래치(종)는 CLK=1일 때 열려 주의 값을 내보냅니다.',
      '주의 EN에는 NOT CLK를, 종의 EN에는 CLK를 넣습니다. CLK가 오르는 순간 주가 닫히고 종이 열립니다.',
      'LOAD=0일 때는 지금 값을 다시 저장하면 됩니다. 멀티플렉서로 D와 Q 중 하나를 골라 주의 입력에 넣으세요.',
      'MUX(a=Q, b=D, sel=LOAD) → 주 래치 D; 주 EN = NOT CLK; 주 Q → 종 래치 D; 종 EN = CLK; 종 Q → Q (그리고 MUX의 a로 되돌림).',
    ],
  },
];

// ── 4장: CPU (제어 장치가 되어 보기) ─────────────────────────────

/** 함정 카드로 쓸 실제 마이크로 연산을 명령에서 꺼낸다. */
const opOf = (word: number, rtl: string): MicroOp => {
  const op = executeSeq(word).find((o) => o.rtl === rtl);
  if (!op) throw new Error(`no micro-op '${rtl}' in ${word.toString(16)}`);
  return op;
};

/** 정답 카드와 함정 카드를 정해진 순서로 섞는다 (매번 같은 배치). */
function deal(correct: MicroOp[], decoys: MicroOp[], order: number[]): { cards: MicroOp[]; solution: number[] } {
  const all = [...correct, ...decoys];
  const cards = order.map((i) => all[i]);
  const solution = correct.map((op) => cards.indexOf(op));
  return { cards, solution };
}

/** 명령 한 줄을 실제 어셈블러로 인코딩한다. */
const enc = (line: string): number => {
  const a = assemble(line + '\n', { origin: 0 });
  if (!a.ok) throw new Error(line + ': ' + a.errors[0]?.message);
  return a.memory.get(0)!;
};
const W_ADD = enc('ADD R0, R1');
const W_SUB = enc('SUB R0, R1');
const W_LD = enc('LD R2, [R1]');
const W_ST = enc('ST [R1], R2');
const W_PUSH = enc('PUSH R3');
const W_POP = enc('POP R4');

const addDeal = deal([...FETCH, ...executeSeq(W_ADD)], [opOf(W_SUB, executeSeq(W_SUB)[0].rtl), opOf(W_LD, 'Rd ← MDR')], [3, 1, 5, 0, 4, 2]);
const ldDeal = deal([...FETCH, ...executeSeq(W_LD)], [opOf(W_ST, 'M[MAR] ← MDR'), opOf(W_PUSH, 'MAR ← SP − 1'), opOf(W_ADD, executeSeq(W_ADD)[0].rtl)], [5, 2, 6, 0, 4, 8, 1, 3, 7]);
const pushDeal = deal([...FETCH, ...executeSeq(W_PUSH)], [opOf(W_POP, 'MAR ← SP'), opOf(W_POP, 'SP ← SP + 1'), opOf(W_LD, 'MDR ← M[MAR]')], [4, 9, 1, 6, 3, 8, 0, 5, 2, 7]);

const ch4: Exercise[] = [
  {
    kind: 'micro',
    id: 'ch4.add',
    chapter: 4,
    title: 'ADD R0, R1을 실행하는 순서',
    depth: 'beginner',
    minutes: 5,
    goal: '여러분이 제어 장치입니다. 카드 상자에서 마이크로 연산을 골라 ADD R0, R1을 실행하는 순서대로 놓으세요. 한 장이 한 클록입니다. 필요 없는 카드도 섞여 있습니다.',
    asm: 'ADD R0, R1',
    words: [W_ADD],
    ...addDeal,
    setups: [
      { words: [W_ADD], regs: { 0: 13, 1: 7 } },
      { words: [W_ADD], regs: { 0: 0xffff, 1: 1 } },
    ],
    link: { text: 'CPU 관측실에서 실제 순서 보기', href: '#/cpu' },
    hints: [
      '모든 명령은 같은 방식으로 시작합니다: 메모리에서 명령을 가져와(인출) 해독합니다.',
      '명령은 PC가 가리키는 주소에 있습니다. 메모리를 읽으려면 먼저 주소를 MAR에 넣어야 합니다.',
      '인출은 세 클록입니다: MAR ← PC, MDR ← M[MAR] (그동안 PC는 다음 명령으로), IR ← MDR.',
      'IR에 명령이 들어간 뒤에야 Rd, Rs가 어느 레지스터인지 정해집니다. 그다음에 덧셈을 합니다.',
      'MAR ← PC → MDR ← M[MAR]; PC ← PC + 1 → IR ← MDR → Rd ← Rd + Rs; flags. 나머지 두 장은 쓰지 않습니다.',
    ],
  },
  {
    kind: 'words',
    id: 'ch4.words',
    chapter: 4,
    title: '명령을 워드로 직접 적기',
    depth: 'beginner',
    minutes: 5,
    goal: '25 + 17을 계산해 R0에 넣고 멈추는 프로그램을 16진수 워드로 적으세요. 0410번지부터 차례로 메모리에 들어가고, CPU가 한 클록씩 실행합니다. 25를 R0에 넣는 첫 명령은 적어 두었습니다.',
    start: '2000 0019\n',
    table: [
      ['2000 n', 'MOV R0, n', 'R0에 수 n을 넣음 (n은 다음 워드)'],
      ['2200 n', 'MOV R1, n', 'R1에 수 n을 넣음 (n은 다음 워드)'],
      ['1041', 'ADD R0, R1', 'R0 ← R0 + R1'],
      ['1043', 'SUB R0, R1', 'R0 ← R0 − R1'],
      ['0001', 'HALT', '멈춤'],
    ],
    tests: [{ regs: {}, r0: 42 }],
    require: [{ kind: 'alu', name: 'ADD' }],
    solution: '2000 0019\n2200 0011\n1041\n0001\n',
    link: { text: 'CPU 관측실에서 같은 일을 신호로 보기', href: '#/cpu' },
    hints: [
      '할 일은 네 가지입니다: R0에 25 넣기, R1에 17 넣기, 더하기, 멈추기. 첫째는 이미 적혀 있습니다.',
      '17을 16진수로 바꾸세요. 16이 한 번 들어가고 1이 남습니다: 0011.',
      'MOV R1, n은 워드 두 개입니다. 2200 다음에 수를 적습니다.',
      '마지막에 HALT(0001)가 없으면 CPU는 그 뒤의 빈 메모리를 계속 실행합니다.',
      '2000 0019 / 2200 0011 / 1041 / 0001.',
    ],
  },
  {
    kind: 'words',
    id: 'ch4.branch',
    chapter: 4,
    title: '같으면 건너뛰기',
    depth: 'beginner',
    minutes: 6,
    goal: 'R0과 R1이 같으면 R0을 1로, 다르면 0으로 만드는 프로그램입니다. 조건 점프 자리(0411, 0412번지)가 비어 있습니다. 비교 결과가 "같다"이면 0416번지로 뛰도록 두 워드를 채우세요.',
    start: '104B        ; 0410  CMP R0, R1   (빼 보고 플래그만 남김)\n0000 0000   ; 0411  여기에 조건 점프\n2000 0000   ; 0413  MOV R0, 0    (다를 때 오는 곳)\n0001        ; 0415  HALT\n2000 0001   ; 0416  MOV R0, 1    (같을 때 오는 곳)\n0001        ; 0418  HALT\n',
    table: [
      ['6000 n', 'JMP n', '언제나 n번지로 (PC ← n)'],
      ['6001 n', 'JZ n', 'Z 플래그가 1이면 (같으면) n번지로'],
      ['6002 n', 'JNZ n', 'Z 플래그가 0이면 (다르면) n번지로'],
    ],
    tests: [
      { regs: { 0: 5, 1: 5 }, r0: 1 },
      { regs: { 0: 5, 1: 7 }, r0: 0 },
      { regs: { 0: 7, 1: 5 }, r0: 0 },
      { regs: { 0: -1, 1: -1 }, r0: 1 },
    ],
    require: [{ kind: 'jmp', name: '점프' }],
    solution: '104B        ; 0410  CMP R0, R1\n6001 0416   ; 0411  JZ 0416\n2000 0000   ; 0413  MOV R0, 0\n0001        ; 0415  HALT\n2000 0001   ; 0416  MOV R0, 1\n0001        ; 0418  HALT\n',
    link: { text: 'CPU 관측실: 플래그와 PC', href: '#/cpu' },
    hints: [
      '점프는 PC를 바꾸는 명령입니다. 조건 점프는 플래그를 보고 바꿀지 말지를 정합니다.',
      'CMP R0, R1은 R0 − R1을 계산해 봅니다. 두 수가 같으면 결과가 0이라 Z 플래그가 1이 됩니다.',
      '"Z가 1이면 점프"는 표의 JZ, 워드로는 6001입니다.',
      '둘째 워드는 갈 곳의 주소입니다. MOV R0, 1이 있는 곳은 0416입니다.',
      '0000 0000을 6001 0416으로 바꾸세요.',
    ],
  },
  {
    kind: 'micro',
    id: 'ch4.ld',
    chapter: 4,
    title: 'LD R2, [R1]: 메모리에서 읽기',
    depth: 'standard',
    minutes: 6,
    goal: 'R1이 가리키는 메모리의 값을 R2에 읽어 오는 LD R2, [R1]을 실행하는 순서를 만드세요.',
    asm: 'LD R2, [R1]',
    words: [W_LD],
    ...ldDeal,
    setups: [
      { words: [W_LD], regs: { 1: 0x2000 }, mem: { addr: 0x2000, words: [1234] } },
      { words: [W_LD], regs: { 1: 0x2345, 2: 99 }, mem: { addr: 0x2345, words: [0xbeef] } },
    ],
    hints: [
      '인출 세 클록은 ADD와 똑같습니다.',
      '메모리를 읽으려면 주소가 MAR에 있어야 합니다. 이번 주소는 R1(Rs)에 있습니다.',
      '읽은 값은 MDR로 들어옵니다. 레지스터에 바로 들어가지 않습니다.',
      '마지막으로 MDR의 값을 Rd(R2)에 옮깁니다.',
      '인출 3장 → MAR ← Rs → MDR ← M[MAR] → Rd ← MDR.',
    ],
  },
  {
    kind: 'micro',
    id: 'ch4.push',
    chapter: 4,
    title: 'PUSH R3: 스택에 넣기',
    depth: 'advanced',
    minutes: 8,
    goal: 'R3을 스택에 넣는 PUSH R3을 실행하는 순서를 만드세요. 스택은 SP가 가리키며 아래(작은 주소)로 자랍니다.',
    asm: 'PUSH R3',
    words: [W_PUSH],
    ...pushDeal,
    setups: [
      { words: [W_PUSH], regs: { 3: 0x1234, 7: 0x3000 } },
      { words: [W_PUSH], regs: { 3: 42, 7: 0x2000 } },
    ],
    hints: [
      'PUSH는 두 가지를 합니다: SP를 하나 줄이고, 줄인 주소에 값을 씁니다.',
      '쓸 주소(SP − 1)는 MAR에, 쓸 값(R3)은 MDR에 있어야 메모리에 쓸 수 있습니다.',
      'SP는 메모리 쓰기가 끝난 뒤에 바꿉니다. 그래야 쓰기가 실패했을 때 SP가 망가지지 않습니다.',
      'SP의 새 값은 이미 MAR에 들어 있습니다 (SP − 1).',
      '인출 3장 → MAR ← SP − 1 → MDR ← Rd → M[MAR] ← MDR → SP ← MAR.',
    ],
  },
];

// ── 5장: 기계어와 어셈블리 ───────────────────────────────────────

const ch5: Exercise[] = [
  {
    kind: 'asm',
    id: 'ch5.sum3',
    chapter: 5,
    title: '세 수의 합',
    depth: 'beginner',
    minutes: 5,
    goal: 'R1, R2, R3에 수가 들어 있습니다. 세 수의 합을 R0에 넣고 HALT 하는 프로그램을 쓰세요.',
    start: '; R1, R2, R3의 합을 R0에 넣고 멈춥니다.\n\n\n    HALT\n',
    tests: [
      { regs: { 1: 3, 2: 4, 3: 5 }, r0: 12 },
      { regs: { 1: 100, 2: -1, 3: 0 }, r0: 99 },
      { regs: { 1: 0, 2: 0, 3: 0 }, r0: 0 },
      { regs: { 1: 0x7fff, 2: 1, 3: 0 }, r0: 0x8000 },
    ],
    solution: '; R1, R2, R3의 합을 R0에 넣고 멈춥니다.\n    MOV R0, R1\n    ADD R0, R2\n    ADD R0, R3\n    HALT\n',
    link: { text: 'ISA 표 (명령과 인코딩)', href: '#/ide' },
    hints: [
      '명령 하나는 레지스터 두 개를 다룹니다: ADD Rd, Rs는 Rd ← Rd + Rs입니다.',
      '결과는 R0에 있어야 합니다. 먼저 R0을 R1과 같게 만들고 시작하면 편합니다.',
      'MOV R0, R1은 R0 ← R1입니다.',
      'MOV 하나와 ADD 두 개, 그리고 HALT면 됩니다.',
      'MOV R0, R1 / ADD R0, R2 / ADD R0, R3 / HALT.',
    ],
  },
  {
    kind: 'asm',
    id: 'ch5.max',
    chapter: 5,
    title: '둘 중 큰 수',
    depth: 'beginner',
    minutes: 6,
    goal: 'R1과 R2 중 큰 수를 R0에 넣고 HALT 하세요. 조건에 따라 다른 결과를 내려면 비교(CMP)와 조건 점프가 필요합니다.',
    start: '; R0 = R1과 R2 중 큰 수\n    MOV R0, R1\n\n\ndone:\n    HALT\n',
    tests: [
      { regs: { 1: 3, 2: 9 }, r0: 9 },
      { regs: { 1: 9, 2: 3 }, r0: 9 },
      { regs: { 1: 4, 2: 4 }, r0: 4 },
      { regs: { 1: -5, 2: 2 }, r0: 2 },
      { regs: { 1: -5, 2: -8 }, r0: -5 },
    ],
    solution: '; R0 = R1과 R2 중 큰 수\n    MOV R0, R1\n    CMP R1, R2\n    JGE done\n    MOV R0, R2\ndone:\n    HALT\n',
    link: { text: 'IDE에서 한 명령씩 따라가 보기', href: '#/ide' },
    hints: [
      '일단 R1이 크다고 치고 R0에 R1을 넣어 두었습니다. 틀렸을 때만 고치면 됩니다.',
      'CMP R1, R2는 R1 − R2를 계산해 플래그만 남깁니다.',
      'JGE done은 앞의 비교에서 왼쪽이 크거나 같으면 done으로 뜁니다 (부호 있는 비교).',
      '뛰지 않고 내려왔다면 R2가 더 큰 것입니다. 그때 MOV R0, R2를 하세요.',
      'CMP R1, R2 / JGE done / MOV R0, R2 를 done: 앞에 넣으세요.',
    ],
  },
  {
    kind: 'asm',
    id: 'ch5.store',
    chapter: 5,
    title: '메모리에 저장하고 다시 읽기',
    depth: 'beginner',
    minutes: 6,
    goal: 'R1을 메모리 3000번지에, R2를 3001번지에 저장하세요. 그다음 두 칸을 다시 읽어 더한 값을 R0에 넣고 HALT 하세요.',
    start: '; [3000] = R1,  [3001] = R2,  R0 = 두 칸의 합\n\n\n    HALT\n',
    tests: [
      { regs: { 1: 13, 2: 7 }, r0: 20, memOut: { addr: 0x3000, words: [13, 7] } },
      { regs: { 1: -4, 2: 100 }, r0: 96, memOut: { addr: 0x3000, words: [-4, 100] } },
      { regs: { 1: 0, 2: 0 }, r0: 0, memOut: { addr: 0x3000, words: [0, 0] } },
    ],
    require: [
      { kind: 'st', name: 'ST' },
      { kind: 'ld', name: 'LD' },
    ],
    solution: '; [3000] = R1,  [3001] = R2,  R0 = 두 칸의 합\n    ST [0x3000], R1\n    ST [0x3001], R2\n    LD R0, [0x3000]\n    LD R3, [0x3001]\n    ADD R0, R3\n    HALT\n',
    link: { text: '메모리 3000번지', href: '#/memory?addr=3000' },
    hints: [
      '레지스터에서 메모리로는 ST, 메모리에서 레지스터로는 LD입니다. 3장에서 주소를 맞추고 읽고 쓰던 일을 명령으로 합니다.',
      '대괄호가 "이 주소의 칸"이라는 뜻입니다: ST [0x3000], R1은 3000번지에 R1을 씁니다.',
      'LD R0, [0x3000]은 3000번지를 R0에 읽어 옵니다. 둘째 칸은 다른 레지스터(R3)로 읽으세요.',
      'ADD는 레지스터끼리만 더합니다. 그래서 먼저 두 칸을 레지스터로 읽어야 합니다.',
      'ST [0x3000], R1 / ST [0x3001], R2 / LD R0, [0x3000] / LD R3, [0x3001] / ADD R0, R3.',
    ],
  },
  {
    kind: 'asm',
    id: 'ch5.loop',
    chapter: 5,
    title: '1부터 n까지 더하기',
    depth: 'standard',
    minutes: 8,
    goal: 'R1에 0 이상의 수 n이 들어 있습니다. 1 + 2 + … + n을 R0에 넣고 HALT 하세요. 반복은 비교와 점프로 만듭니다.',
    start: '; R0 = 1 + 2 + ... + R1\n    MOV R0, 0\n\n\n    HALT\n',
    tests: [
      { regs: { 1: 0 }, r0: 0 },
      { regs: { 1: 1 }, r0: 1 },
      { regs: { 1: 10 }, r0: 55 },
      { regs: { 1: 100 }, r0: 5050 },
      { regs: { 1: 255 }, r0: 32640 },
    ],
    solution: '; R0 = 1 + 2 + ... + R1\n    MOV R0, 0\nloop:\n    CMP R1, 0\n    JZ done\n    ADD R0, R1\n    SUB R1, 1\n    JMP loop\ndone:\n    HALT\n',
    hints: [
      '반복은 "레이블로 점프해 되돌아가기"입니다. 줄 맨 앞에 loop: 처럼 쓰면 그 주소에 이름이 붙습니다.',
      '거꾸로 세면 쉽습니다: R1을 R0에 더하고, R1을 1 줄이고, R1이 0이 될 때까지 되풀이합니다.',
      'CMP R1, 0은 R1 − 0을 계산해 플래그만 바꿉니다. 결과가 0이면 Z 플래그가 켜지고 JZ가 점프합니다.',
      '반복을 시작하기 전에 R1이 0인지 먼저 봐야 n=0일 때도 맞습니다.',
      'loop: CMP R1, 0 / JZ done / ADD R0, R1 / SUB R1, 1 / JMP loop / done: HALT.',
    ],
  },
  {
    kind: 'asm',
    id: 'ch5.call',
    chapter: 5,
    title: '함수를 부르고 돌아오기',
    depth: 'standard',
    minutes: 7,
    goal: 'double은 R0을 두 배로 만드는 함수입니다. double을 두 번 불러 R0 = R1 × 4를 만드세요. 함수가 부른 곳으로 돌아오게 하는 것도 여러분의 일입니다.',
    start: '; R0 = R1 * 4   (double을 두 번 부릅니다)\n    MOV R0, R1\n\n\n    HALT\n\ndouble:             ; R0을 두 배로\n    ADD R0, R0\n',
    tests: [
      { regs: { 1: 5 }, r0: 20 },
      { regs: { 1: 0 }, r0: 0 },
      { regs: { 1: -3 }, r0: -12 },
      { regs: { 1: 1000 }, r0: 4000 },
    ],
    require: [
      { kind: 'call', name: 'CALL' },
      { kind: 'ret', name: 'RET' },
    ],
    solution: '; R0 = R1 * 4   (double을 두 번 부릅니다)\n    MOV R0, R1\n    CALL double\n    CALL double\n    HALT\n\ndouble:             ; R0을 두 배로\n    ADD R0, R0\n    RET\n',
    link: { text: 'IDE: 호출할 때 스택이 바뀌는 모습', href: '#/ide' },
    hints: [
      'CALL double은 돌아올 주소를 스택에 넣고 double로 뜁니다.',
      '함수의 끝에는 돌아가라는 명령이 있어야 합니다. 없으면 CPU는 그 뒤의 메모리를 계속 실행합니다.',
      'RET은 스택에서 주소를 꺼내 PC에 넣습니다. 그래서 두 번 불러도 각각 부른 곳 다음으로 돌아옵니다.',
      'MOV와 HALT 사이에 CALL double을 두 번 쓰고, ADD R0, R0 아래에 RET을 쓰세요.',
      'CALL double / CALL double / HALT … double: ADD R0, R0 / RET.',
    ],
  },
  {
    kind: 'asm',
    id: 'ch5.mul',
    chapter: 5,
    title: 'MUL 없이 곱하기',
    depth: 'advanced',
    minutes: 10,
    goal: 'R0 = R1 × R2를 계산하세요 (R2 ≥ 0). MUL 명령은 쓸 수 없습니다. 16비트를 넘는 결과는 아래 16비트만 남습니다.',
    start: '; R0 = R1 * R2   (MUL, MULI 금지)\n\n\n    HALT\n',
    forbid: ['mul', 'muli'],
    tests: [
      { regs: { 1: 6, 2: 7 }, r0: 42 },
      { regs: { 1: 0, 2: 9 }, r0: 0 },
      { regs: { 1: 9, 2: 0 }, r0: 0 },
      { regs: { 1: 123, 2: 45 }, r0: 5535 },
      { regs: { 1: -3, 2: 5 }, r0: -15 },
      { regs: { 1: 300, 2: 300 }, r0: (300 * 300) & 0xffff },
    ],
    solution: '; R0 = R1 * R2   (MUL, MULI 금지)\n    MOV R0, 0\nloop:\n    CMP R2, 0\n    JZ done\n    ADD R0, R1\n    SUB R2, 1\n    JMP loop\ndone:\n    HALT\n',
    hints: [
      '곱셈은 같은 수를 여러 번 더하는 것입니다.',
      'R1을 R2번 더하면 됩니다. 앞의 "1부터 n까지 더하기"와 모양이 거의 같습니다.',
      'R0을 0으로 시작하고, R2를 하나씩 줄이며 R1을 더합니다.',
      '음수 R1도 그대로 됩니다: 2의 보수 덧셈은 부호를 신경 쓰지 않습니다.',
      'MOV R0, 0 / loop: CMP R2, 0 / JZ done / ADD R0, R1 / SUB R2, 1 / JMP loop / done: HALT.',
    ],
  },
];

// ── 6장: SEED와 컴파일러 ─────────────────────────────────────────

const ch6: Exercise[] = [
  {
    kind: 'seed',
    id: 'ch6.max3',
    chapter: 6,
    title: '셋 중 가장 큰 수',
    depth: 'beginner',
    minutes: 5,
    fn: 'max3',
    goal: '세 정수 중 가장 큰 값을 돌려주는 함수 max3을 SEED로 쓰세요.',
    start: 'fn max3(a: int, b: int, c: int) -> int {\n    // 여기에 쓰세요\n    return a;\n}\n',
    tests: [
      { args: ['1', '2', '3'], expect: 3 },
      { args: ['3', '2', '1'], expect: 3 },
      { args: ['2', '3', '1'], expect: 3 },
      { args: ['-5', '-2', '-9'], expect: -2 },
      { args: ['7', '7', '1'], expect: 7 },
      { args: ['0', '0', '0'], expect: 0 },
    ],
    solution: 'fn max3(a: int, b: int, c: int) -> int {\n    let m = a;\n    if b > m { m = b; }\n    if c > m { m = c; }\n    return m;\n}\n',
    link: { text: 'IDE에서 컴파일 단계 보기', href: '#/ide' },
    hints: [
      '지금까지 본 것 중 가장 큰 값을 변수 하나에 들고 다니면 됩니다.',
      'let m = a; 로 시작하세요.',
      'b가 m보다 크면 m을 b로 바꿉니다: if b > m { m = b; }',
      'c도 같은 방법으로 봅니다.',
      'let m = a; if b > m { m = b; } if c > m { m = c; } return m;',
    ],
  },
  {
    kind: 'seed',
    id: 'ch6.gcd',
    chapter: 6,
    title: '최대공약수',
    depth: 'standard',
    minutes: 7,
    fn: 'gcd',
    goal: '0 이상의 두 정수의 최대공약수를 돌려주는 gcd를 쓰세요. 유클리드 호제법을 써 보세요.',
    start: 'fn gcd(a: int, b: int) -> int {\n    // 여기에 쓰세요\n    return 1;\n}\n',
    tests: [
      { args: ['12', '18'], expect: 6 },
      { args: ['17', '5'], expect: 1 },
      { args: ['0', '7'], expect: 7 },
      { args: ['7', '0'], expect: 7 },
      { args: ['1071', '462'], expect: 21 },
      { args: ['32000', '1250'], expect: 250 },
    ],
    solution: 'fn gcd(a: int, b: int) -> int {\n    while b != 0 {\n        let t = a % b;\n        a = b;\n        b = t;\n    }\n    return a;\n}\n',
    hints: [
      'gcd(a, b) = gcd(b, a를 b로 나눈 나머지)입니다. 나머지가 0이 되면 끝입니다.',
      '나머지는 % 연산자로 구합니다. 이 CPU에는 나눗셈 명령이 없어서, 컴파일러가 런타임의 나눗셈 함수를 부릅니다.',
      'b가 0이 될 때까지 되풀이하는 while 문을 쓰세요.',
      '반복 안에서 (a, b)를 (b, a % b)로 바꿉니다. 임시 변수가 하나 필요합니다.',
      'while b != 0 { let t = a % b; a = b; b = t; } return a;',
    ],
  },
  {
    kind: 'seed',
    id: 'ch6.prime',
    chapter: 6,
    title: '소수 판별',
    depth: 'advanced',
    minutes: 8,
    fn: 'is_prime',
    goal: 'n이 소수이면 true를 돌려주는 is_prime을 쓰세요. 0과 1은 소수가 아닙니다.',
    start: 'fn is_prime(n: int) -> bool {\n    // 여기에 쓰세요\n    return false;\n}\n',
    tests: [
      { args: ['0'], expect: 0 },
      { args: ['1'], expect: 0 },
      { args: ['2'], expect: 1 },
      { args: ['9'], expect: 0 },
      { args: ['97'], expect: 1 },
      { args: ['91'], expect: 0 },
      { args: ['7919'], expect: 1 },
      { args: ['32749'], expect: 1 },
    ],
    solution: 'fn is_prime(n: int) -> bool {\n    if n < 2 { return false; }\n    let d = 2;\n    while d * d <= n {\n        if n % d == 0 { return false; }\n        d += 1;\n    }\n    return true;\n}\n',
    hints: [
      '소수는 1과 자기 자신으로만 나누어떨어집니다.',
      '2부터 하나씩 나누어 보고, 나누어떨어지는 수가 있으면 소수가 아닙니다.',
      'n의 약수가 있다면 그중 하나는 √n 이하입니다. 그래서 d × d ≤ n 동안만 보면 됩니다.',
      'n < 2이면 바로 false를 돌려주세요.',
      'if n < 2 { return false; } let d = 2; while d * d <= n { if n % d == 0 { return false; } d += 1; } return true;',
    ],
  },
];

// ── 7장: 운영체제 ────────────────────────────────────────────────

const decode = (w: Uint16Array | null) => (w ? String.fromCharCode(...Array.from(w, (c) => c & 0xff)) : null);
export { decode as wordsToText };

const ch7: Exercise[] = [
  {
    kind: 'shell',
    id: 'ch7.shell',
    chapter: 7,
    title: '셸로 파일 만들기',
    depth: 'beginner',
    minutes: 4,
    goal: '오른쪽 컴퓨터의 셸에서 /home 안에 lab 디렉터리를 만들고, 그 안에 me.txt 파일을 만들어 아무 글이나 적으세요. 확인하기를 누르면 이 컴퓨터의 디스크를 직접 읽어 봅니다.',
    solution: ['mkdir /home/lab', 'echo I was here > /home/lab/me.txt'],
    check: async (fs) => {
      const home = await fs.list('/home');
      const dir = home?.find((e) => e.name === 'lab');
      const text = await fs.read('/home/lab/me.txt');
      return [
        { label: '/home/lab 디렉터리', ok: !!dir && dir.type === 2, expected: '디렉터리가 있음', actual: !dir ? '없음' : dir.type === 2 ? '디렉터리가 있음' : '디렉터리가 아니라 파일임' },
        { label: '/home/lab/me.txt', ok: !!text && text.trim().length > 0, expected: '글이 적힌 파일', actual: text === null ? '없음' : text.trim() ? `"${text.trim().slice(0, 40)}"` : '빈 파일' },
      ];
    },
    link: { text: '가상 컴퓨터 화면', href: '#/computer' },
    hints: [
      '셸은 한 줄씩 명령을 받습니다. help를 치면 명령 목록이 나옵니다.',
      '디렉터리는 mkdir로 만듭니다.',
      'echo는 글을 화면에 쓰지만, 뒤에 > 파일이름을 붙이면 그 파일에 씁니다.',
      'mkdir /home/lab 을 치고, 그다음 echo로 파일을 만드세요.',
      'mkdir /home/lab 그리고 echo I was here > /home/lab/me.txt',
    ],
  },
  {
    kind: 'program',
    id: 'ch7.file',
    chapter: 7,
    title: '시스템 호출로 파일 쓰기',
    depth: 'standard',
    minutes: 7,
    name: 'mkfile',
    goal: '프로그램이 /home/hello.txt 파일을 만들고 hello, disk 라고 쓰게 하세요. open, write, close는 SYS 명령으로 커널에 부탁하는 시스템 호출입니다.',
    start: '// /home/hello.txt 에 hello, disk 를 씁니다.\nfn main() -> int {\n\n    return 0;\n}\n',
    scenarios: [{ command: 'mkfile' }],
    expects: ['/home/hello.txt의 내용이 정확히 hello, disk'],
    check: (_runs, vm) => {
      const text = vm.fs().readText('/home/hello.txt');
      return [{ label: '/home/hello.txt', ok: text === 'hello, disk', expected: '"hello, disk"', actual: text === null ? '파일이 없음' : JSON.stringify(text) }];
    },
    solution:
      '// /home/hello.txt 에 hello, disk 를 씁니다.\nfn main() -> int {\n    let fd = open("/home/hello.txt", O_WRITE);\n    if fd < 0 {\n        println(strerror(fd));\n        return 1;\n    }\n    write(fd, "hello, disk", 11);\n    close(fd);\n    println("saved /home/hello.txt");\n    return 0;\n}\n',
    link: { text: '커널이 파일을 여는 곳 (sys_open)', href: '#/sources?image=kernel&sym=sys_open' },
    hints: [
      '파일은 열고(open), 쓰고(write), 닫습니다(close). 사용자 프로그램은 디스크에 직접 손댈 수 없어서 커널에 부탁합니다.',
      'open(경로, O_WRITE)는 파일을 새로 만들고 번호(fd)를 돌려줍니다. 음수면 실패입니다.',
      'write(fd, 글, 글자 수)로 씁니다. "hello, disk"는 11글자입니다.',
      '마지막에 close(fd)를 해야 디스크에 확실히 남습니다.',
      'let fd = open("/home/hello.txt", O_WRITE); write(fd, "hello, disk", 11); close(fd);',
    ],
  },
  {
    kind: 'program',
    id: 'ch7.fault',
    chapter: 7,
    title: '커널을 지키는 벽',
    depth: 'advanced',
    minutes: 7,
    name: 'poke',
    goal: '사용자 프로그램이 커널의 메모리(0x6000 아래)에 값을 쓰려고 하면 어떻게 될까요? before를 출력한 뒤 커널 메모리에 쓰고, after를 출력하는 프로그램을 쓰세요. 커널이 그 프로그램만 멈추고 살아남는지 확인합니다.',
    start: '// 커널 메모리에 써 봅니다.\nfn main() -> int {\n    println("before");\n\n    println("after");\n    return 0;\n}\n',
    scenarios: [{ command: 'poke' }, { command: 'ls /bin' }],
    expects: ['before가 출력됨', 'CPU가 0x6000 아래 주소에서 보호 위반을 일으킴', '커널이 그 프로그램만 멈춤 (after는 출력되지 않음)', '셸이 다음 명령을 실행함'],
    check: (runs, vm) => {
      const out = runs[0]?.out ?? '';
      // 화면의 글은 프로그램이 흉내 낼 수 있으므로, CPU와 커널의 상태도 봅니다:
      // CPU의 FADDR(잘못이 난 주소)과 커널 변수 fault_count.
      const fc = system().kernel.asmResult!.symbols.get('fault_count');
      const faults = fc === undefined ? -1 : vm.m.mem[fc];
      return [
        { label: 'before 출력', ok: /before/.test(out), expected: 'before', actual: tidy(out).split('\n')[0] || '(출력 없음)' },
        {
          label: 'CPU가 보호 위반을 일으킴',
          ok: faults === 1 && vm.m.faddr < 0x6000,
          expected: '잘못 1번, 주소 < 6000',
          actual: `잘못 ${faults}번, FADDR=${hex4(vm.m.faddr)}`,
        },
        {
          label: '커널이 그 프로그램만 멈춤',
          ok: /PROTECTION/.test(out),
          expected: 'program crashed: PROTECTION …',
          actual: /program crashed[^\n]*/.exec(out)?.[0].trim() ?? '멈춤 메시지 없음',
        },
        { label: 'after는 출력되지 않음', ok: !/after/.test(out), expected: '출력 없음', actual: /after/.test(out) ? 'after가 출력됨' : '출력 없음' },
        {
          label: '셸이 살아 있음 (ls /bin)',
          ok: !!runs[1]?.finished && /hello/.test(runs[1].out),
          expected: '/bin 목록',
          actual: runs[1] ? tidy(runs[1].out).split('\n').slice(0, 2).join(' / ') : '실행되지 않음',
        },
      ];
    },
    solution: '// 커널 메모리에 써 봅니다.\nfn main() -> int {\n    println("before");\n    let p = 0x0410 as *int;   // 커널 코드의 첫 워드\n    p[0] = 0;\n    println("after");\n    return 0;\n}\n',
    link: { text: '커널이 잘못을 넘겨받는 곳 (k_fault)', href: '#/sources?image=kernel&sym=k_fault' },
    hints: [
      '정수를 주소로 쓰려면 포인터로 바꿉니다: 0x0410 as *int.',
      '포인터 p가 있으면 p[0] = 값; 으로 그 주소에 씁니다.',
      '커널 코드는 0x0410부터 있습니다. 0x6000보다 작은 주소면 어디든 됩니다.',
      '사용자 모드에서 그 주소에 쓰는 순간 CPU가 보호 위반(fault)을 일으키고, 커널이 넘겨받습니다.',
      'let p = 0x0410 as *int; p[0] = 0;  (before와 after 사이에)',
    ],
  },
];

const hex4 = (v: number) => v.toString(16).toUpperCase().padStart(4, '0');

// ── 8장: 응용 프로그램 ───────────────────────────────────────────

const ch8: Exercise[] = [
  {
    kind: 'program',
    id: 'ch8.count',
    chapter: 8,
    title: '1부터 10까지',
    depth: 'beginner',
    minutes: 5,
    name: 'count',
    goal: '1부터 10까지를 한 줄에, 빈칸 하나씩 띄어 출력하는 프로그램을 쓰세요. 통과하면 여러분의 컴퓨터에 설치할 수 있습니다.',
    start: '// 1 2 3 4 5 6 7 8 9 10 을 출력합니다.\nfn main() -> int {\n\n    return 0;\n}\n',
    scenarios: [{ command: 'count' }],
    expects: ['출력이 정확히 1 2 3 4 5 6 7 8 9 10'],
    check: (runs) => {
      const got = tidy(runs[0]?.out ?? '');
      return [{ label: 'count의 출력', ok: got === '1 2 3 4 5 6 7 8 9 10', expected: '1 2 3 4 5 6 7 8 9 10', actual: got || '(출력 없음)' }];
    },
    solution: '// 1 2 3 4 5 6 7 8 9 10 을 출력합니다.\nfn main() -> int {\n    for i in 1..11 {\n        print_int(i);\n        if i < 10 { print_char(\' \'); }\n    }\n    newline();\n    return 0;\n}\n',
    hints: [
      '같은 일을 10번 하니 반복문이 필요합니다. for i in 1..11 은 i = 1, 2, …, 10입니다 (끝은 들어가지 않음).',
      '수를 출력하는 함수는 print_int, 글자 하나는 print_char입니다.',
      '수 사이에만 빈칸을 넣으세요. 마지막 10 뒤에는 빈칸이 없어도 됩니다.',
      '반복이 끝나면 newline()으로 줄을 바꿉니다.',
      "for i in 1..11 { print_int(i); if i < 10 { print_char(' '); } } newline();",
    ],
  },
  {
    kind: 'program',
    id: 'ch8.calc',
    chapter: 8,
    title: '계산기 만들기',
    depth: 'beginner',
    minutes: 8,
    name: 'mycalc',
    goal: 'mycalc 12 + 30 처럼 부르면 답을 출력하는 계산기를 완성하세요. 덧셈은 되어 있습니다. 뺄셈, 곱셈, 나눗셈을 더하고, 0으로 나누려 하면 error를 출력하세요.',
    start: "// mycalc A 연산자 B      예: mycalc 12 + 30\nfn main() -> int {\n    let args: [char; 40];\n    get_args(args, 40);\n\n    // \"12 + 30\" 에서 첫 수, 연산자 글자, 둘째 수를 꺼냅니다.\n    let a = atoi(args);\n    let i = index_of(args, ' ') + 1;   // 연산자가 있는 자리\n    let op = args[i];\n    let b = atoi(args + i + 1);\n\n    let r = 0;\n    if op == '+' {\n        r = a + b;\n    }\n    // 여기에 '-', '*', '/' 를 더하세요.\n\n    print_int(r);\n    newline();\n    return 0;\n}\n",
    scenarios: [{ command: 'mycalc 12 + 30' }, { command: 'mycalc 5 - 9' }, { command: 'mycalc 7 * 6' }, { command: 'mycalc 100 / 7' }, { command: 'mycalc 1 / 0' }],
    expects: ['12 + 30 → 42', '5 - 9 → -4', '7 * 6 → 42', '100 / 7 → 14 (몫)', '1 / 0 → error'],
    check: (runs) =>
      ['42', '-4', '42', '14', 'error'].map((want, i) => {
        // return 1로 끝나면 셸이 [exit code 1]을 덧붙입니다. 프로그램이 출력한 글만 봅니다.
        const got = tidy((runs[i]?.out ?? '').replace(/\[exit code -?\d+\]\s*$/, ''));
        return { label: ['12 + 30', '5 - 9', '7 * 6', '100 / 7', '1 / 0'][i], ok: got === want, expected: want, actual: got || '(출력 없음)' };
      }),
    solution: "// mycalc A 연산자 B      예: mycalc 12 + 30\nfn main() -> int {\n    let args: [char; 40];\n    get_args(args, 40);\n\n    // \"12 + 30\" 에서 첫 수, 연산자 글자, 둘째 수를 꺼냅니다.\n    let a = atoi(args);\n    let i = index_of(args, ' ') + 1;   // 연산자가 있는 자리\n    let op = args[i];\n    let b = atoi(args + i + 1);\n\n    let r = 0;\n    if op == '+' {\n        r = a + b;\n    } else if op == '-' {\n        r = a - b;\n    } else if op == '*' {\n        r = a * b;\n    } else if op == '/' {\n        if b == 0 {\n            println(\"error\");\n            return 1;\n        }\n        r = a / b;\n    }\n\n    print_int(r);\n    newline();\n    return 0;\n}\n",
    link: { text: '이 컴퓨터의 계산기 calc 소스', href: '#/sources?file=bin/calc.sd' },
    hints: [
      '덧셈의 if를 본보기로 삼으세요. 연산자 글자 op마다 할 계산이 다릅니다.',
      'if … else if … else if 로 이으면 셋 중 맞는 하나만 실행됩니다.',
      "op == '-' 이면 r = a - b; op == '*' 이면 r = a * b; 입니다.",
      '나눗셈은 계산하기 전에 b가 0인지 먼저 봅니다. 0이면 println("error"); return 1; 로 끝냅니다.',
      "else if op == '/' { if b == 0 { println(\"error\"); return 1; } r = a / b; }",
    ],
  },
  {
    kind: 'program',
    id: 'ch8.guess',
    chapter: 8,
    title: '숫자 맞히기 게임 완성하기',
    depth: 'beginner',
    minutes: 8,
    name: 'guess',
    goal: '컴퓨터가 정한 수를 맞히는 게임입니다. 한 번 물어보고 끝나 버리는 반쪽 게임을 고치세요. 답이 더 크면 UP, 더 작으면 DOWN을 알려 주고 다시 묻고, 맞히면 CORRECT와 물어본 횟수를 출력하고 끝냅니다.',
    start: '// 숫자 맞히기.   guess: 아무 수나   guess 37: 답을 37로 정함 (시험용)\nfn main() -> int {\n    let line: [char; 16];\n    get_args(line, 16);\n    let answer = atoi(line);\n    if answer == 0 {\n        answer = abs(rand() % 99) + 1;      // 1..99\n    }\n\n    let tries = 0;\n    while true {\n        print("guess (1-99): ");\n        read_line(line, 16);\n        let n = atoi(line);\n        tries += 1;\n\n        // 여기를 고치세요: 맞았는지, 더 큰지, 더 작은지에 따라 다르게.\n        break;\n    }\n    return 0;\n}\n',
    scenarios: [
      { command: 'guess 37', input: '50\n20\n37' },
      { command: 'guess 5', input: '5' },
      { command: 'guess 99', input: '1\n50\n98\n99' },
    ],
    expects: ['답 37에 50, 20, 37 → DOWN, UP, CORRECT 3', '답 5에 5 → CORRECT 1', '답 99에 1, 50, 98, 99 → UP, UP, UP, CORRECT 4'],
    check: (runs) =>
      ['DOWN UP CORRECT 3', 'CORRECT 1', 'UP UP UP CORRECT 4'].map((want, i) => {
        const got = (runs[i]?.out.match(/UP|DOWN|CORRECT\s+\d+/g) ?? []).join(' ').replace(/\s+/g, ' ');
        return { label: ['답 37: 50, 20, 37', '답 5: 5', '답 99: 1, 50, 98, 99'][i], ok: got === want, expected: want, actual: got || '(UP, DOWN, CORRECT가 없음)' };
      }),
    solution: '// 숫자 맞히기.   guess: 아무 수나   guess 37: 답을 37로 정함 (시험용)\nfn main() -> int {\n    let line: [char; 16];\n    get_args(line, 16);\n    let answer = atoi(line);\n    if answer == 0 {\n        answer = abs(rand() % 99) + 1;      // 1..99\n    }\n\n    let tries = 0;\n    while true {\n        print("guess (1-99): ");\n        read_line(line, 16);\n        let n = atoi(line);\n        tries += 1;\n\n        if n == answer {\n            print("CORRECT ");\n            print_int(tries);\n            newline();\n            break;\n        }\n        if n < answer {\n            println("UP");\n        } else {\n            println("DOWN");\n        }\n    }\n    return 0;\n}\n',
    link: { text: '실시간 게임 serpent의 소스', href: '#/sources?file=bin/serpent.sd' },
    hints: [
      'while true는 끝없이 되풀이합니다. 지금은 맨 아래의 break가 한 번 만에 빠져나가게 합니다. break는 맞혔을 때만 해야 합니다.',
      '세 경우가 있습니다: n이 answer와 같을 때, 작을 때, 클 때.',
      '같으면 CORRECT와 tries를 출력하고 break 합니다: print("CORRECT "); print_int(tries); newline(); break;',
      '그 아래에서 n < answer이면 답이 더 크다는 뜻이니 UP, 아니면 DOWN을 출력합니다.',
      'if n == answer { print("CORRECT "); print_int(tries); newline(); break; } if n < answer { println("UP"); } else { println("DOWN"); }',
    ],
  },
  {
    kind: 'program',
    id: 'ch8.rev',
    chapter: 8,
    title: '거꾸로 읽기',
    depth: 'standard',
    minutes: 7,
    name: 'rev',
    goal: '키보드로 한 줄을 받아, 그 줄을 거꾸로 출력하는 프로그램을 쓰세요. 시험할 때 채점기가 키보드로 글을 칩니다.',
    start: '// 한 줄을 읽어 거꾸로 출력합니다.\nfn main() -> int {\n    let buf: [char; 80];\n\n    return 0;\n}\n',
    scenarios: [
      { command: 'rev', input: 'hello world' },
      { command: 'rev', input: 'DAWN 16' },
      { command: 'rev', input: 'a' },
    ],
    expects: ['hello world → dlrow olleh', 'DAWN 16 → 61 NWAD', 'a → a'],
    check: (runs) =>
      [
        ['hello world', 'dlrow olleh'],
        ['DAWN 16', '61 NWAD'],
        ['a', 'a'],
      ].map(([input, want], i) => {
        const lines = tidy(runs[i]?.out ?? '').split('\n');
        // 첫 줄은 키보드로 친 글이 화면에 되돌아 보인 것
        const got = lines.length > 1 ? lines[lines.length - 1] : '';
        return { label: `입력 "${input}"`, ok: got === want, expected: want, actual: got || '(출력 없음)' };
      }),
    solution:
      '// 한 줄을 읽어 거꾸로 출력합니다.\nfn main() -> int {\n    let buf: [char; 80];\n    let n = read_line(buf, 80);\n    let i = n - 1;\n    while i >= 0 {\n        print_char(buf[i]);\n        i -= 1;\n    }\n    newline();\n    return 0;\n}\n',
    hints: [
      '키보드에서 한 줄을 읽는 함수는 read_line(buf, 최대 글자 수)입니다. 읽은 글자 수를 돌려줍니다.',
      '읽은 글자는 buf[0], buf[1], …에 들어 있습니다.',
      '마지막 글자는 buf[n − 1]입니다. 거기서부터 0까지 거꾸로 갑니다.',
      'while 문으로 i를 n − 1에서 0까지 줄이며 print_char(buf[i])를 부르세요.',
      'let n = read_line(buf, 80); let i = n - 1; while i >= 0 { print_char(buf[i]); i -= 1; } newline();',
    ],
  },
  {
    kind: 'program',
    id: 'ch8.diag',
    chapter: 8,
    title: '그림 화면에 대각선',
    depth: 'advanced',
    minutes: 8,
    name: 'diag',
    goal: '160 × 100 그림 화면의 (0,0)부터 (99,99)까지 흰색(15) 대각선을 그리세요. 다른 점은 모두 검은색(0)이어야 합니다. 그림 화면은 메모리 0xE000부터이고, 한 워드에 점 4개가 들어 있습니다.',
    start: '// 그림 화면에 대각선을 그립니다.\nimport gfx;\n\nfn main() -> int {\n    set_display(3);   // 그림 + 글자 화면\n\n    return 0;\n}\n',
    scenarios: [{ command: 'diag' }],
    expects: ['(i, i)의 점 100개가 흰색(15)', '나머지 15,900개는 검은색(0)'],
    check: (_runs, vm) => {
      let diag = 0;
      let other = 0;
      let first = '';
      for (let y = 0; y < 100; y++)
        for (let x = 0; x < 160; x++) {
          const c = vm.pixel(x, y);
          if (x === y && c === 15) diag++;
          else if (x !== y && c !== 0) {
            other++;
            if (!first) first = `(${x}, ${y}) = ${c}`;
          }
        }
      return [
        { label: '대각선의 점 (i, i)', ok: diag === 100, expected: '100개가 흰색', actual: `${diag}개가 흰색` },
        { label: '나머지 점', ok: other === 0, expected: '모두 검은색', actual: other ? `${other}개가 검은색이 아님 (처음: ${first})` : '모두 검은색' },
      ];
    },
    solution: '// 그림 화면에 대각선을 그립니다.\nimport gfx;\n\nfn main() -> int {\n    set_display(3);   // 그림 + 글자 화면\n    gfx_clear(BLACK);\n    for i in 0..100 {\n        pixel(i, i, WHITE);\n    }\n    return 0;\n}\n',
    link: { text: '그림 화면 메모리 (0xE000)', href: '#/memory?addr=E000' },
    hints: [
      'import gfx; 를 쓰면 pixel(x, y, 색), gfx_clear(색) 같은 함수를 쓸 수 있습니다.',
      '앞에 실행된 프로그램이 남긴 그림이 있을 수 있으니, 먼저 화면 전체를 검은색으로 지우세요.',
      '대각선의 점은 x와 y가 같은 점입니다.',
      'for i in 0..100 은 i = 0, 1, …, 99입니다.',
      'gfx_clear(BLACK); for i in 0..100 { pixel(i, i, WHITE); }',
    ],
  },
];

export const EXERCISES: Exercise[] = [...ch0, ...ch1, ...ch2, ...ch3, ...ch4, ...ch5, ...ch6, ...ch7, ...ch8];
export const EXERCISE_BY_ID = new Map(EXERCISES.map((e) => [e.id, e]));
export const exercisesOf = (chapter: number, depth?: Depth) => EXERCISES.filter((e) => e.chapter === chapter && (!depth || showsAt(e.depth, depth)));

/** 회로 실습 중 부품을 제공하는 것들 (누적 구축의 사슬). */
export const PROVIDERS = EXERCISES.filter((e): e is CircuitEx => e.kind === 'circuit' && !!e.provides);

/**
 * 학습자가 통과시킨 회로로 부품 대체 표를 만든다. 통과하지 않은 종류는
 * 기준 칩이 쓰입니다 (화면에 '기준'이라고 표시).
 */
export function buildOverrides(passed: Record<string, Circuit | undefined>, except?: PartKind): Overrides {
  const ov: Overrides = {};
  for (const e of PROVIDERS) {
    const c = passed[e.id];
    if (!c || e.provides === except) continue;
    ov[e.provides!] = { circuit: c, inputs: e.spec.inputs, outputs: e.spec.outputs };
  }
  return ov;
}

/** 시험 결과를 사람이 읽는 형태로 (16비트 값을 부호 있는 수로). */
export const signed = s16;
