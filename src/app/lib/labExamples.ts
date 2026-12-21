/**
 * Example circuits for the Circuit Lab, from one NAND up to a 4-bit adder
 * and a flip-flop. They are ordinary lab circuits (the same format the lab
 * saves), so every one of them can be changed, broken and repaired.
 */
import type { Circuit, Part, PartKind, Wire } from './lab';

let wid = 0;
const P = (id: string, kind: PartKind, x: number, y: number, label?: string, extra: Partial<Part> = {}): Part => ({ id, kind, x, y, label, ...extra });
const W = (from: string, fp: number, to: string, tp: number): Wire => ({ id: 'w' + ++wid, from: { part: from, pin: fp }, to: { part: to, pin: tp } });

export interface LabExample {
  id: string;
  title: string;
  layer: string;
  goal: string;
  circuit: Circuit;
}

export const LAB_EXAMPLES: LabExample[] = [
  {
    id: 'nand',
    title: 'NAND 하나',
    layer: 'L1',
    goal: '두 스위치를 눌러 네 가지 경우를 모두 만들어 보세요. 램프가 꺼지는 경우는 하나뿐입니다.',
    circuit: {
      parts: [P('a', 'in', 40, 60, 'a'), P('b', 'in', 40, 160, 'b'), P('g1', 'nand', 200, 96), P('y', 'out', 380, 100, 'y')],
      wires: [W('a', 0, 'g1', 0), W('b', 0, 'g1', 1), W('g1', 0, 'y', 0)],
    },
  },
  {
    id: 'not',
    title: 'NAND로 NOT',
    layer: 'L1',
    goal: 'NAND의 두 입력을 하나로 묶으면 입력을 뒤집는 NOT이 됩니다.',
    circuit: {
      parts: [P('a', 'in', 40, 100, 'a'), P('g1', 'nand', 200, 92), P('y', 'out', 380, 96, 'not a')],
      wires: [W('a', 0, 'g1', 0), W('a', 0, 'g1', 1), W('g1', 0, 'y', 0)],
    },
  },
  {
    id: 'xor4',
    title: 'NAND 4개로 XOR',
    layer: 'L1',
    goal: '두 입력이 다를 때만 켜지는 XOR을 NAND 4개로 만듭니다. CPU의 덧셈기 안에도 이 모양이 그대로 들어 있습니다.',
    circuit: {
      parts: [
        P('a', 'in', 30, 60, 'a'),
        P('b', 'in', 30, 220, 'b'),
        P('n1', 'nand', 190, 128),
        P('n2', 'nand', 340, 60),
        P('n3', 'nand', 340, 200),
        P('n4', 'nand', 490, 128),
        P('y', 'out', 650, 132, 'a xor b'),
      ],
      wires: [
        W('a', 0, 'n1', 0),
        W('b', 0, 'n1', 1),
        W('a', 0, 'n2', 0),
        W('n1', 0, 'n2', 1),
        W('n1', 0, 'n3', 0),
        W('b', 0, 'n3', 1),
        W('n2', 0, 'n4', 0),
        W('n3', 0, 'n4', 1),
        W('n4', 0, 'y', 0),
      ],
    },
  },
  {
    id: 'half',
    title: '반가산기',
    layer: 'L2',
    goal: '1 + 1 = 10(2진수): 합 자리는 XOR, 올림은 AND가 만듭니다.',
    circuit: {
      parts: [
        P('a', 'in', 40, 70, 'a'),
        P('b', 'in', 40, 190, 'b'),
        P('x', 'xor', 220, 60),
        P('n', 'and', 220, 180),
        P('s', 'out', 400, 64, '합'),
        P('c', 'out', 400, 184, '올림'),
      ],
      wires: [W('a', 0, 'x', 0), W('b', 0, 'x', 1), W('a', 0, 'n', 0), W('b', 0, 'n', 1), W('x', 0, 's', 0), W('n', 0, 'c', 0)],
    },
  },
  {
    id: 'adder4',
    title: '4비트 덧셈기',
    layer: 'L2',
    goal: '전가산기 4개를 이어 0–15의 두 수를 더합니다. a = 0101(5), b = 0110(6)으로 놓고 결과가 B(11)인지 보세요.',
    circuit: {
      parts: [
        ...[0, 1, 2, 3].map((i) => P('a' + i, 'in', 30, 40 + i * 120, 'a' + i, { value: i === 0 || i === 2 ? 1 : 0 })),
        ...[0, 1, 2, 3].map((i) => P('b' + i, 'in', 30, 90 + i * 120, 'b' + i, { value: i === 1 || i === 2 ? 1 : 0 })),
        P('c0', 'const0', 200, -10, 'cin'),
        ...[0, 1, 2, 3].map((i) => P('f' + i, 'fa', 260, 52 + i * 120)),
        ...[0, 1, 2, 3].map((i) => P('s' + i, 'out', 470, 62 + i * 120, 's' + i)),
        P('co', 'out', 470, 560, '올림'),
        P('h', 'hex', 600, 200, '합'),
      ],
      wires: [
        W('c0', 0, 'f0', 2),
        ...[0, 1, 2, 3].flatMap((i) => [W('a' + i, 0, 'f' + i, 0), W('b' + i, 0, 'f' + i, 1), W('f' + i, 0, 's' + i, 0), W('f' + i, 0, 'h', i)]),
        W('f0', 1, 'f1', 2),
        W('f1', 1, 'f2', 2),
        W('f2', 1, 'f3', 2),
        W('f3', 1, 'co', 0),
      ],
    },
  },
  {
    id: 'mux',
    title: '멀티플렉서',
    layer: 'L2',
    goal: 'sel로 두 입력 중 하나를 고릅니다. CPU는 이런 선택기로 "어느 레지스터를 ALU에 넣을지"를 정합니다.',
    circuit: {
      parts: [P('a', 'in', 40, 50, 'a', { value: 1 }), P('b', 'in', 40, 130, 'b'), P('s', 'in', 40, 210, 'sel'), P('m', 'mux', 220, 104), P('y', 'out', 400, 120, 'out')],
      wires: [W('a', 0, 'm', 0), W('b', 0, 'm', 1), W('s', 0, 'm', 2), W('m', 0, 'y', 0)],
    },
  },
  {
    id: 'dec',
    title: '디코더 2→4',
    layer: 'L2',
    goal: '두 비트 번호에 해당하는 램프 하나만 켜집니다. 메모리는 이렇게 주소로 칸 하나를 고릅니다.',
    circuit: {
      parts: [
        P('s0', 'in', 40, 80, 's0'),
        P('s1', 'in', 40, 170, 's1'),
        P('d', 'dec2', 220, 80),
        ...[0, 1, 2, 3].map((i) => P('y' + i, 'out', 420, 40 + i * 64, 'y' + i)),
      ],
      wires: [W('s0', 0, 'd', 0), W('s1', 0, 'd', 1), ...[0, 1, 2, 3].map((i) => W('d', i, 'y' + i, 0))],
    },
  },
  {
    id: 'sr',
    title: 'SR 래치: NAND 2개의 기억',
    layer: 'L3',
    goal: 'S̄를 잠깐 0으로 했다가 1로 돌려 보세요. 입력이 돌아와도 Q는 1을 기억합니다. 엇갈린 되먹임 선이 기억의 정체입니다.',
    circuit: {
      parts: [
        P('s', 'in', 40, 60, 'S̄', { value: 1 }),
        P('r', 'in', 40, 220, 'R̄', { value: 1 }),
        P('n1', 'nand', 240, 64),
        P('n2', 'nand', 240, 196),
        P('q', 'out', 430, 68, 'Q'),
        P('qn', 'out', 430, 200, 'Q̄'),
      ],
      wires: [W('s', 0, 'n1', 0), W('n2', 0, 'n1', 1), W('r', 0, 'n2', 0), W('n1', 0, 'n2', 1), W('n1', 0, 'q', 0), W('n2', 0, 'qn', 0)],
    },
  },
  {
    id: 'dff',
    title: 'D 플립플롭과 클록',
    layer: 'L3',
    goal: 'D를 바꿔도 Q는 클록이 0→1로 오르는 순간에만 따라갑니다. CPU의 모든 레지스터가 이 박자에 맞춰 움직입니다.',
    circuit: {
      parts: [
        P('d', 'in', 40, 70, 'D', { value: 1 }),
        P('clk', 'clock', 40, 170, 'CLK', { period: 900 }),
        P('f', 'dff', 230, 100),
        P('q', 'out', 420, 104, 'Q'),
        P('cl', 'out', 230, 230, 'CLK'),
      ],
      wires: [W('d', 0, 'f', 0), W('clk', 0, 'f', 1), W('f', 0, 'q', 0), W('clk', 0, 'cl', 0)],
    },
  },
  {
    id: 'ring',
    title: '고리 진동기 (NOT 3개)',
    layer: 'L3',
    goal: '출력을 자기 입력으로 되돌린 홀수 개의 NOT은 절대 안정되지 않습니다. 실험실은 이를 찾아내 알려 줍니다. "한 단계씩"으로 신호가 도는 모습을 보세요.',
    circuit: {
      parts: [P('n1', 'not', 80, 120), P('n2', 'not', 240, 120), P('n3', 'not', 400, 120), P('y', 'out', 560, 124, 'y')],
      wires: [W('n1', 0, 'n2', 0), W('n2', 0, 'n3', 0), W('n3', 0, 'n1', 0), W('n3', 0, 'y', 0)],
    },
  },
];
