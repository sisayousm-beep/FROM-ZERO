/**
 * Journey 채점기. 모든 채점은 '동작'을 봅니다: 학습자가 만든 회로나 프로그램을
 * 이 컴퓨터의 엔진(게이트 시뮬레이터, CPU, 어셈블러, 컴파일러, 운영체제)으로
 * 실제로 돌려 보고, 나온 값을 기대 값과 비교합니다. 정답 회로와 모양이
 * 같은지는 보지 않으므로, 다른 방법으로 만들어도 동작이 맞으면 통과입니다.
 */
import { LabSim, PART_DEFS, readOut, type Circuit, type Overrides, type Part, type PartKind } from '../lib/lab';
import { assemble } from '../../core/asm/assembler';
import { build as buildSeed, formatDiagnostic } from '../../core/seed/compiler';
import { Machine } from '../../core/machine/machine';
import { FastCPU } from '../../core/cpu/fast';
import { MicroCPU, type CycleRecord } from '../../core/cpu/micro';
import { classify, MEM } from '../../core/isa/isa';
import type { MicroOp } from '../../core/cpu/microcode';
import { GateALU } from '../../core/logic/alu';
import { compileProgram, programImage, USER_ORIGIN } from '../../sys/build';
import { DawnVM, diskWith } from '../../sys/headless';

export interface CaseResult {
  label: string;
  ok: boolean;
  expected: string;
  actual: string;
}

export interface Grade {
  ok: boolean;
  /** 시험 사례마다의 결과. */
  cases: CaseResult[];
  /** 사례를 돌리기 전에 찾은 문제 (단자가 없음, 쓸 수 없는 부품 등). */
  problems: string[];
  summary: string;
}

const passFail = (cases: CaseResult[], problems: string[], what: string): Grade => {
  const good = cases.filter((c) => c.ok).length;
  const ok = problems.length === 0 && cases.length > 0 && good === cases.length;
  const summary = problems.length && !cases.length ? problems[0] : `${what} ${cases.length}개 중 ${good}개가 맞습니다.`;
  return { ok, cases, problems, summary };
};

// ── 회로 ─────────────────────────────────────────────────────────

export interface SeqStep {
  /** 이 단계에서 바꿀 입력. */
  set: Record<string, number>;
  /** 이 단계 뒤에 확인할 출력 (없으면 확인하지 않음). */
  expect?: Record<string, number>;
  /** 이 단계의 뜻 (예: '설정', '유지'). */
  note: string;
}

export interface CircuitSpec {
  /** 입력 단자('in' 부품)의 이름, 부품으로 쓸 때의 핀 순서. */
  inputs: string[];
  outputs: string[];
  /** 조합 회로: 입력 비트(inputs 순서) → 기대 출력 비트(outputs 순서). */
  fn?: (ins: number[]) => number[];
  /** 순차 회로: 전원을 켠 뒤 차례로 적용할 단계. */
  seq?: SeqStep[];
  /** 놓을 수 있는 부품 (단자와 상수는 언제나 됨). */
  allowed: PartKind[];
  /** NAND 게이트 수의 상한 (도전 과제). */
  maxNand?: number;
}

const ALWAYS: PartKind[] = ['in', 'out', 'const0', 'const1'];

function terminal(c: Circuit, kind: 'in' | 'out', name: string): Part[] {
  return c.parts.filter((p) => p.kind === kind && (p.label ?? p.id) === name);
}

const bits = (names: string[], vals: number[]) => names.map((n, i) => `${n}=${vals[i]}`).join(' ');

