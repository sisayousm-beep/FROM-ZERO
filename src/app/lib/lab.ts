/**
 * Circuit Lab model (§3). A lab circuit is a list of placed parts and wires;
 * to simulate it we build a real Netlist out of the same chip functions the
 * CPU's ALU and registers are made of (chips.ts), so every part — from a
 * single NAND to a D flip-flop — is NAND gates underneath, and run it on the
 * event-driven Sim. Feedback is allowed (latches need it); a loop that never
 * settles is reported as oscillating instead of hanging the page, because
 * Sim.settle() works within a step budget.
 */
import { compile, HIGH, LOW, Netlist, type Compiled, type Net } from '../../core/logic/netlist';
import { Sim } from '../../core/logic/sim';
import {
  AND,
  COMPARATOR,
  DECODER,
  DFF,
  DLATCH,
  DMUX,
  ENCODER,
  FULLADDER,
  HALFADDER,
  MUX,
  NOR,
  NOT,
  OR,
  SRLATCH,
  XNOR,
  XOR,
} from '../../core/logic/chips';
import type { GateValue } from '../components/GateGraph';

export type PartKind =
  | 'in'
  | 'clock'
  | 'const0'
  | 'const1'
  | 'out'
  | 'hex'
  | 'nand'
  | 'not'
  | 'and'
  | 'or'
  | 'nor'
  | 'xor'
  | 'xnor'
  | 'mux'
  | 'dmux'
  | 'dec2'
  | 'enc4'
  | 'cmp2'
  | 'ha'
  | 'fa'
  | 'sr'
  | 'dlatch'
  | 'dff';

export interface PartDef {
  name: string;
  /** Text drawn on the part. */
  short: string;
  layer: 'L0' | 'L1' | 'L2' | 'L3';
  inputs: string[];
  outputs: string[];
  desc: string;
  /** Build the part from NAND-based chips; returns its output nets. */
  build?: (nl: Netlist, ins: Net[]) => Net[];
}

