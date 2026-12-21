/**
 * ALU 작업대의 계산 엔진.
 *
 * CPU가 쓰는 것과 똑같은 NAND 1,714개짜리 ALU 회로(chips.ALU)를 만들고,
 * 입력을 넣은 뒤 게이트 시뮬레이터를 "한 게이트 지연"씩 직접 밟는다.
 * 매 지연마다 결과 버스, 전가산기 16개의 합과 자리올림, 플래그,
 * 그리고 전가산기 안의 NAND 240개의 입출력을 기록한다.
 * 화면의 자리올림 전파 애니메이션은 이 기록을 그대로 다시 보여 줄 뿐이다.
 *
 * 같은 입력을 고속 CPU가 실제로 쓰는 산술식 함수(aluPacked)에도 넣어 결과를 비교한다.
 */
import { GateALU, type AluResult } from '../../core/logic/alu';
import { aluPacked } from '../../core/cpu/fast';
import { ALUOP } from '../../core/logic/chips';
import { F } from '../../core/isa/isa';
import { adderTopology } from './trace';

export interface AluFrame {
  /** 입력을 넣은 뒤 지난 게이트 지연 수. */
  t: number;
  /** 결과 버스 R. */
  r: number;
  /** 전가산기 16개의 합(sum)과 자리올림(cout), 비트 i = 자리 i. */
  sum: number;
  cout: number;
  /** Z|C|N|V (F 비트). */
  flags: number;
  /** 덧셈기에 들어가는 B(뺄셈이면 XOR로 뒤집힌 B)와 첫 자리의 자리올림 입력. 이것도 게이트를 거치므로 시간이 걸린다. */
  bInv: number;
  cin0: number;
  /** 이 지연에서 값이 바뀐 게이트 출력 수. */
  changes: number;
  /** 전가산기 게이트 값: [(bit*15 + gate)*3 + {0:a, 1:b, 2:out}]. */
  fa: Uint8Array;
}

export interface UnitActivity {
  key: string;
  label: string;
  en: string;
  gates: number;
  /** 이번 연산 동안 출력이 바뀐 횟수(같은 게이트가 두 번 바뀌면 2). */
  toggles: number;
  /** 결과 선택기가 이 장치의 출력을 고르는가. */
  selected: boolean;
}

export interface AluRun {
  op: number;
  a: number;
  b: number;
  cin: number;
  gate: AluResult;
  fast: AluResult;
  same: boolean;
  /** 안정될 때까지 걸린 게이트 지연. */
  steps: number;
  /** 시뮬레이터가 평가한 게이트 수(같은 게이트를 여러 번 세면 여러 번). */
  evaluations: number;
  toggles: number;
  frames: AluFrame[];
  /** 최종 상태에서 각 전가산기의 입력과 출력, 마지막으로 바뀐 시각. */
  bits: { a: number; b: number; cin: number; sum: number; cout: number; tSum: number; tCout: number }[];
  /** 결과 비트 i가 마지막으로 바뀐 지연(−1 = 바뀌지 않음). */
  tR: number[];
  /** 덧셈기에 실제로 들어간 B(뺄셈이면 뒤집힌 B)와 자리올림 입력. */
  bInv: number;
  cinAdder: number;
  units: UnitActivity[];
  from: 'zero' | 'prev';
}

export const BENCH_OPS: { key: string; op: number; label: string; kr: string; writes: boolean }[] = [
  { key: 'ADD', op: ALUOP.ADD, label: 'ADD', kr: '더하기', writes: true },
  { key: 'ADC', op: ALUOP.ADC, label: 'ADC', kr: '자리올림까지 더하기', writes: true },
  { key: 'SUB', op: ALUOP.SUB, label: 'SUB', kr: '빼기', writes: true },
  { key: 'SBC', op: ALUOP.SBC, label: 'SBC', kr: '빌림까지 빼기', writes: true },
  { key: 'CMP', op: ALUOP.SUB, label: 'CMP', kr: '비교(빼고 결과는 버림)', writes: false },
  { key: 'AND', op: ALUOP.AND, label: 'AND', kr: '비트 AND', writes: true },
  { key: 'OR', op: ALUOP.OR, label: 'OR', kr: '비트 OR', writes: true },
  { key: 'XOR', op: ALUOP.XOR, label: 'XOR', kr: '비트 XOR', writes: true },
  { key: 'NOT', op: ALUOP.NOT, label: 'NOT', kr: '비트 뒤집기(A만)', writes: true },
  { key: 'SHL', op: ALUOP.SHL, label: 'SHL', kr: '왼쪽으로 밀기', writes: true },
  { key: 'SHR', op: ALUOP.SHR, label: 'SHR', kr: '오른쪽으로 밀기', writes: true },
  { key: 'SAR', op: ALUOP.SAR, label: 'SAR', kr: '부호 유지하며 오른쪽으로', writes: true },
];