/** 회로를 채점한다. overrides: 학습자가 앞에서 만든 부품 (누적 구축). */
export function gradeCircuit(c: Circuit, spec: CircuitSpec, overrides: Overrides = {}): Grade & { nand: number } {
  const problems: string[] = [];
  for (const n of spec.inputs) {
    const t = terminal(c, 'in', n);
    if (t.length === 0) problems.push(`입력 단자 ${n}이(가) 없습니다.`);
    if (t.length > 1) problems.push(`입력 단자 ${n}이(가) ${t.length}개 있습니다.`);
  }
  for (const n of spec.outputs) {
    const t = terminal(c, 'out', n);
    if (t.length === 0) problems.push(`출력 단자 ${n}이(가) 없습니다.`);
    if (t.length > 1) problems.push(`출력 단자 ${n}이(가) ${t.length}개 있습니다.`);
  }
  const extraIns = c.parts.filter((p) => (p.kind === 'in' || p.kind === 'clock') && !spec.inputs.includes(p.label ?? p.id));
  if (extraIns.length) problems.push(`이 실습의 입력은 ${spec.inputs.join(', ')}뿐입니다. 스위치 ${extraIns.map((p) => p.label ?? p.id).join(', ')}을(를) 지우세요.`);
  const banned = [...new Set(c.parts.filter((p) => !ALWAYS.includes(p.kind) && !spec.allowed.includes(p.kind)).map((p) => p.kind))];
  if (banned.length) problems.push(`이 실습에서는 ${spec.allowed.map((k) => PART_DEFS[k].short).join(', ')}만 쓸 수 있습니다 (지금 ${banned.map((k) => PART_DEFS[k].short).join(', ')}이(가) 있음).`);

  let lab: LabSim;
  try {
    lab = new LabSim(structuredClone(c), overrides);
  } catch (e) {
    return { ok: false, cases: [], problems: [...problems, String((e as Error).message ?? e)], summary: '회로를 만들 수 없습니다.', nand: 0 };
  }
  for (const i of lab.issues) if (i.level === 'error') problems.push(i.msg);
  const nand = lab.gateCount;
  if (spec.maxNand !== undefined && nand > spec.maxNand) problems.push(`NAND 게이트가 ${nand}개입니다. ${spec.maxNand}개 이하로 만들어야 합니다.`);
  if (problems.length) return { ...passFail([], problems, ''), nand };

  const inPart = (n: string) => terminal(lab.circuit, 'in', n)[0];
  const outPart = (n: string) => terminal(lab.circuit, 'out', n)[0];
  const cases: CaseResult[] = [];

  if (spec.fn) {
    const k = spec.inputs.length;
    for (let row = 0; row < 1 << k; row++) {
      const ins = spec.inputs.map((_, i) => (row >> (k - 1 - i)) & 1);
      spec.inputs.forEach((n, i) => (inPart(n).value = ins[i]));
      // 줄마다 전원을 새로 켠다: 앞 줄의 상태가 섞이지 않도록 (진리표 만들기와 같은 방법)
      const stable = lab.powerOn();
      const want = spec.fn(ins);
      const got = spec.outputs.map((n) => readOut(lab, outPart(n)));
      cases.push({
        label: bits(spec.inputs, ins),
        ok: stable && want.every((v, i) => v === got[i]),
        expected: bits(spec.outputs, want),
        actual: stable ? bits(spec.outputs, got) : '안정되지 않음 (진동)',
      });
    }
    return { ...passFail(cases, [], '입력 조합'), nand };
  }

  // 순차 회로: 전원을 한 번 켜고 단계를 차례로 적용한다
  for (const n of spec.inputs) inPart(n).value = 0;
  const first = spec.seq?.[0]?.set ?? {};
  for (const [n, v] of Object.entries(first)) inPart(n).value = v;
  lab.powerOn();
  let step = 0;
  for (const s of spec.seq ?? []) {
    step++;
    for (const [n, v] of Object.entries(s.set)) {
      const p = inPart(n);
      p.value = v;
      lab.setInput(p.id, v);
    }
    const stable = lab.settle();
    if (!s.expect) continue;
    const names = Object.keys(s.expect);
    const want = names.map((n) => s.expect![n]);
    const got = names.map((n) => readOut(lab, outPart(n)));
    cases.push({
      label: `${step}. ${Object.entries(s.set).map(([n, v]) => `${n}=${v}`).join(' ')} (${s.note})`,
      ok: stable && want.every((v, i) => v === got[i]),
      expected: bits(names, want),
      actual: stable ? bits(names, got) : '안정되지 않음 (진동)',
    });
  }
  return { ...passFail(cases, [], '단계'), nand };
}