export const PART_DEFS: Record<PartKind, PartDef> = {
  in: { name: '스위치', short: 'IN', layer: 'L0', inputs: [], outputs: ['out'], desc: '누를 때마다 0과 1이 바뀝니다. 회로의 입력입니다.' },
  clock: { name: '클록', short: 'CLK', layer: 'L3', inputs: [], outputs: ['out'], desc: '정해진 빠르기로 0과 1을 번갈아 냅니다.' },
  const0: { name: '상수 0', short: '0', layer: 'L0', inputs: [], outputs: ['out'], desc: '언제나 0 (접지).' },
  const1: { name: '상수 1', short: '1', layer: 'L0', inputs: [], outputs: ['out'], desc: '언제나 1 (전원).' },
  out: { name: '램프', short: 'OUT', layer: 'L0', inputs: ['in'], outputs: [], desc: '입력이 1이면 켜집니다.' },
  hex: { name: '16진 표시기', short: 'HEX', layer: 'L0', inputs: ['b0', 'b1', 'b2', 'b3'], outputs: [], desc: '4비트(b0이 가장 낮은 자리)를 0–F 한 글자로 보여 줍니다.' },
  nand: { name: 'NAND', short: 'NAND', layer: 'L1', inputs: ['a', 'b'], outputs: ['out'], desc: '둘 다 1일 때만 0. 이 실험실의 모든 부품은 이 게이트로 만들어집니다.', build: (nl, [a, b]) => [nl.nand(a, b)] },
  not: { name: 'NOT', short: 'NOT', layer: 'L1', inputs: ['in'], outputs: ['out'], desc: 'NAND 1개: 두 입력을 묶은 NAND.', build: (nl, [a]) => [NOT(nl, a)] },
  and: { name: 'AND', short: 'AND', layer: 'L1', inputs: ['a', 'b'], outputs: ['out'], desc: 'NAND 2개: NAND 뒤에 NOT.', build: (nl, [a, b]) => [AND(nl, a, b)] },
  or: { name: 'OR', short: 'OR', layer: 'L1', inputs: ['a', 'b'], outputs: ['out'], desc: 'NAND 3개: 두 입력을 뒤집어 NAND.', build: (nl, [a, b]) => [OR(nl, a, b)] },
  nor: { name: 'NOR', short: 'NOR', layer: 'L1', inputs: ['a', 'b'], outputs: ['out'], desc: 'NAND 4개: OR 뒤에 NOT.', build: (nl, [a, b]) => [NOR(nl, a, b)] },
  xor: { name: 'XOR', short: 'XOR', layer: 'L1', inputs: ['a', 'b'], outputs: ['out'], desc: 'NAND 4개: 두 입력이 다를 때 1.', build: (nl, [a, b]) => [XOR(nl, a, b)] },
  xnor: { name: 'XNOR', short: 'XNOR', layer: 'L1', inputs: ['a', 'b'], outputs: ['out'], desc: 'NAND 5개: 두 입력이 같을 때 1.', build: (nl, [a, b]) => [XNOR(nl, a, b)] },
  mux: { name: '멀티플렉서', short: 'MUX', layer: 'L2', inputs: ['a', 'b', 'sel'], outputs: ['out'], desc: 'sel이 0이면 a, 1이면 b를 내보냅니다.', build: (nl, [a, b, s]) => [MUX(nl, a, b, s)] },
  dmux: { name: '디멀티플렉서', short: 'DMUX', layer: 'L2', inputs: ['in', 'sel'], outputs: ['a', 'b'], desc: '입력을 sel에 따라 a 또는 b로 보냅니다.', build: (nl, [i, s]) => DMUX(nl, i, s) },
  dec2: { name: '디코더 2→4', short: 'DEC', layer: 'L2', inputs: ['s0', 's1'], outputs: ['y0', 'y1', 'y2', 'y3'], desc: '두 비트가 나타내는 번호의 출력 하나만 1이 됩니다.', build: (nl, ins) => DECODER(nl, ins) },
  enc4: { name: '인코더 4→2', short: 'ENC', layer: 'L2', inputs: ['i0', 'i1', 'i2', 'i3'], outputs: ['o0', 'o1', 'valid'], desc: '1인 입력의 번호를 두 비트로 냅니다.', build: (nl, ins) => { const e = ENCODER(nl, ins); return [...e.out, e.valid]; } },
  cmp2: { name: '비교기 2비트', short: 'CMP', layer: 'L2', inputs: ['a0', 'a1', 'b0', 'b1'], outputs: ['eq', 'lt', 'gt'], desc: '두 2비트 수 a, b를 비교합니다 (부호 없음).', build: (nl, [a0, a1, b0, b1]) => { const c = COMPARATOR(nl, [a0, a1], [b0, b1]); return [c.eq, c.lt, c.gt]; } },
  ha: { name: '반가산기', short: 'HA', layer: 'L2', inputs: ['a', 'b'], outputs: ['sum', 'carry'], desc: '한 자리 덧셈: XOR이 합, AND가 올림.', build: (nl, [a, b]) => { const h = HALFADDER(nl, a, b); return [h.sum, h.carry]; } },
  fa: { name: '전가산기', short: 'FA', layer: 'L2', inputs: ['a', 'b', 'cin'], outputs: ['sum', 'cout'], desc: '아래 자리 올림까지 세 비트를 더합니다. 16개를 이으면 CPU의 덧셈기.', build: (nl, [a, b, c]) => { const f = FULLADDER(nl, a, b, c); return [f.sum, f.carry]; } },
  sr: { name: 'SR 래치', short: 'SR', layer: 'L3', inputs: ['S̄', 'R̄'], outputs: ['Q', 'Q̄'], desc: 'NAND 2개를 엇갈려 이은 1비트 기억 소자. S̄=0이면 1, R̄=0이면 0을 기억.', build: (nl, [s, r]) => { const l = SRLATCH(nl, s, r); return [l.q, l.qn]; } },
  dlatch: { name: 'D 래치', short: 'D-L', layer: 'L3', inputs: ['D', 'EN'], outputs: ['Q', 'Q̄'], desc: 'EN이 1인 동안 D를 따라가고, 0이 되면 마지막 값을 붙잡습니다.', build: (nl, [d, en]) => { const l = DLATCH(nl, d, en); return [l.q, l.qn]; } },
  dff: { name: 'D 플립플롭', short: 'DFF', layer: 'L3', inputs: ['D', 'CLK'], outputs: ['Q', 'Q̄'], desc: 'CLK가 0→1로 오르는 순간의 D를 기억합니다. 레지스터의 한 비트.', build: (nl, [d, c]) => { const f = DFF(nl, d, c); return [f.q, f.qn]; } },
};