/** 화면에 보여 줄 순서와 이름. 'pass'는 ALU 바로 아래의 NOR 1개 + AND 16개(MOV가 쓰는 B 통과). */
const UNIT_ORDER: [string, string, string][] = [
  ['arith', '산술 장치', 'adder · subtractor'],
  ['logic', '논리 장치', 'AND · OR · XOR · NOT'],
  ['shift', '시프터', 'barrel shifter'],
  ['pass', 'B 통과 묶음', 'pass B (MOV)'],
  ['select', '결과 선택기', 'result MUX'],
  ['flags', '플래그 회로', 'Z C N V'],
];

/** 연산 번호 → 결과 선택기가 고르는 장치 (op의 위 두 비트가 묶음을 고른다). */
export function unitFor(op: number): string {
  if (op <= ALUOP.SBC) return 'arith';
  if (op <= ALUOP.NOT) return 'logic';
  if (op <= ALUOP.PASSA) return 'shift'; // PASSA는 시프터 묶음의 네 번째 입력(A 그대로)
  return 'pass';
}

/** 고속 CPU의 aluPacked 결과(r | Z<<16 | C<<17 | N<<18 | V<<19)를 풀어 놓는다. */
export function fastAlu(op: number, a: number, b: number, cin: number): AluResult {
  const x = aluPacked(op, a, b, cin);
  return { r: x & 0xffff, z: (x >>> 16) & 1, c: (x >>> 17) & 1, n: (x >>> 18) & 1, v: (x >>> 19) & 1 };
}

export function flagsOf(r: AluResult): number {
  return (r.z ? F.Z : 0) | (r.c ? F.C : 0) | (r.n ? F.N : 0) | (r.v ? F.V : 0);
}

export class AluBench {
  readonly alu = new GateALU(16);
  readonly topology: ReturnType<typeof adderTopology>;
  readonly fullAdders: { gateStart: number; gateEnd: number }[];
  /** 전가산기 안 게이트 15개가 속한 칩의 경로(예: ha1/xor). 16개 전가산기 모두 같은 구조다. */
  readonly faChips: string[];
  private faNets: { sum: number; cout: number; a: number; b: number; cin: number }[];
  private unitOfGate: Int8Array;
  private unitKeys: string[];
  private unitGates: number[];

  constructor() {
    const nl = this.alu.nl;
    const root = this.alu.pins.instId;
    this.topology = adderTopology(this.alu);
    const fas = nl.find('FullAdder', root);
    this.fullAdders = fas.map((f) => ({ gateStart: f.gateStart, gateEnd: f.gateEnd }));
    this.faChips = [];
    for (let g = fas[0].gateStart; g < fas[0].gateEnd; g++) {
      const path: string[] = [];
      for (let id = nl.gateInst[g]; id >= 0 && id !== fas[0].id; id = nl.insts[id].parent) path.unshift(nl.insts[id].name);
      this.faChips.push(path.join('/'));
    }
    this.faNets = fas.map((f) => ({
      a: f.inputs.a[0],
      b: f.inputs.b[0],
      cin: f.inputs.cin[0],
      sum: f.outputs.sum[0],
      cout: f.outputs.carry[0],
    }));
    // 최상위 장치(ALU 바로 아래 인스턴스)마다 게이트 범위. 이름 없는 작은 칩들은 'pass' 묶음이다.
    this.unitKeys = UNIT_ORDER.map((u) => u[0]);
    this.unitGates = this.unitKeys.map(() => 0);
    this.unitOfGate = new Int8Array(nl.gateCount).fill(-1);
    for (const id of nl.insts[root].children) {
      const inst = nl.insts[id];
      let k = this.unitKeys.indexOf(inst.name);
      if (k < 0) k = this.unitKeys.indexOf('pass');
      this.unitGates[k] += inst.gateEnd - inst.gateStart;
      for (let g = inst.gateStart; g < inst.gateEnd; g++) this.unitOfGate[g] = k;
    }
    const rest = nl.gateCount - this.unitGates.reduce((s, x) => s + x, 0);
    if (rest > 0) {
      this.unitKeys.push('other');
      this.unitGates.push(rest);
      for (let g = 0; g < nl.gateCount; g++) if (this.unitOfGate[g] < 0) this.unitOfGate[g] = this.unitKeys.length - 1;
    }
  }

