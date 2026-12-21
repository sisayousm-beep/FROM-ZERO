/**
 * L2 · ALU 작업대 (ALU bench).
 *
 * CPU 안에 들어 있는 것과 같은 NAND 1,714개짜리 16비트 ALU에 두 수를 넣는다.
 * 게이트 시뮬레이터를 한 지연씩 밟으며 기록한 상태(lib/aluBench)를 논리 분석기처럼
 * 보여 주고, 같은 입력을 고속 CPU가 쓰는 aluPacked에도 넣어 결과를 맞춰 본다.
 * 화면에 나오는 값은 모두 그 기록에서 읽는다. 미리 정해 둔 값은 없다.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { AluBench, BENCH_OPS, flagsOf, seeded, type AluFrame, type AluRun, type CompareChunk } from '../lib/aluBench';
import { Bits } from '../components/ui';
import { GateGraph, adderChipKo, type GateValue } from '../components/GateGraph';
import { hex4, s16 } from '../lib/format';
import { ALUOP, ALUOP_NAMES } from '../../core/logic/chips';
import { condHolds } from '../../core/isa/isa';

let shared: AluBench | null = null;
const getBench = () => (shared ??= new AluBench());

interface Inputs {
  a: number;
  b: number;
  key: string;
  cin: number;
  from: 'zero' | 'prev';
}

const FORMULA: Record<string, string> = {
  ADD: 'R = A + B',
  ADC: 'R = A + B + Cin',
  SUB: 'R = A − B = A + (B를 뒤집은 값) + 1',
  SBC: 'R = A − B − Cin = A + (B를 뒤집은 값) + (1 − Cin)',
  CMP: 'A − B를 계산해 플래그만 남기고 R은 버림',
  AND: 'R = A AND B (자리마다 따로)',
  OR: 'R = A OR B (자리마다 따로)',
  XOR: 'R = A XOR B (자리마다 따로)',
  NOT: 'R = A를 뒤집은 값 (B는 쓰지 않음)',
  SHL: 'R = A를 왼쪽으로 (B & 15)칸, 빈자리는 0',
  SHR: 'R = A를 오른쪽으로 (B & 15)칸, 빈자리는 0',
  SAR: 'R = A를 오른쪽으로 (B & 15)칸, 빈자리는 부호 비트',
};

const EXAMPLES: { label: string; inp: Partial<Inputs> }[] = [
  { label: '13 + 7', inp: { a: 13, b: 7, key: 'ADD', cin: 0 } },
  { label: '가장 긴 자리올림: FFFF + 1', inp: { a: 0xffff, b: 1, key: 'ADD', cin: 0 } },
  { label: '부호 넘침: 7FFF + 1', inp: { a: 0x7fff, b: 1, key: 'ADD', cin: 0 } },
  { label: '빼기: 5 − 9', inp: { a: 5, b: 9, key: 'SUB', cin: 0 } },
  { label: '비교: 42와 42', inp: { a: 42, b: 42, key: 'CMP', cin: 0 } },
  { label: '마스크: ABCD AND 00FF', inp: { a: 0xabcd, b: 0x00ff, key: 'AND', cin: 0 } },
  { label: '1을 왼쪽으로 4칸', inp: { a: 1, b: 4, key: 'SHL', cin: 0 } },
  { label: '−32를 부호 유지하며 2칸', inp: { a: 0xffe0, b: 2, key: 'SAR', cin: 0 } },
];

function opOf(key: string): number {
  return BENCH_OPS.find((o) => o.key === key)!.op;
}

function compute(inp: Inputs): AluRun {
  return getBench().run(opOf(inp.key), inp.a, inp.b, inp.cin, inp.from);
}

const isArith = (op: number) => op <= ALUOP.SBC;
const isShift = (op: number) => op >= ALUOP.SHL && op <= ALUOP.SAR;

export default function AluBenchScreen() {
  const [st, setSt] = useState(() => {
    const inp: Inputs = { a: 13, b: 7, key: 'ADD', cin: 0, from: 'zero' };
    return { inp, run: compute(inp) };
  });
  const { inp, run } = st;
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(45);
  const [bit, setBit] = useState(0);
  const [sig, setSig] = useState<'cout' | 'sum' | 'r'>('cout');
  const def = BENCH_OPS.find((o) => o.key === inp.key)!;
  const arith = isArith(run.op);

  const update = (patch: Partial<Inputs>) => {
    const next = { ...inp, ...patch };
    const r = compute(next);
    setSt({ inp: next, run: r });
    setT(0);
    setPlaying(true);
    if (patch.key && !isArith(opOf(patch.key))) setSig('r');
    if (patch.key && isArith(opOf(patch.key)) && !isArith(run.op)) setSig('cout');
  };

  // 자리올림 전파 재생: 기록된 프레임을 한 게이트 지연씩 넘긴다.
  useEffect(() => {
    if (!playing) return;
    if (t >= run.steps) {
      setPlaying(false);
      return;
    }
    const id = setTimeout(() => setT(t + 1), speed);
    return () => clearTimeout(id);
  }, [playing, t, run.steps, speed]);

  const frame = run.frames[Math.min(t, run.frames.length - 1)];

  return (
    <div className="alu page-wide">
      <header className="alu-head">
        <div>
          <div className="small muted">L2 · 조합 회로 · ALU 작업대 (ALU bench)</div>
          <h1>NAND {getBench().gateCount.toLocaleString()}개로 만든 16비트 ALU</h1>
        </div>
        <p className="lede kr">
          CPU가 계산할 때 쓰는 바로 그 회로입니다. 두 수를 넣고 연산을 고르면 NAND 게이트들이 실제로 신호를 주고받아 답을 냅니다. 아래 기록은
          게이트 하나가 반응하는 시간(게이트 지연)마다 회로를 멈춰 놓고 읽은 값입니다.
        </p>
      </header>

      <div className="alu-grid">
        <main className="alu-main">
          <section className="panel">
            <h3>
              입력 <span className="aside">비트를 눌러 바꾸거나 수를 적으세요 · 0x로 시작하면 16진수</span>
            </h3>
            <div className="alu-in">
              <span className="alu-in-name">A</span>
              <Bits value={inp.a} onToggle={(i) => update({ a: inp.a ^ (1 << i) })} />
              <NumField value={inp.a} onChange={(a) => update({ a })} />
              <span className="alu-in-val num">
                0x{hex4(inp.a)} · {inp.a} · 부호 있는 수 {s16(inp.a)}
              </span>
              <span className={'alu-in-name' + (run.op === ALUOP.NOT ? ' unused' : '')}>B</span>
              <span className={run.op === ALUOP.NOT ? 'unused' : isShift(run.op) ? 'shift-b' : ''}>
                <Bits value={inp.b} onToggle={(i) => update({ b: inp.b ^ (1 << i) })} />
              </span>
              <NumField value={inp.b} onChange={(b) => update({ b })} />
              <span className="alu-in-val num">
                0x{hex4(inp.b)} · {inp.b} · 부호 있는 수 {s16(inp.b)}
                {isShift(run.op) && <b> · 밀 칸 수 = 아래 4비트 = {inp.b & 15}</b>}
                {run.op === ALUOP.NOT && <b> · NOT은 B를 쓰지 않음</b>}
              </span>
            </div>
            <div className="alu-ops">
              <span className="seg">
                {BENCH_OPS.map((o) => (
                  <button key={o.key} className={o.key === inp.key ? 'on' : ''} onClick={() => update({ key: o.key })} title={o.kr}>
                    {o.label}
                  </button>
                ))}
              </span>
              <span className="alu-formula">
                <b>{def.kr}</b> · {FORMULA[def.key]}
              </span>
            </div>
            <div className="alu-opts">
              <span className="small">
                자리올림 입력 Cin{' '}
                <button className={'bit' + (inp.cin ? ' one' : '')} onClick={() => update({ cin: inp.cin ^ 1 })} aria-pressed={!!inp.cin}>
                  {inp.cin}
                </button>{' '}
                <span className="muted">(ADC·SBC만 씀)</span>
              </span>
              <span className="small">
                출발 상태{' '}
                <span className="seg">
                  <button className={inp.from === 'zero' ? 'on' : ''} onClick={() => update({ from: 'zero' })}>
                    모든 입력 0
                  </button>
                  <button className={inp.from === 'prev' ? 'on' : ''} onClick={() => update({ from: 'prev' })}>
                    바로 앞 입력
                  </button>
                </span>
              </span>
            </div>
            <div className="chips" style={{ marginTop: 10 }}>
              <span className="small muted" style={{ alignSelf: 'center' }}>
                해 볼 것
              </span>
              {EXAMPLES.map((e) => (
                <button key={e.label} className="chip" onClick={() => update(e.inp)}>
                  {e.label}
                </button>
              ))}
            </div>
          </section>

          <section className="panel">
            <h3>
              시간에 따라 본 신호 <span className="aside">논리 분석기 (logic analyzer) · 가로축 = 게이트 지연</span>
            </h3>
            <div className="alu-anbar">
              <button className="btn small" onClick={() => (playing ? setPlaying(false) : (setT(t >= run.steps ? 0 : t), setPlaying(true)))}>
                {playing ? '❚❚ 멈춤' : t >= run.steps ? '▶ 처음부터 다시' : '▶ 재생'}
              </button>
              <button className="btn small" onClick={() => (setPlaying(false), setT(Math.max(0, t - 1)))} disabled={t <= 0}>
                ◀ 한 지연
              </button>
              <button className="btn small" onClick={() => (setPlaying(false), setT(Math.min(run.steps, t + 1)))} disabled={t >= run.steps}>
                한 지연 ▶
              </button>
              <span className="seg">
                {(
                  [
                    [120, '느리게'],
                    [45, '보통'],
                    [12, '빠르게'],
                  ] as const
                ).map(([ms, l]) => (
                  <button key={ms} className={speed === ms ? 'on' : ''} onClick={() => setSpeed(ms)}>
                    {l}
                  </button>
                ))}
              </span>
              <span className="num alu-tnow">
                t = <b>{t}</b> / {run.steps} 게이트 지연
              </span>
              <span className="grow" />
              <span className="seg">
                {(
                  [
                    ['cout', '자리올림 c'],
                    ['sum', '합 s'],
                    ['r', '결과 R'],
                  ] as const
                ).map(([k, l]) => (
                  <button key={k} className={sig === k ? 'on' : ''} onClick={() => setSig(k)}>
                    {l}
                  </button>
                ))}
              </span>
            </div>
            <Analyzer run={run} sig={sig} t={t} onT={(x) => (setPlaying(false), setT(x))} />
            <BitGrid run={run} t={t} bit={bit} onBit={setBit} />
            <p className="small muted kr" style={{ margin: '6px 0 0' }}>
              빨간 칸은 1, 흰 칸은 0입니다. 파란 테두리는 바로 이 지연에서 바뀐 값, 점선 칸은 아직 마지막 값에 이르지 않은 값입니다.
              {run.from === 'zero' ? ' 매번 모든 입력이 0인 상태에서 출발합니다.' : ' 바로 앞 입력에서 출발하므로, 바뀐 비트만큼만 회로가 움직입니다.'} 이 지연에서
              바뀐 게이트 출력: {frame.changes}개.
            </p>
          </section>

          <section className="panel">
            <h3>
              전가산기 {bit}의 속 <span className="aside">NAND 15개 · t = {t}에서의 값 · 위 표에서 열을 누르면 자리를 바꿉니다</span>
            </h3>
            <FullAdderAt run={run} t={t} k={bit} />
          </section>
        </main>

        <aside className="alu-side">
          <Result run={run} def={def} />
          {(run.op === ALUOP.SUB && (def.key === 'CMP' || def.key === 'SUB')) && <JumpTable run={run} />}
          <Units run={run} />
          <Compare />
        </aside>
      </div>
    </div>
  );
}

// ── 입력 칸 ───────────────────────────────────────────────────────────

function parseNum(s: string): number | null {
  const x = s.trim().replace(/_/g, '');
  if (/^0x[0-9a-f]{1,4}$/i.test(x)) return parseInt(x.slice(2), 16);
  if (/^-?\d{1,5}$/.test(x)) {
    const n = parseInt(x, 10);
    if (n < -32768 || n > 65535) return null;
    return n & 0xffff;
  }
  return null;
}

function NumField({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    if (parseNum(text) !== value) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const bad = parseNum(text) === null;
  return (
    <input
      className={'field num' + (bad ? ' bad' : '')}
      style={{ width: 86 }}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const v = parseNum(e.target.value);
        if (v !== null && v !== value) onChange(v);
      }}
      aria-label="값"
    />
  );
}

// ── 결과와 플래그 ─────────────────────────────────────────────────────

function flagNotes(run: AluRun, key: string): [string, number, string][] {
  const g = run.gate;
  const op = run.op;
  const sub = op === ALUOP.SUB || op === ALUOP.SBC;
  const c = isArith(op)
    ? sub
      ? g.c
        ? 'A가 B보다 작아서(부호 없이 볼 때) 빌림이 생겼습니다.'
        : '빌림이 없습니다. 부호 없이 보면 A ≥ B입니다.'
      : g.c
        ? '16비트를 넘는 자리올림이 나왔습니다. 결과는 아래 16비트만 남습니다.'
        : '16비트 안에 들어갑니다.'
    : isShift(op)
      ? g.c
        ? '밀려 나간 마지막 비트가 1입니다.'
        : (run.b & 15) === 0
          ? '0칸 밀기라 나간 비트가 없습니다.'
          : '밀려 나간 마지막 비트가 0입니다.'
      : '논리 연산은 C를 0으로 둡니다.';
  const v = isArith(op)
    ? g.v
      ? '부호 있는 수로 보면 답이 틀립니다. 같은 부호끼리 더했는데(또는 다른 부호를 뺐는데) 결과의 부호가 뒤집혔습니다.'
      : '부호 있는 수로 봐도 답이 맞습니다.'
    : '덧셈·뺄셈에서만 켜집니다.';
  return [
    ['Z', g.z, g.z ? (key === 'CMP' ? '결과가 0입니다. 곧 A = B입니다.' : '결과가 0입니다.') : '결과가 0이 아닙니다.'],
    ['C', g.c, c],
    ['N', g.n, g.n ? '맨 위 비트(15)가 1입니다. 부호 있는 수로 보면 음수입니다.' : '맨 위 비트(15)가 0입니다.'],
    ['V', g.v, v],
  ];
}

function Result({ run, def }: { run: AluRun; def: (typeof BENCH_OPS)[number] }) {
  const g = run.gate;
  const f = run.fast;
  return (
    <section className="panel">
      <h3>
        결과 <span className="aside">{def.label} · ALU 연산 번호 {run.op} ({ALUOP_NAMES[run.op]})</span>
      </h3>
      <div className={'alu-res' + (def.writes ? '' : ' dropped')}>
        <span className="small muted">R</span>
        <Bits value={g.r} />
        <div className="alu-res-num num">
          0x{hex4(g.r)} = {g.r}
          {g.r & 0x8000 ? ` · 부호 있는 수 ${s16(g.r)}` : ''}
        </div>
        {!def.writes && <div className="small kr">CMP는 이 값을 레지스터에 쓰지 않고 아래 플래그만 남깁니다.</div>}
      </div>
      <div className="alu-flags">
        {flagNotes(run, def.key).map(([n, v, text]) => (
          <div key={n} className="alu-flag">
            <span className={'bit' + (v ? ' one' : '')}>{n}</span>
            <span className="small kr">
              <b>{n} = {v}</b> · {text}
            </span>
          </div>
        ))}
      </div>
      <div className={'note ' + (run.same ? 'good' : 'bad')} style={{ marginTop: 10, fontSize: 13 }}>
        {run.same ? (
          <>
            고속 CPU가 쓰는 함수 <code>aluPacked</code>도 같은 값을 냈습니다: R = 0x{hex4(f.r)}, Z{f.z} C{f.c} N{f.n} V{f.v}.
          </>
        ) : (
          <>
            두 구현이 다릅니다! 고속 함수: R = 0x{hex4(f.r)}, Z{f.z} C{f.c} N{f.n} V{f.v}.
          </>
        )}
        <div className="small muted">
          게이트 회로: {run.steps} 게이트 지연 뒤 안정, 게이트 평가 {run.evaluations.toLocaleString()}번, 출력 변화 {run.toggles.toLocaleString()}번.
        </div>
      </div>
    </section>
  );
}

const JUMPS: [number, string, string, (a: number, b: number) => boolean][] = [
  [1, 'JZ', 'A = B', (a, b) => a === b],
  [2, 'JNZ', 'A ≠ B', (a, b) => a !== b],
  [9, 'JLT', 'A < B (부호 있음)', (a, b) => s16(a) < s16(b)],
  [10, 'JGE', 'A ≥ B (부호 있음)', (a, b) => s16(a) >= s16(b)],
  [11, 'JLE', 'A ≤ B (부호 있음)', (a, b) => s16(a) <= s16(b)],
  [12, 'JGT', 'A > B (부호 있음)', (a, b) => s16(a) > s16(b)],
  [3, 'JC', 'A < B (부호 없음)', (a, b) => a < b],
  [4, 'JNC', 'A ≥ B (부호 없음)', (a, b) => a >= b],
  [13, 'JBE', 'A ≤ B (부호 없음)', (a, b) => a <= b],
  [14, 'JA', 'A > B (부호 없음)', (a, b) => a > b],
];

function JumpTable({ run }: { run: AluRun }) {
  const flags = flagsOf(run.gate);
  return (
    <section className="panel">
      <h3>
        이 플래그로 하는 조건 점프 <span className="aside">CMP A, B 다음의 J 명령 · L5와 연결</span>
      </h3>
      <table className="alu-jt">
        <tbody>
          {JUMPS.map(([cond, name, meaning, truth]) => {
            const taken = condHolds(cond, flags);
            const ok = taken === truth(run.a, run.b);
            return (
              <tr key={name}>
                <td className="num">
                  <b>{name}</b>
                </td>
                <td className="kr">{meaning}</td>
                <td className={taken ? 'taken' : 'not'}>{taken ? '뛴다' : '안 뜀'}</td>
                <td className={ok ? 'ok small' : 'err small'} title="A와 B를 직접 비교한 답과 같은가">
                  {ok ? '맞음' : '틀림'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="small muted kr" style={{ margin: '6px 0 0' }}>
        CPU는 A와 B를 직접 비교하지 않습니다. 빼기를 한 번 하고, 남은 Z·C·N·V 네 비트의 조합만 보고 점프를 정합니다. 오른쪽 칸은 그 판단이 A와 B를 직접
        비교한 답과 같은지 확인한 것입니다.
      </p>
    </section>
  );
}

// ── 장치별 활동 ───────────────────────────────────────────────────────

function Units({ run }: { run: AluRun }) {
  const max = Math.max(1, ...run.units.map((u) => u.toggles));
  const total = run.units.reduce((s, u) => s + u.gates, 0);
  const o = run.op;
  return (
    <section className="panel">
      <h3>
        장치별 활동 <span className="aside">NAND {total.toLocaleString()}개 · 출력 변화 {run.toggles.toLocaleString()}번</span>
      </h3>
      <table className="alu-units">
        <thead>
          <tr>
            <th>장치</th>
            <th className="num">NAND</th>
            <th className="num">출력 변화</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {run.units.map((u) => (
            <tr key={u.key} className={u.selected ? 'sel' : ''}>
              <td>
                <span className="kr">{u.label}</span> <span className="muted small">{u.en}</span>
              </td>
              <td className="num">{u.gates.toLocaleString()}</td>
              <td className="num">{u.toggles.toLocaleString()}</td>
              <td>
                <span className="alu-bar" style={{ width: `${(u.toggles / max) * 100}%` }} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small kr" style={{ margin: '8px 0 0', lineHeight: 1.6 }}>
        네 묶음(산술, 논리, 시프터, B 통과)이 같은 A와 B를 받아 <b>동시에</b> 계산합니다. 결과 선택기는 연산 번호 {o}(이진수 {o.toString(2).padStart(4, '0')})의 위 두
        비트 <b>{(o >> 2).toString(2).padStart(2, '0')}</b>로 그중 하나를 고릅니다. 그래서 {ALUOP_NAMES[o]}만 시켜도 다른 묶음의 게이트가 함께 움직입니다. 굵은 줄이 이번
        결과에 쓰인 장치입니다.
      </p>
    </section>
  );
}

// ── 두 구현 비교 ─────────────────────────────────────────────────────

function Compare() {
  const [n, setN] = useState(10000);
  const [state, setState] = useState<{ done: number; total: number; gateMs: number; fastMs: number; bad: CompareChunk['bad']; seed: number; running: boolean } | null>(null);
  const cancel = useRef(false);
  useEffect(() => () => void (cancel.current = true), []);

  const start = () => {
    const seed = (Date.now() & 0xffffff) >>> 0;
    const rnd = seeded(seed);
    const total = n;
    cancel.current = false;
    let acc = { done: 0, total, gateMs: 0, fastMs: 0, bad: [] as CompareChunk['bad'], seed, running: true };
    setState(acc);
    const tick = () => {
      if (cancel.current) return;
      const k = Math.min(400, total - acc.done);
      const c = getBench().compare(k, rnd);
      acc = { ...acc, done: acc.done + k, gateMs: acc.gateMs + c.gateMs, fastMs: acc.fastMs + c.fastMs, bad: [...acc.bad, ...c.bad].slice(0, 20) };
      acc.running = acc.done < total;
      setState(acc);
      if (acc.running) setTimeout(tick, 0);
    };
    setTimeout(tick, 30);
  };

  return (
    <section className="panel">
      <h3>
        두 구현 맞춰 보기 <span className="aside">관찰 모드(게이트) ⇔ 고속 모드(aluPacked)</span>
      </h3>
      <p className="small kr" style={{ margin: '0 0 8px', lineHeight: 1.6 }}>
        정밀 CPU는 이 게이트 회로로, 고속 CPU는 같은 규칙을 몇 줄의 산술식으로 계산합니다. 무작위 입력과 경계값(0, 1, 7FFF, 8000, FFFF …)을 두 쪽에 넣고 R과
        Z·C·N·V 다섯 출력이 모두 같은지 봅니다.
      </p>
      <div className="alu-cmp-bar">
        <span className="seg">
          {[2000, 10000, 50000].map((x) => (
            <button key={x} className={n === x ? 'on' : ''} onClick={() => setN(x)} disabled={state?.running}>
              {x.toLocaleString()}개
            </button>
          ))}
        </span>
        <button className="btn small primary" onClick={start} disabled={state?.running}>
          {state?.running ? '비교 중…' : '비교 시작'}
        </button>
        {state?.running && (
          <button className="btn small" onClick={() => ((cancel.current = true), setState({ ...state, running: false }))}>
            그만
          </button>
        )}
      </div>
      {state && (
        <div className="alu-cmp">
          <div className="alu-prog">
            <span style={{ width: `${(state.done / state.total) * 100}%` }} />
          </div>
          <div className="stat-grid small">
            <span>비교한 입력</span>
            <span className="num">
              {state.done.toLocaleString()} / {state.total.toLocaleString()} (시드 {state.seed})
            </span>
            <span>다른 결과</span>
            <span className={'num ' + (state.bad.length ? 'err' : 'ok')}>{state.bad.length ? `${state.bad.length}개 이상` : '0개'}</span>
            <span>게이트 ALU</span>
            <span className="num">{state.gateMs > 0 ? `초당 ${Math.round((state.done / state.gateMs) * 1000).toLocaleString()}번` : '—'}</span>
            <span>고속 함수</span>
            <span className="num">{state.fastMs > 0 ? `초당 ${Math.round((state.done / state.fastMs) * 1000).toLocaleString()}번` : '—'}</span>
          </div>
          {state.bad.slice(0, 5).map((x, i) => (
            <div key={i} className="small err num">
              {ALUOP_NAMES[x.op]} {hex4(x.a)}, {hex4(x.b)}, cin {x.cin}: 게이트 {hex4(x.gate.r)} / 고속 {hex4(x.fast.r)}
            </div>
          ))}
          {!state.running && (
            <p className="small muted kr" style={{ margin: '6px 0 0' }}>
              속도는 지금 이 브라우저에서 잰 값입니다. 게이트 쪽은 입력마다 NAND 망 전체가 안정될 때까지 시뮬레이션하므로 훨씬 느립니다.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

// ── 논리 분석기 ───────────────────────────────────────────────────────

function sigVal(f: AluFrame, sig: 'cout' | 'sum' | 'r', k: number): number {
  return ((sig === 'cout' ? f.cout : sig === 'sum' ? f.sum : f.r) >>> k) & 1;
}

function Analyzer({ run, sig, t, onT }: { run: AluRun; sig: 'cout' | 'sum' | 'r'; t: number; onT: (t: number) => void }) {
  const W = 900;
  const RH = 16;
  const LW = 40;
  const TOP = 4;
  const H = TOP + 16 * RH + 22;
  const n = run.frames.length; // steps + 1
  const span = W - LW - 10;
  const x = (i: number) => LW + (i / n) * span;
  const ref = useRef<SVGSVGElement>(null);
  const prefix = sig === 'cout' ? 'c' : sig === 'sum' ? 's' : 'R';

  const rows = useMemo(() => {
    const out: { d: string; hi: [number, number][] }[] = [];
    for (let k = 0; k < 16; k++) {
      const y0 = TOP + k * RH;
      const yh = y0 + 3;
      const yl = y0 + RH - 3;
      let v = sigVal(run.frames[0], sig, k);
      let d = `M${x(0)},${v ? yh : yl}`;
      const hi: [number, number][] = [];
      let hs = v ? 0 : -1;
      for (let i = 1; i < n; i++) {
        const nv = sigVal(run.frames[i], sig, k);
        if (nv !== v) {
          d += ` H${x(i)} V${nv ? yh : yl}`;
          if (nv) hs = i;
          else if (hs >= 0) {
            hi.push([hs, i]);
            hs = -1;
          }
          v = nv;
        }
      }
      d += ` H${x(n)}`;
      if (hs >= 0) hi.push([hs, n]);
      out.push({ d, hi });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, sig]);

  const tick = n > 60 ? 10 : n > 24 ? 5 : 1;
  const pick = (e: RPointerEvent<SVGSVGElement>) => {
    const r = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    onT(Math.max(0, Math.min(n - 1, Math.floor(((px - LW) / span) * n))));
  };
  const cx = (x(t) + x(t + 1)) / 2;

  return (
    <svg
      ref={ref}
      className="analyzer"
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      onPointerDown={(e) => {
        (e.target as Element).setPointerCapture?.(e.pointerId);
        pick(e);
      }}
      onPointerMove={(e) => e.buttons & 1 && pick(e)}
      role="img"
      aria-label="게이트 지연에 따른 신호 파형"
    >
      {Array.from({ length: Math.floor((n - 1) / tick) + 1 }, (_, j) => j * tick).map((i) => (
        <g key={i}>
          <line className="an-grid" x1={x(i)} x2={x(i)} y1={TOP} y2={TOP + 16 * RH} />
          <text className="an-axis" x={x(i)} y={H - 6} textAnchor="middle">
            {i}
          </text>
        </g>
      ))}
      {rows.map((r, k) => (
        <g key={k}>
          <text className="an-label" x={LW - 8} y={TOP + k * RH + RH / 2 + 4} textAnchor="end">
            {prefix}
            {k}
          </text>
          {r.hi.map(([a, b]) => (
            <rect key={a} className="an-hi" x={x(a)} y={TOP + k * RH + 3} width={x(b) - x(a)} height={RH - 6} />
          ))}
          <path className="an-wave" d={r.d} />
        </g>
      ))}
      <rect className="an-cursor-band" x={x(t)} y={TOP - 2} width={Math.max(1, x(t + 1) - x(t))} height={16 * RH + 4} />
      <line className="an-cursor" x1={cx} x2={cx} y1={TOP - 2} y2={TOP + 16 * RH + 2} />
    </svg>
  );
}

// ── 시점 t의 비트 격자 ────────────────────────────────────────────────

type RowFn = (f: AluFrame, k: number) => number;

function BitGrid({ run, t, bit, onBit }: { run: AluRun; t: number; bit: number; onBit: (k: number) => void }) {
  const arith = isArith(run.op);
  const rows: [string, RowFn][] = useMemo(() => {
    const cin: RowFn = (f, k) => (k === 0 ? f.cin0 : (f.cout >>> (k - 1)) & 1);
    const list: [string, RowFn][] = [['A', (_f, k) => (run.a >>> k) & 1]];
    if (arith) {
      list.push([run.op === ALUOP.SUB || run.op === ALUOP.SBC ? 'B 뒤집음' : 'B', (f, k) => (f.bInv >>> k) & 1]);
      list.push(['올림 들어옴', cin]);
      list.push(['합 s', (f, k) => (f.sum >>> k) & 1]);
      list.push(['올림 나감 c', (f, k) => (f.cout >>> k) & 1]);
    } else {
      list.push(['B', (_f, k) => (run.b >>> k) & 1]);
    }
    list.push(['결과 R', (f, k) => (f.r >>> k) & 1]);
    return list;
  }, [run, arith]);

  // 각 칸이 마지막으로 바뀐 프레임
  const last = useMemo(
    () =>
      rows.map(([, fn]) =>
        Array.from({ length: 16 }, (_, k) => {
          let lt = 0;
          for (let i = 1; i < run.frames.length; i++) if (fn(run.frames[i], k) !== fn(run.frames[i - 1], k)) lt = i;
          return lt;
        }),
      ),
    [rows, run],
  );

  const f = run.frames[Math.min(t, run.frames.length - 1)];
  const p = t > 0 ? run.frames[t - 1] : null;
  const cols = Array.from({ length: 16 }, (_, j) => 15 - j);

  return (
    <table className="bitgrid">
      <thead>
        <tr>
          <th />
          {cols.map((k) => (
            <th key={k} className={k === bit ? 'sel' : ''} onClick={() => onBit(k)}>
              {k}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, fn], r) => (
          <tr key={name}>
            <th className="kr">{name}</th>
            {cols.map((k) => {
              const v = fn(f, k);
              const changed = p !== null && fn(p, k) !== v;
              const pending = t < last[r][k];
              return (
                <td key={k} className={k === bit ? 'sel' : ''} onClick={() => onBit(k)}>
                  <span className={'bit' + (v ? ' one' : '') + (changed ? ' changed' : '') + (pending ? ' pending' : '')}>{v}</span>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ── 전가산기 하나의 속 ────────────────────────────────────────────────

function FullAdderAt({ run, t, k }: { run: AluRun; t: number; k: number }) {
  const bench = getBench();
  const f = run.frames[Math.min(t, run.frames.length - 1)];
  const gates: GateValue[] = Array.from({ length: 15 }, (_, j) => {
    const o = (k * 15 + j) * 3;
    let lt = -1;
    for (let i = Math.min(t, run.frames.length - 1); i >= 1; i--)
      if (run.frames[i].fa[o + 2] !== run.frames[i - 1].fa[o + 2]) {
        lt = i;
        break;
      }
    return { a: f.fa[o], b: f.fa[o + 1], out: f.fa[o + 2], t: lt };
  });
  const a = (run.a >>> k) & 1;
  const b = (f.bInv >>> k) & 1;
  const cin = k === 0 ? f.cin0 : (f.cout >>> (k - 1)) & 1;
  const fin = run.bits[k];
  let story: ReactNode;
  if (!isArith(run.op))
    story = (
      <>
        지금 연산({ALUOP_NAMES[run.op]})은 덧셈기의 결과를 쓰지 않지만, 덧셈기도 같은 입력을 받아 계산하고 있습니다. 결과 선택기가 그 출력을 고르지 않을 뿐입니다.
      </>
    );
  else if (fin.a && (run.bInv >>> k) & 1) story = <>두 입력이 모두 1이라, 아래 자리의 올림을 기다리지 않고 바로 올림을 만듭니다 (생성, generate).</>;
  else if (fin.a !== ((run.bInv >>> k) & 1))
    story = <>입력 하나만 1이라, 아래 자리에서 올림이 와야 이 자리의 올림이 정해집니다 (전달, propagate). 그래서 올림이 늦게 안정됩니다.</>;
  else story = <>두 입력이 모두 0이라 올림을 만들지도 전달하지도 않습니다 (소멸, kill).</>;
  const changed = gates.filter((g) => g.t !== undefined && g.t >= 0).length;
  return (
    <div className="fagates">
      <div className="small kr" style={{ lineHeight: 1.6 }}>
        <b>t = {t}</b>: a={a}, b={b}, 올림 들어옴={cin} → 합 {(f.sum >>> k) & 1}, 올림 나감 {(f.cout >>> k) & 1}
        {t < run.steps && <span className="muted"> (최종: 합 {fin.sum}, 올림 {fin.cout})</span>}. {story} 지금까지 이 전가산기의 NAND 15개 중 {changed}개의 출력이
        바뀌었습니다.
      </div>
      <GateGraph
        topology={bench.topology.topology}
        gates={gates}
        pins={[
          { name: 'a', value: a },
          { name: 'b', value: b },
          { name: 'cin', value: cin },
        ]}
        outputs={[
          { name: 'sum', gate: bench.topology.outputs.sum },
          { name: 'cout', gate: bench.topology.outputs.cout },
        ]}
        caption={(i) => adderChipKo(bench.faChips[i])}
        height={330}
      />
      <div className="small muted kr">
        게이트 위의 t는 출력이 마지막으로 바뀐 지연(지금 시점까지), 점(·)은 아직 바뀌지 않은 게이트입니다. 빨간 선은 1, 회색 선은 0입니다. 선의 연결은 ALU 회로 자료(netlist)에서
        읽었습니다.
      </div>
    </div>
  );
}