// ── 어셈블리 ─────────────────────────────────────────────────────

export interface AsmTest {
  /** R1..R6에 넣어 둘 값. */
  regs: Record<number, number>;
  /** 미리 채워 둘 메모리. */
  mem?: { addr: number; words: number[] };
  /** 기대하는 R0 (16비트, 부호 없이 비교). */
  r0: number;
  /** 멈춘 뒤 메모리에 있어야 할 값. */
  memOut?: { addr: number; words: number[] };
}

/** 꼭 써야 하는 명령: classify 결과와 사람이 읽는 이름. */
export interface Required {
  kind: string;
  name: string;
}

export interface AsmOptions {
  /** 쓰면 안 되는 명령 종류 (classify 결과, 예: 'mul'). */
  forbid?: string[];
  /** 꼭 써야 하는 명령 (예: 함수 실습의 CALL과 RET). */
  require?: Required[];
  maxInstructions?: number;
}

const u16 = (v: number) => v & 0xffff;
const s16 = (v: number) => ((v & 0xffff) ^ 0x8000) - 0x8000;
const regList = (r: Record<number, number>) =>
  Object.entries(r)
    .map(([k, v]) => `R${k}=${s16(v)}`)
    .join(' ');

/** ZASM 프로그램을 시험 사례마다 새 기계에서 실행한다. HALT까지 가서 R0이 맞아야 통과. */
export function gradeAsm(source: string, tests: AsmTest[], opts: AsmOptions = {}): Grade & { errors: { line: number; message: string }[]; words: number } {
  const a = assemble([{ name: 'my.asm', text: source }], { origin: MEM.KERNEL_START });
  if (!a.ok) {
    const errors = a.errors.map((e) => ({ line: e.line, message: e.message }));
    return { ok: false, cases: [], problems: errors.map((e) => `${e.line}줄: ${e.message}`), summary: '어셈블하지 못했습니다.', errors, words: 0 };
  }
  const problems: string[] = [];
  if (opts.forbid?.length) {
    for (const [addr, w] of a.memory) {
      const k = classify(w);
      if (opts.forbid.includes(k) && a.asmLines.has(addr)) problems.push(`이 실습에서는 ${k.toUpperCase()} 명령을 쓰지 않습니다 (주소 ${addr.toString(16).toUpperCase()}).`);
    }
  }
  if (a.size === 0) problems.push('명령이 하나도 없습니다.');
  else if (opts.require?.length) {
    const used = new Set([...a.memory].filter(([addr]) => a.asmLines.has(addr)).map(([, w]) => classify(w) as string));
    for (const q of opts.require) if (!used.has(q.kind)) problems.push(`이 실습에서는 ${q.name} 명령을 써야 합니다.`);
  }
  if (problems.length) return { ...passFail([], problems, ''), errors: [], words: a.size };
  const max = opts.maxInstructions ?? 200_000;
  const cases: CaseResult[] = tests.map((t) => {
    const m = new Machine(16);
    m.reset();
    for (const [addr, w] of a.memory) m.mem[addr] = w;
    if (t.mem) t.mem.words.forEach((w, i) => (m.mem[(t.mem!.addr + i) & 0xffff] = u16(w)));
    for (const [k, v] of Object.entries(t.regs)) m.r[+k] = u16(v);
    m.pc = a.entry ?? MEM.KERNEL_START;
    m.r[7] = MEM.USER_STACK_TOP;
    const r = new FastCPU(m).run(max * 40, max);
    const label = regList(t.regs) + (t.mem ? ` · 메모리 ${t.mem.addr.toString(16).toUpperCase()}: [${t.mem.words.map(s16).join(', ')}]` : '');
    if (m.state !== 'halted')
      return {
        label,
        ok: false,
        expected: `R0=${s16(t.r0)}`,
        actual: m.state === 'fault' ? `잘못(fault): ${m.haltReason}` : `HALT에 닿지 않음 (명령 ${r.instructions.toLocaleString()}개 실행 후 멈춤)`,
      };
    const mem = memoryAfter(m, t);
    return { label, ok: m.r[0] === u16(t.r0) && mem.ok, expected: `R0=${s16(t.r0)}${mem.want}`, actual: `R0=${s16(m.r[0])}${mem.got} (명령 ${r.instructions}개)` };
  });
  return { ...passFail(cases, [], '시험'), errors: [], words: a.size };
}