  get gateCount(): number {
    return this.alu.gateCount;
  }

  /** 입력을 넣고, 게이트 지연마다 상태를 기록하며 안정될 때까지 진행한다. */
  run(op: number, a: number, b: number, cin: number, from: 'zero' | 'prev' = 'zero'): AluRun {
    const alu = this.alu;
    const s = alu.sim;
    const p = alu.pins;
    const nl = alu.nl;
    a &= 0xffff;
    b &= 0xffff;
    cin &= 1;
    if (from === 'zero') {
      s.setBus(p.a, 0);
      s.setBus(p.b, 0);
      s.setBus(p.op, ALUOP.ADD);
      s.set(p.cin, 0);
      if (!s.settle(100000).stable) throw new Error('ALU network did not settle');
    }
    const gateCount = nl.gateCount;
    const prevOut = new Uint8Array(gateCount);
    for (let g = 0; g < gateCount; g++) prevOut[g] = s.get(nl.go[g]);
    const toggles = new Array<number>(this.unitKeys.length).fill(0);

    const start = s.time;
    const ev0 = s.evaluations;
    s.setBus(p.a, a);
    s.setBus(p.b, b);
    s.setBus(p.op, op);
    s.set(p.cin, cin);

    const frames: AluFrame[] = [this.frame(0, 0)];
    let steps = 0;
    while (s.pending > 0 && steps < 4096) {
      const ch = s.step();
      steps++;
      for (let g = 0; g < gateCount; g++) {
        const v = s.get(nl.go[g]);
        if (v !== prevOut[g]) {
          prevOut[g] = v;
          toggles[this.unitOfGate[g]]++;
        }
      }
      frames.push(this.frame(steps, ch));
    }
    if (s.pending > 0) throw new Error('ALU network did not settle');

    const gate: AluResult = { r: s.getBus(p.r), z: s.get(p.z), n: s.get(p.n), c: s.get(p.c), v: s.get(p.v) };
    const fast = fastAlu(op, a, b, cin);
    const same = gate.r === fast.r && gate.z === fast.z && gate.n === fast.n && gate.c === fast.c && gate.v === fast.v;
    const t = s.t;
    const rep = s.c.rep;
    const rel = (net: number) => Math.max(-1, t[rep[net]] - start);
    const sel = unitFor(op);
    return {
      op,
      a,
      b,
      cin,
      gate,
      fast,
      same,
      steps,
      evaluations: s.evaluations - ev0,
      toggles: toggles.reduce((x, y) => x + y, 0),
      frames,
      bits: this.faNets.map((f) => ({
        a: s.get(f.a),
        b: s.get(f.b),
        cin: s.get(f.cin),
        sum: s.get(f.sum),
        cout: s.get(f.cout),
        tSum: rel(f.sum),
        tCout: rel(f.cout),
      })),
      tR: p.r.map((net) => rel(net)),
      bInv: s.getBus(p.adder.bInv),
      cinAdder: s.get(p.adder.cinAdder),
      units: this.unitKeys.map((k, i) => ({
        key: k,
        label: UNIT_ORDER.find((u) => u[0] === k)?.[1] ?? '기타 배선',
        en: UNIT_ORDER.find((u) => u[0] === k)?.[2] ?? 'other',
        gates: this.unitGates[i],
        toggles: toggles[i],
        selected: k === sel || k === 'select' || k === 'flags',
      })),
      from,
    };
  }