export interface Part {
  id: string;
  kind: PartKind;
  x: number;
  y: number;
  label?: string;
  /** Switch position / clock level. */
  value?: number;
  /** Clock half-period in ms. */
  period?: number;
}

export interface PinRef {
  part: string;
  pin: number;
}

export interface Wire {
  id: string;
  /** An output pin. */
  from: PinRef;
  /** An input pin. */
  to: PinRef;
}

export interface Circuit {
  name?: string;
  parts: Part[];
  wires: Wire[];
}

export interface LabIssue {
  level: 'error' | 'warn';
  msg: string;
  part?: string;
}

/**
 * 부품 대신 쓰는 회로 (누적 구축). Journey에서 학습자가 만든 회로가 시험을
 * 통과하면, 다음 실습에서 같은 종류의 부품(예: XOR)은 기준 칩 대신 그 회로로
 * 만들어집니다. 회로의 입력 단자('in' 부품의 이름)와 출력 단자('out' 부품의
 * 이름)가 부품의 핀에 순서대로 이어집니다.
 */
export interface PartOverride {
  circuit: Circuit;
  /** 부품의 입력 핀 i ↔ 이 이름의 입력 단자. */
  inputs: string[];
  /** 부품의 출력 핀 i ↔ 이 이름의 출력 단자. */
  outputs: string[];
}
export type Overrides = Partial<Record<PartKind, PartOverride>>;

const MAX_NESTING = 8;

/** 부품 하나를 NAND 망으로 만든다: 바꿔 쓸 회로가 있으면 그것으로, 없으면 기준 칩으로. */
function buildPart(nl: Netlist, kind: PartKind, ins: Net[], overrides: Overrides, depth: number): Net[] {
  const ov = overrides[kind];
  if (ov) {
    // 자기 자신 안에서 같은 종류를 다시 바꿔 쓰지 않는다 (무한히 들어가지 않도록)
    const rest: Overrides = { ...overrides };
    delete rest[kind];
    return instantiate(nl, ov, ins, rest, depth + 1);
  }
  const def = PART_DEFS[kind];
  return def.build ? def.build(nl, ins) : [];
}

/** 회로를 부품처럼 netlist 안에 펼친다. 돌려주는 값은 출력 단자들의 전선. */
export function instantiate(nl: Netlist, ov: PartOverride, ins: Net[], overrides: Overrides = {}, depth = 0): Net[] {
  if (depth > MAX_NESTING) throw new Error('부품 안에 부품이 너무 깊이 들어 있습니다');
  const c = ov.circuit;
  const inNets = new Map<string, Net[]>();
  const outNets = new Map<string, Net[]>();
  for (const p of c.parts) {
    const def = PART_DEFS[p.kind];
    if (!def) continue;
    const pins = def.inputs.map(() => nl.net());
    inNets.set(p.id, pins);
    let outs: Net[];
    if (p.kind === 'in') {
      const k = ov.inputs.indexOf(p.label ?? p.id);
      outs = [k >= 0 && k < ins.length ? ins[k] : LOW];
    } else if (p.kind === 'clock' || p.kind === 'const0') outs = [LOW];
    else if (p.kind === 'const1') outs = [HIGH];
    else outs = buildPart(nl, p.kind, pins, overrides, depth);
    outNets.set(p.id, outs);
  }
  const driven = new Set<string>();
  for (const w of c.wires) {
    const src = outNets.get(w.from.part)?.[w.from.pin];
    const dst = inNets.get(w.to.part)?.[w.to.pin];
    const key = w.to.part + ':' + w.to.pin;
    if (src === undefined || dst === undefined || driven.has(key)) continue;
    driven.add(key);
    nl.alias(src, dst);
  }
  return ov.outputs.map((name) => {
    const p = c.parts.find((q) => q.kind === 'out' && (q.label ?? q.id) === name);
    return p ? inNets.get(p.id)![0] : LOW;
  });
}