/** 멈춘 뒤의 메모리를 기대 값과 비교한다 (시험에 memOut이 있을 때만). */
function memoryAfter(m: Machine, t: AsmTest): { ok: boolean; want: string; got: string } {
  if (!t.memOut) return { ok: true, want: '', got: '' };
  const { addr, words } = t.memOut;
  const at = (i: number) => m.mem[(addr + i) & 0xffff];
  const text = (v: (i: number) => number) => words.map((_, i) => ` · [${(addr + i).toString(16).toUpperCase()}]=${s16(v(i))}`).join('');
  return { ok: words.every((w, i) => at(i) === u16(w)), want: text((i) => words[i]), got: text(at) };
}

// ── 기계어 (16진수 워드를 직접 적기) ─────────────────────────────

/** 빈칸으로 띄어 쓴 16진수 워드들. ; 뒤는 주석. */
export function parseWords(text: string): { words: number[]; bad: string[] } {
  const toks = text
    .replace(/;.*$/gm, '')
    .split(/[\s,]+/)
    .filter(Boolean);
  const isWord = (t: string) => /^[0-9A-Fa-f]{4}$/.test(t);
  return { words: toks.filter(isWord).map((t) => parseInt(t, 16)), bad: toks.filter((t) => !isWord(t)) };
}

const recText = (r: CycleRecord) => r.rtl + (r.writes.length ? '   → ' + r.writes.map((w) => `${w.dst}=${w.val.toString(16).toUpperCase().padStart(4, '0')}`).join(', ') : '');

/** 워드를 0410번지부터 놓고 정밀 CPU(게이트 ALU)로 한 클록씩 실행한다. */
export function gradeWords(text: string, tests: AsmTest[], require: Required[] = []): Grade & { trace: string[] } {
  const { words, bad } = parseWords(text);
  const problems = bad.map((t) => `"${t}"은(는) 워드가 아닙니다. 워드는 16진수 네 글자입니다 (예: 13은 000D).`);
  if (!words.length && !bad.length) problems.push('워드가 하나도 없습니다.');
  if (problems.length) return { ...passFail([], problems, ''), trace: [] };
  const seen = new Set<string>();
  const trace: string[] = [];
  const cases: CaseResult[] = tests.map((t, i) => {
    const m = new Machine(16);
    m.reset();
    words.forEach((w, k) => (m.mem[MEM.KERNEL_START + k] = w));
    for (const [k, v] of Object.entries(t.regs)) m.r[+k] = u16(v);
    m.pc = MEM.KERNEL_START;
    m.r[7] = MEM.USER_STACK_TOP;
    const cpu = new MicroCPU(m, (gateAlu ??= new GateALU(16)));
    let clocks = 0;
    while (m.state === 'running' && clocks < 2000) {
      const r = cpu.step();
      if (!r) break;
      clocks++;
      if (r.done) seen.add(classify(r.ir));
      if (i === 0 && trace.length < 60) trace.push(recText(r));
    }
    const label = regList(t.regs) || '실행';
    if (m.state !== 'halted')
      return { label, ok: false, expected: `R0=${s16(t.r0)}`, actual: m.state === 'fault' ? `잘못(fault): ${m.haltReason}` : `HALT에 닿지 않음 (${clocks.toLocaleString()}클록 뒤에 멈춤)` };
    return { label, ok: m.r[0] === u16(t.r0), expected: `R0=${s16(t.r0)}`, actual: `R0=${s16(m.r[0])} (${clocks}클록)` };
  });
  for (const q of require) if (!seen.has(q.kind)) problems.push(`실행하는 동안 ${q.name} 명령이 나오지 않았습니다.`);
  return { ...passFail(cases, problems, '시험'), trace };
}