  private frame(t: number, changes: number): AluFrame {
    const s = this.alu.sim;
    const p = this.alu.pins;
    const nl = this.alu.nl;
    let sum = 0;
    let cout = 0;
    this.faNets.forEach((f, i) => {
      sum |= s.get(f.sum) << i;
      cout |= s.get(f.cout) << i;
    });
    const fa = new Uint8Array(16 * 15 * 3);
    this.fullAdders.forEach((f, i) => {
      for (let g = f.gateStart, k = 0; g < f.gateEnd && k < 15; g++, k++) {
        const o = (i * 15 + k) * 3;
        fa[o] = s.get(nl.ga[g]);
        fa[o + 1] = s.get(nl.gb[g]);
        fa[o + 2] = s.get(nl.go[g]);
      }
    });
    const flags = (s.get(p.z) ? F.Z : 0) | (s.get(p.c) ? F.C : 0) | (s.get(p.n) ? F.N : 0) | (s.get(p.v) ? F.V : 0);
    return { t, r: s.getBus(p.r) >>> 0, sum: sum >>> 0, cout: cout >>> 0, flags, bInv: s.getBus(p.adder.bInv) >>> 0, cin0: s.get(p.adder.cinAdder), changes, fa };
  }

  /**
   * 두 구현 비교: 무작위 입력(경계값 섞음)을 게이트 ALU와 고속 CPU의 aluPacked에 넣어 다섯 출력(R Z N C V)을 맞춰 본다.
   * 시간을 따로 재므로 두 구현의 속도도 함께 나온다.
   */
  compare(n: number, rnd: () => number): CompareChunk {
    const EDGE = [0, 1, 2, 0x7fff, 0x8000, 0x8001, 0xfffe, 0xffff, 0x00ff, 0xff00, 0x5555, 0xaaaa];
    const pick = () => {
      const x = rnd();
      if (x < 0.3) return EDGE[Math.floor(rnd() * EDGE.length)];
      if (x < 0.4) return Math.floor(rnd() * 16);
      return Math.floor(rnd() * 0x10000);
    };
    const ops = [ALUOP.ADD, ALUOP.ADC, ALUOP.SUB, ALUOP.SBC, ALUOP.AND, ALUOP.OR, ALUOP.XOR, ALUOP.NOT, ALUOP.SHL, ALUOP.SHR, ALUOP.SAR, ALUOP.PASSA, ALUOP.PASSB];
    const cases: [number, number, number, number][] = [];
    for (let i = 0; i < n; i++) cases.push([ops[Math.floor(rnd() * ops.length)], pick(), pick(), rnd() < 0.5 ? 0 : 1]);
    const g0 = performance.now();
    const gates = cases.map(([op, a, b, c]) => this.alu.compute(op, a, b, c));
    const g1 = performance.now();
    const refs = cases.map(([op, a, b, c]) => fastAlu(op, a, b, c));
    const g2 = performance.now();
    const bad: CompareChunk['bad'] = [];
    cases.forEach((c, i) => {
      const x = gates[i];
      const y = refs[i];
      if (x.r !== y.r || x.z !== y.z || x.n !== y.n || x.c !== y.c || x.v !== y.v) bad.push({ op: c[0], a: c[1], b: c[2], cin: c[3], gate: x, fast: y });
    });
    return { n, gateMs: g1 - g0, fastMs: g2 - g1, bad };
  }
}

export interface CompareChunk {
  n: number;
  gateMs: number;
  fastMs: number;
  bad: { op: number; a: number; b: number; cin: number; gate: AluResult; fast: AluResult }[];
}

/** 시드가 있는 의사 난수(mulberry32). 같은 시드면 같은 비교 입력. */
export function seeded(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (x + 0x6d2b79f5) >>> 0;
    let t = x;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