/** A circuit turned into a netlist and running on the gate simulator. */
export class LabSim {
  readonly nl = new Netlist();
  readonly c: Compiled;
  readonly sim: Sim;
  readonly inNets = new Map<string, Net[]>();
  readonly outNets = new Map<string, Net[]>();
  /** NAND gates [start, end) that make up each part. */
  readonly gateRange = new Map<string, [number, number]>();
  readonly drivers = new Map<string, Net>();
  stable = true;
  lastSteps = 0;
  readonly issues: LabIssue[] = [];
  readonly hasLoop: boolean;

  constructor(
    readonly circuit: Circuit,
    readonly overrides: Overrides = {},
  ) {
    const nl = this.nl;
    for (const p of circuit.parts) {
      const def = PART_DEFS[p.kind];
      if (!def) continue;
      const ins = def.inputs.map((_, i) => nl.net(`${p.id}.in${i}`));
      this.inNets.set(p.id, ins);
      const g0 = nl.gateCount;
      let outs: Net[] = [];
      if (p.kind === 'in' || p.kind === 'clock') {
        const n = nl.input(p.id);
        this.drivers.set(p.id, n);
        outs = [n];
      } else if (p.kind === 'const0' || p.kind === 'const1') {
        const n = nl.net(p.id);
        nl.alias(n, p.kind === 'const1' ? HIGH : LOW);
        outs = [n];
      } else if (def.build || overrides[p.kind]) {
        nl.begin('Part', {}, p.id);
        outs = buildPart(nl, p.kind, ins, overrides, 0);
        nl.end({ out: outs });
      }
      this.outNets.set(p.id, outs);
      this.gateRange.set(p.id, [g0, nl.gateCount]);
    }
    const byId = new Map(circuit.parts.map((p) => [p.id, p]));
    const driven = new Set<string>();
    for (const w of circuit.wires) {
      const src = this.outNets.get(w.from.part)?.[w.from.pin];
      const dst = this.inNets.get(w.to.part)?.[w.to.pin];
      if (src === undefined || dst === undefined) continue;
      const key = w.to.part + ':' + w.to.pin;
      if (driven.has(key)) {
        this.issues.push({ level: 'error', msg: `${label(byId.get(w.to.part))}의 입력 ${pinName(byId.get(w.to.part), w.to.pin)}에 선이 둘 이상 연결되었습니다 (합선).`, part: w.to.part });
        continue;
      }
      driven.add(key);
      nl.alias(src, dst);
    }
    this.c = compile(nl);
    for (const p of circuit.parts) {
      const def = PART_DEFS[p.kind];
      def?.inputs.forEach((_, i) => {
        if (!driven.has(p.id + ':' + i))
          this.issues.push({ level: 'warn', msg: `${label(p)}의 입력 ${def.inputs[i]}이(가) 연결되지 않아 0으로 읽힙니다.`, part: p.id });
      });
    }
    if (this.c.conflicts.length) this.issues.push({ level: 'error', msg: `한 전선에 출력이 둘 이상 연결되었습니다 (${this.c.conflicts.length}곳).` });
    this.hasLoop = findLoop(circuit);
    this.sim = new Sim(this.c);
    this.powerOn();
  }

  /**
   * Power on with the switches already in place: a deterministic relaxation
   * (as for the chip library's latches) instead of releasing every input in
   * the same instant, which would race a latch made of separate NANDs.
   */
  powerOn(): boolean {
    this.sim.reset();
    for (const p of this.circuit.parts) if (p.kind === 'in' || p.kind === 'clock') this.sim.set(this.drivers.get(p.id)!, p.value ?? 0);
    this.sim.relax();
    return this.settle();
  }

  /** Let the network settle (bounded: an oscillating loop cannot hang the page). */
  settle(max = 4000): boolean {
    const r = this.sim.settle(max);
    this.stable = r.stable;
    this.lastSteps = r.steps;
    return r.stable;
  }

  /** One gate delay; returns the number of nets that changed. */
  step(): number {
    const n = this.sim.step();
    this.stable = n === 0;
    return n;
  }