// ── SEED ─────────────────────────────────────────────────────────

export interface SeedTest {
  /** 함수에 넘길 인자 (SEED 식). */
  args: string[];
  /** 기대 값 (int로 비교). */
  expect: number;
}

/** 시험 장치가 결과를 적어 두는 곳 (운영체제 없이 도는 프로그램의 힙 아래). */
const OUT_ADDR = 0x5000;

/**
 * SEED 함수를 채점한다: 학습자의 소스 뒤에 시험 장치용 main을 붙여 실제 컴파일러로
 * 컴파일하고, CPU에서 실행한 뒤 결과를 메모리에서 읽는다.
 */
export function gradeSeed(source: string, fnName: string, tests: SeedTest[]): Grade & { errors: { line: number; message: string }[]; words: number } {
  if (/^\s*fn\s+main\s*\(/m.test(source))
    return { ok: false, cases: [], problems: ['main 함수는 시험 장치가 만듭니다. 여러분의 소스에서는 main을 지워 주세요.'], summary: 'main이 있습니다.', errors: [], words: 0 };
  const lines = source.split('\n').length;
  const calls = tests.map((t, i) => `    __out[${i}] = ${fnName}(${t.args.join(', ')}) as int;`).join('\n');
  const harness = `\n// ── 시험 장치 (자동으로 붙임) ──\nfn main() -> int {\n    let __out = ${OUT_ADDR} as *int;\n${calls}\n    return 0;\n}\n`;
  const b = buildSeed(source + harness, { target: 'bare', file: 'my.sd' });
  if (!b.ok || !b.asmResult) {
    const errors = b.errors.map((e) => ({ line: e.line, message: e.message }));
    const mine = errors.filter((e) => e.line <= lines);
    const shown = mine.length ? mine : errors;
    return {
      ok: false,
      cases: [],
      problems: shown.map((e) => (e.line <= lines ? `${e.line}줄: ${e.message}` : `함수를 부를 수 없습니다: ${e.message}`)),
      summary: '컴파일하지 못했습니다.',
      errors: mine,
      words: 0,
    };
  }
  const m = new Machine(16);
  m.reset();
  for (const [addr, w] of b.asmResult.memory) m.mem[addr] = w;
  m.pc = b.asmResult.entry ?? b.asmResult.origin;
  m.r[7] = MEM.USER_STACK_TOP;
  for (let i = 0; i < tests.length; i++) m.mem[OUT_ADDR + i] = 0xdead;
  const r = new FastCPU(m).run(40_000_000, 1_000_000);
  if (m.state !== 'halted') {
    const why = m.state === 'fault' ? `잘못(fault): ${m.haltReason}` : `끝나지 않음 (명령 ${r.instructions.toLocaleString()}개 실행 후 멈춤). 반복문이 끝나는지 확인하세요.`;
    return { ok: false, cases: [], problems: [why], summary: '프로그램이 끝까지 실행되지 않았습니다.', errors: [], words: b.asmResult.size };
  }
  const cases: CaseResult[] = tests.map((t, i) => {
    const got = s16(m.mem[OUT_ADDR + i]);
    return { label: `${fnName}(${t.args.join(', ')})`, ok: got === s16(t.expect), expected: String(s16(t.expect)), actual: String(got) };
  });
  return { ...passFail(cases, [], '시험'), errors: [], words: b.asmResult.size };
}

export { formatDiagnostic };

// ── 제어 장치 ────────────────────────────────────────────────────

export interface MicroSetup {
  /** 명령 워드(들): 주소 0x0040부터 놓는다. */
  words: number[];
  regs: Record<number, number>;
  mem?: { addr: number; words: number[] };
}

export interface MicroState {
  r: number[];
  pc: number;
  flags: number;
  mem: [number, number][];
}

const PROG = 0x0040;
let gateAlu: GateALU | null = null;

function machineFor(s: MicroSetup): Machine {
  const m = new Machine(16);
  m.reset();
  s.words.forEach((w, i) => (m.mem[PROG + i] = w));
  if (s.mem) s.mem.words.forEach((w, i) => (m.mem[s.mem!.addr + i] = w));
  for (const [k, v] of Object.entries(s.regs)) m.r[+k] = u16(v);
  m.r[7] = m.r[7] || 0x3000;
  m.pc = PROG;
  return m;
}

function stateOf(m: Machine, before: Uint16Array): MicroState {
  const mem: [number, number][] = [];
  for (let a = 0; a < 0x10000; a++) if (m.mem[a] !== before[a]) mem.push([a, m.mem[a]]);
  return { r: Array.from(m.r.subarray(0, 8)), pc: m.pc, flags: m.flags & 15, mem };
}

/** 마이크로 연산 순서를 채점한다: 학습자의 순서로 한 클록씩 실행한 결과와 실제 CPU가 그 명령을 실행한 결과를 비교. */
export function gradeMicro(order: MicroOp[], setups: MicroSetup[]): Grade & { traces: string[][] } {
  if (!order.length) return { ok: false, cases: [], problems: ['제어 순서가 비어 있습니다. 카드를 골라 순서대로 넣으세요.'], summary: '순서가 비어 있습니다.', traces: [] };
  const traces: string[][] = [];
  const cases: CaseResult[] = setups.map((s) => {
    // 기준: 실제 CPU가 이 명령 하나를 실행
    const ref = machineFor(s);
    const before = ref.mem.slice();
    new FastCPU(ref).run(100, 1);
    const want = stateOf(ref, before);
    // 학습자: 고른 순서 그대로
    const m = machineFor(s);
    const cpu = new MicroCPU(m, (gateAlu ??= new GateALU(16)));
    const recs = cpu.runScript(order);
    traces.push(recs.map(recText));
    const got = stateOf(m, before);
    // 값은 모두 16진수 4자리로 (실행 기록, 시작 상태와 같은 표기), 데이터 레지스터는 괄호 안에 10진수도.
    const diffs: string[] = [];
    for (let i = 0; i < 8; i++)
      if (got.r[i] !== want.r[i]) diffs.push(i === 7 ? `SP: 기대 ${hx(want.r[i])}, 결과 ${hx(got.r[i])}` : `R${i}: 기대 ${hxd(want.r[i])}, 결과 ${hxd(got.r[i])}`);
    if (got.pc !== want.pc) diffs.push(`PC: 기대 ${hx(want.pc)}, 결과 ${hx(got.pc)}`);
    if (got.flags !== want.flags) diffs.push(`플래그: 기대 ${flagText(want.flags)}, 결과 ${flagText(got.flags)}`);
    const memKey = (x: [number, number][]) => x.map(([a, v]) => `${a}:${v}`).join(',');
    const memText = (x: [number, number][]) => x.map(([a, v]) => `M[${hx(a)}]=${hx(v)}`).join(' ') || '바뀐 곳 없음';
    if (memKey(got.mem) !== memKey(want.mem)) diffs.push(`메모리: 기대 ${memText(want.mem)}, 결과 ${memText(got.mem)}`);
    if (m.state === 'fault') diffs.push('잘못(fault): ' + m.haltReason);
    const label = Object.entries(s.regs)
      .filter(([k]) => k !== '7')
      .map(([k, v]) => `R${k}=${hxd(u16(v))}`)
      .join(' ');
    return { label, ok: diffs.length === 0, expected: '실제 CPU와 같은 결과', actual: diffs.length ? diffs.join(' · ') : '같음' };
  });
  return { ...passFail(cases, [], '시험'), traces };
}

const hx = (v: number) => v.toString(16).toUpperCase().padStart(4, '0');
const hxd = (v: number) => `${hx(v)} (${s16(v)})`;

function flagText(f: number): string {
  return ['Z', 'C', 'N', 'V'].filter((_, i) => f & (1 << i)).join('') || '없음';
}

// ── 비트 ─────────────────────────────────────────────────────────

/** 학습자가 켠 비트들이 나타내는 값이 목표와 같은지 본다. */
export function gradeBits(value: number, target: number, width: number, show: (v: number) => string): Grade {
  const mask = width >= 16 ? 0xffff : (1 << width) - 1;
  const ok = (value & mask) === (target & mask);
  return passFail([{ label: '켠 비트들이 나타내는 값', ok, expected: show(target & mask), actual: show(value & mask) }], [], '확인');
}

const nibbles = (v: number, n: number) => v.toString(2).padStart(n, '0').replace(/(?=(?:\d{4})+$)(?!^)/g, ' ');

/** 8 × 8 그림: 줄마다 1바이트를 목표와 비교한다. */
export function gradePixels(rows: number[], target: number[]): Grade {
  return passFail(
    target.map((t, y) => ({ label: `${y + 1}번째 줄`, ok: (rows[y] ?? 0) === t, expected: `${nibbles(t, 8)} (${t})`, actual: `${nibbles(rows[y] ?? 0, 8)} (${rows[y] ?? 0})` })),
    [],
    '줄',
  );
}

/** 게이트로 만든 메모리: 칸마다 저장된 값과 지금 읽히는 값을 본다. */
export function gradeRam(now: { cells: number[]; addr: number; out: number }, want: Record<number, number>, read: number): Grade {
  const cases: CaseResult[] = Object.entries(want).map(([a, v]) => ({
    label: `${a}번 칸에 저장된 값`,
    ok: now.cells[+a] === v,
    expected: nibbles(v, 4),
    actual: nibbles(now.cells[+a], 4),
  }));
  const spoiled = now.cells.map((v, a) => ({ a, v })).filter((c) => !(c.a in want) && c.v !== 0);
  cases.push({ label: '나머지 칸', ok: spoiled.length === 0, expected: '모두 0000', actual: spoiled.length ? spoiled.map((c) => `${c.a}번=${nibbles(c.v, 4)}`).join(', ') : '모두 0000' });
  cases.push({
    label: '지금 읽고 있는 값',
    ok: now.addr === read && now.out === want[read],
    expected: `주소 ${nibbles(read, 3)} → ${nibbles(want[read], 4)}`,
    actual: `주소 ${nibbles(now.addr, 3)} → ${nibbles(now.out, 4)}`,
  });
  return passFail(cases, [], '확인');
}

// ── DAWN 프로그램 ────────────────────────────────────────────────

export interface ProgramScenario {
  /** 셸에 칠 명령 줄 (프로그램 이름과 인자). */
  command: string;
  /** 프로그램이 키보드를 기다리기 시작하면 칠 글 (엔터 포함하지 않음). */
  input?: string;
}

export interface ProgramRun {
  scenario: ProgramScenario;
  /** 프로그램이 출력한 글 (명령 줄과 다음 프롬프트는 뺌). */
  out: string;
  /** 셸 프롬프트로 돌아왔는가. */
  finished: boolean;
}

/** 실행 결과를 보고 사례마다 맞는지 판단한다 (실습마다 다름). */
export type ProgramCheck = (runs: ProgramRun[], vm: DawnVM) => CaseResult[];

/**
 * DAWN 프로그램을 채점한다: 실제 컴파일러로 컴파일해 시스템 디스크의 사본에
 * /bin/NAME으로 넣고, 그 디스크로 컴퓨터를 켜서(부트 ROM → 커널 → 셸) 셸에
 * 명령을 치고, 화면에 나온 글과 디스크, 메모리를 살핀다.
 */
export function gradeProgram(
  source: string,
  name: string,
  scenarios: ProgramScenario[],
  check: ProgramCheck,
): Grade & { errors: { line: number; message: string }[]; words: number; image: Uint16Array | null; runs: ProgramRun[]; screen: string; vm: DawnVM | null } {
  const none = { image: null, runs: [] as ProgramRun[], screen: '', vm: null };
  const b = compileProgram(source, name + '.sd');
  if (!b.ok || !b.asmResult) {
    const errors = b.errors.map((e) => ({ line: e.line, message: e.message }));
    return { ok: false, cases: [], problems: errors.map((e) => `${e.line}줄: ${e.message}`), summary: '컴파일하지 못했습니다.', errors, words: 0, ...none };
  }
  const image = programImage(b.asmResult, USER_ORIGIN);
  const vm = new DawnVM(diskWith([{ path: `/bin/${name}`, data: image }]));
  const boot = vm.boot();
  if (!/> $/.test(boot)) return { ...passFail([], ['컴퓨터가 셸까지 켜지지 않았습니다.'], ''), errors: [], words: image.length, ...none, image, vm };
  const runs: ProgramRun[] = [];
  const problems: string[] = [];
  for (const sc of scenarios) {
    vm.take();
    vm.type(sc.command + '\n');
    if (sc.input !== undefined) {
      const lines = sc.input.split('\n');
      let read = 0;
      for (const line of lines) {
        // 프로그램이 키보드를 기다릴 때까지 돌린다 (CPU가 WAIT으로 쉬는 상태)
        for (let i = 0; i < 40 && !(vm.m.state === 'waiting' && vm.m.dev.kbdBuf.length === 0 && i > 0); i++) vm.runFor(500_000);
        // 벌써 셸로 돌아왔다면 더 읽지 않는다. 이때 글을 치면 셸이 명령으로 실행해 버린다
        if (/\/[^\s>]*> $/.test(vm.serial)) break;
        vm.type(line + '\n');
        read++;
      }
      if (read < lines.length && !problems.length)
        problems.push(
          read === 0
            ? `'${sc.command}'이(가) 키보드 입력을 읽지 않고 끝났습니다. read_line으로 한 줄을 읽으세요.`
            : `'${sc.command}'이(가) 입력 ${lines.length}줄 가운데 ${read}줄만 읽고 끝났습니다. 더 물어보아야 할 때 끝나 버리지 않는지 보세요.`,
        );
    }
    const raw = vm.untilPrompt(40_000_000);
    const finished = /> $/.test(raw);
    let out = raw.replace(/\r/g, '');
    const nl = out.indexOf('\n');
    out = nl >= 0 ? out.slice(nl + 1) : ''; // 셸이 되돌려 보여 준 명령 줄
    // 다음 프롬프트("/home> ")만 지운다. 프로그램이 줄을 바꾸지 않고 끝나면 프롬프트가 같은 줄에 붙는다.
    if (finished) out = out.replace(/\/[^\s>]*> $/, '');
    runs.push({ scenario: sc, out, finished });
    if (!finished) break;
  }
  const cases = check(runs, vm);
  const stuck = runs.find((r) => !r.finished);
  if (stuck) problems.push(`'${stuck.scenario.command}'이(가) 끝나지 않아 셸로 돌아오지 않았습니다 (반복문이 끝나는지 확인하세요).`);
  return { ...passFail(cases, problems, '확인'), errors: [], words: image.length, image, runs, screen: vm.screen(), vm };
}

/** 글을 비교하기 좋게: 줄 끝 빈칸과 맨 끝 빈 줄을 지운다. */
export const tidy = (s: string) =>
  s
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .replace(/\n+$/, '');

export { s16, u16 };