  setInput(partId: string, v: number): void {
    const n = this.drivers.get(partId);
    if (n !== undefined) this.sim.set(n, v);
  }

  outValue(partId: string, pin: number): number {
    const n = this.outNets.get(partId)?.[pin];
    return n === undefined ? 0 : this.sim.get(n);
  }

  inValue(partId: string, pin: number): number {
    const n = this.inNets.get(partId)?.[pin];
    return n === undefined ? 0 : this.sim.get(n);
  }

  get gateCount(): number {
    return this.c.gateCount;
  }

  /** The NANDs inside one part, wired as the netlist wires them, with their current values. */
  internals(partId: string): {
    topology: (string | number)[][];
    gates: GateValue[];
    pins: { name: string; value: number }[];
    outputs: { name: string; gate: number }[];
  } | null {
    const range = this.gateRange.get(partId);
    const part = this.circuit.parts.find((p) => p.id === partId);
    if (!range || !part) return null;
    const [g0, g1] = range;
    if (g1 <= g0) return null;
    const def = PART_DEFS[part.kind];
    const rep = this.c.rep;
    const src = new Map<number, string | number>();
    src.set(rep[LOW], '0');
    src.set(rep[HIGH], '1');
    const ins = this.inNets.get(partId)!;
    ins.forEach((n, i) => src.set(rep[n], def.inputs[i]));
    for (let g = g0; g < g1; g++) src.set(rep[this.nl.go[g]], g - g0);
    const name = (n: number) => src.get(rep[n]) ?? '?';
    const topology: (string | number)[][] = [];
    const gates: GateValue[] = [];
    for (let g = g0; g < g1; g++) {
      topology.push([name(this.nl.ga[g]), name(this.nl.gb[g])]);
      gates.push({ a: this.sim.get(this.nl.ga[g]), b: this.sim.get(this.nl.gb[g]), out: this.sim.get(this.nl.go[g]) });
    }
    const usedConst = topology.flat().filter((s) => s === '0' || s === '1') as string[];
    const pins = [
      ...def.inputs.map((n, i) => ({ name: n, value: this.sim.get(ins[i]) })),
      ...[...new Set(usedConst)].map((c) => ({ name: c, value: +c })),
    ];
    const outs = this.outNets.get(partId)!;
    const outputs = outs
      .map((n, i) => ({ name: def.outputs[i], gate: name(n) }))
      .filter((o): o is { name: string; gate: number } => typeof o.gate === 'number');
    return { topology, gates, pins, outputs };
  }
}

function label(p?: Part): string {
  if (!p) return '?';
  return p.label || `${PART_DEFS[p.kind].short} ${p.id}`;
}

function pinName(p: Part | undefined, i: number): string {
  return p ? (PART_DEFS[p.kind].inputs[i] ?? String(i)) : String(i);
}

/** Is there a path from some part back to itself (feedback)? */
export function findLoop(c: Circuit): boolean {
  const next = new Map<string, string[]>();
  for (const w of c.wires) next.set(w.from.part, [...(next.get(w.from.part) ?? []), w.to.part]);
  const state = new Map<string, number>(); // 1 = on stack, 2 = done
  const visit = (id: string): boolean => {
    const s = state.get(id);
    if (s === 1) return true;
    if (s === 2) return false;
    state.set(id, 1);
    for (const n of next.get(id) ?? []) if (visit(n)) return true;
    state.set(id, 2);
    return false;
  };
  // parts that hold state inside (latches) count as loops too
  if (c.parts.some((p) => p.kind === 'sr' || p.kind === 'dlatch' || p.kind === 'dff')) return true;
  return c.parts.some((p) => visit(p.id));
}

export interface TruthTable {
  inputs: string[];
  outputs: string[];
  rows: { in: number[]; out: (number | null)[] }[];
  /** True when some row did not settle (oscillation). */
  unstable: boolean;
}

/**
 * Enumerate every combination of the switches (≤ 8) and read every lamp,
 * each row from a fresh power-on so stored state cannot leak between rows.
 */
export function truthTable(c: Circuit, overrides: Overrides = {}): TruthTable | null {
  const ins0 = c.parts.filter((p) => p.kind === 'in' || p.kind === 'clock');
  const outs = c.parts.filter((p) => p.kind === 'out' || p.kind === 'hex');
  if (!ins0.length || !outs.length || ins0.length > 8) return null;
  const rows: TruthTable['rows'] = [];
  let unstable = false;
  // work on a copy: the rows move the switches
  c = { ...c, parts: c.parts.map((p) => ({ ...p })) };
  const lab = new LabSim(c, overrides);
  const ins = c.parts.filter((p) => p.kind === 'in' || p.kind === 'clock');
  for (let k = 0; k < 1 << ins.length; k++) {
    ins.forEach((p, i) => (p.value = (k >> (ins.length - 1 - i)) & 1));
    const ok = lab.powerOn();
    if (!ok) unstable = true;
    rows.push({
      in: ins.map((_, i) => (k >> (ins.length - 1 - i)) & 1),
      out: outs.map((p) => (ok ? readOut(lab, p) : null)),
    });
  }
  return { inputs: ins.map((p) => p.label || p.id), outputs: outs.map((p) => p.label || p.id), rows, unstable };
}

/** A lamp's value, or a hex display's 4-bit number. */
export function readOut(lab: LabSim, p: Part): number {
  if (p.kind === 'hex') return [0, 1, 2, 3].reduce((v, i) => v | (lab.inValue(p.id, i) << i), 0);
  return lab.inValue(p.id, 0);
}

// ── storage ─────────────────────────────────────────────────────────

const CUR = 'fz.lab.current';
const SAVES = 'fz.lab.saves';

export function loadCurrent(): Circuit | null {
  try {
    const s = localStorage.getItem(CUR);
    return s ? validateCircuit(JSON.parse(s)) : null;
  } catch {
    return null;
  }
}

export function saveCurrent(c: Circuit): void {
  try {
    localStorage.setItem(CUR, JSON.stringify(c));
  } catch {
    /* storage full or blocked: the circuit stays in memory */
  }
}

export function listSaves(): Record<string, Circuit> {
  try {
    return JSON.parse(localStorage.getItem(SAVES) ?? '{}');
  } catch {
    return {};
  }
}

export function putSave(name: string, c: Circuit | null): void {
  const all = listSaves();
  if (c) all[name] = { ...c, name };
  else delete all[name];
  localStorage.setItem(SAVES, JSON.stringify(all));
}

/** Check a circuit read from a file or storage; throws with a reason if it is not one. */
export function validateCircuit(x: unknown): Circuit {
  const c = x as Circuit;
  if (!c || !Array.isArray(c.parts) || !Array.isArray(c.wires)) throw new Error('회로 파일이 아닙니다 (parts, wires가 없음)');
  const ids = new Set<string>();
  for (const p of c.parts) {
    if (typeof p.id !== 'string' || !(p.kind in PART_DEFS) || typeof p.x !== 'number' || typeof p.y !== 'number') throw new Error('알 수 없는 부품: ' + JSON.stringify(p).slice(0, 80));
    if (ids.has(p.id)) throw new Error('부품 번호가 겹칩니다: ' + p.id);
    ids.add(p.id);
  }
  for (const w of c.wires) {
    if (!ids.has(w.from?.part) || !ids.has(w.to?.part)) throw new Error('없는 부품에 연결된 선이 있습니다');
    const f = PART_DEFS[c.parts.find((p) => p.id === w.from.part)!.kind];
    const t = PART_DEFS[c.parts.find((p) => p.id === w.to.part)!.kind];
    if (w.from.pin < 0 || w.from.pin >= f.outputs.length || w.to.pin < 0 || w.to.pin >= t.inputs.length) throw new Error('잘못된 핀 번호가 있습니다');
  }
  return { name: c.name, parts: c.parts.map((p) => ({ ...p })), wires: c.wires.map((w) => ({ ...w, from: { ...w.from }, to: { ...w.to } })) };
}

export function nextId(c: Circuit, prefix: string): string {
  let i = 1;
  const ids = new Set([...c.parts.map((p) => p.id), ...c.wires.map((w) => w.id)]);
  while (ids.has(prefix + i)) i++;
  return prefix + i;
}
