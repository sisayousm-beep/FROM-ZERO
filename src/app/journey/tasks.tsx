/**
 * 실습 종류마다의 작업 화면. 채점은 모두 grade.ts가 실제 엔진으로 합니다.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CircuitBoard, type BoardHandle, type BoardSel } from '../components/CircuitBoard';
import { CodeEditor } from '../components/CodeEditor';
import { MachineScreen } from '../components/MachineScreen';
import { VmScreen } from '../components/VmScreen';
import { Bit } from '../components/ui';
import { LabSim, PART_DEFS, readOut, validateCircuit, type Circuit, type Part, type PartKind } from '../lib/lab';
import { chr, hex4, s16 } from '../lib/format';
import { useVmStarted, vm } from '../lib/vm';
import { MEM, REG_NAMES } from '../../core/isa/isa';
import type { MicroOp } from '../../core/cpu/microcode';
import { disassemble } from '../../core/asm/disassembler';
import { ExerciseShell, type GradeView } from './ExerciseShell';
import {
  buildOverrides,
  PROVIDERS,
  wordsToText,
  type AsmEx,
  type BitsEx,
  type CircuitEx,
  type Exercise,
  type FsReader,
  type MicroEx,
  type PixelEx,
  type ProgramEx,
  type RamEx,
  type SeedEx,
  type ShellEx,
  type WordsEx,
} from './exercises';
import { GateRam } from './gateRam';
import { gradeAsm, gradeBits, gradeCircuit, gradeMicro, gradePixels, gradeProgram, gradeRam, gradeSeed, gradeWords, parseWords, type CaseResult, type Grade } from './grade';
import { passedCircuits, saveWork, useJourney } from './progress';

export function ExerciseView({ ex, no }: { ex: Exercise; no: string }) {
  switch (ex.kind) {
    case 'bits':
      return <BitsTask ex={ex} no={no} />;
    case 'pixels':
      return <PixelsTask ex={ex} no={no} />;
    case 'circuit':
      return <CircuitTask ex={ex} no={no} />;
    case 'ram':
      return <RamTask ex={ex} no={no} />;
    case 'micro':
      return <MicroTask ex={ex} no={no} />;
    case 'words':
      return <WordsTask ex={ex} no={no} />;
    case 'asm':
      return <AsmTask ex={ex} no={no} />;
    case 'seed':
      return <SeedTask ex={ex} no={no} />;
    case 'shell':
      return <ShellTask ex={ex} no={no} />;
    case 'program':
      return <ProgramTask ex={ex} no={no} />;
  }
}

const view = (g: Grade): GradeView => ({ ok: g.ok, summary: g.summary, problems: g.problems, cases: g.cases });

/** 작업을 조금 늦춰 저장한다 (자판을 칠 때마다 쓰지 않도록). 화면을 떠날 때는 바로 저장. */
function useSaver(id: string, value: unknown, delay = 500) {
  const latest = useRef(value);
  const pending = useRef(false);
  const first = useRef(true);
  latest.current = value;
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    pending.current = true;
    const t = setTimeout(() => {
      pending.current = false;
      saveWork(id, latest.current);
    }, delay);
    return () => clearTimeout(t);
  }, [id, value, delay]);
  useEffect(
    () => () => {
      if (pending.current) saveWork(id, latest.current);
    },
    [id],
  );
}

// ── 비트 ─────────────────────────────────────────────────────────

function BitsTask({ ex, no }: { ex: BitsEx; no: string }) {
  const j = useJourney();
  const init = j.ex[ex.id]?.work;
  const [v, setV] = useState(typeof init === 'number' ? init : 0);
  useSaver(ex.id, v);
  const mask = ex.width === 16 ? 0xffff : 0xff;
  const read = (x: number) => (ex.read === 'signed' ? String(s16(x)) : ex.read === 'ascii' ? `${x} (${chr(x)})` : String(x));
  const cols: number[] = [];
  for (let i = ex.width - 1; i >= 0; i--) cols.push(i);
  return (
    <ExerciseShell ex={ex} no={no} work={() => v} check={() => view(gradeBits(v, ex.target, ex.width, read))} reset={() => setV(0)} solve={() => setV(ex.target)}>
      <div className="jr-bits">
        <div className={'jr-bitrow w' + ex.width}>
          {cols.map((i) => (
            <div key={i} className={'jr-bitcol' + (i % 4 === 0 && i > 0 ? ' gap' : '')}>
              <Bit v={(v >> i) & 1} onClick={() => setV((x) => (x ^ (1 << i)) & mask)} title={`${i}번 비트 (자리 값 ${2 ** i})`} />
              <span className="jr-place num">{ex.width === 8 ? 2 ** i : i}</span>
            </div>
          ))}
        </div>
        <div className="jr-readout">
          <span className="kr">10진수</span>
          <b className="num">{v}</b>
          <span className="kr">16진수</span>
          <b className="num">{ex.width === 16 ? hex4(v) : v.toString(16).toUpperCase().padStart(2, '0')}</b>
          {ex.width === 16 && (
            <>
              <span className="kr">부호 있는 수</span>
              <b className="num">{s16(v)}</b>
              <span className="kr">글자 (ASCII)</span>
              <b className="num">{chr(v)}</b>
            </>
          )}
        </div>
        <p className="small muted kr">{ex.width === 8 ? '아래 숫자는 그 자리의 값입니다.' : '아래 숫자는 비트 번호입니다 (오른쪽이 0번, 자리 값 1).'} 상자를 누르면 0과 1이 바뀝니다.</p>
      </div>
    </ExerciseShell>
  );
}

// ── 비트로 그린 그림 ─────────────────────────────────────────────

function PixelGrid({ rows, onToggle, label }: { rows: number[]; onToggle?: (y: number, bit: number) => void; label: string }) {
  return (
    <div className="jr-px" role="group" aria-label={label}>
      {rows.map((r, y) => (
        <div key={y} className="jr-px-row">
          {[7, 6, 5, 4, 3, 2, 1, 0].map((b) => {
            const on = (r >> b) & 1;
            return onToggle ? (
              <button key={b} type="button" className={on ? 'on' : ''} aria-pressed={!!on} aria-label={`${y + 1}번째 줄, 자리 값 ${1 << b}`} onClick={() => onToggle(y, b)} />
            ) : (
              <i key={b} className={on ? 'on' : ''} />
            );
          })}
          <span className="num">{r}</span>
        </div>
      ))}
    </div>
  );
}

function PixelsTask({ ex, no }: { ex: PixelEx; no: string }) {
  const j = useJourney();
  const init = j.ex[ex.id]?.work;
  const blank = () => ex.rows.map(() => 0);
  const [rows, setRows] = useState<number[]>(() => (Array.isArray(init) && init.length === ex.rows.length && init.every((r) => Number.isInteger(r)) ? (init as number[]) : blank()));
  useSaver(ex.id, rows);
  return (
    <ExerciseShell ex={ex} no={no} work={() => rows} check={() => view(gradePixels(rows, ex.rows))} reset={() => setRows(blank())} solve={() => setRows([...ex.rows])} checkNote="줄마다 1바이트를 목표와 비교합니다.">
      <div className="jr-pixels">
        <div>
          <div className="label kr">목표</div>
          <PixelGrid rows={ex.rows} label="목표 그림" />
        </div>
        <div>
          <div className="label kr">여러분의 비트</div>
          <PixelGrid rows={rows} label="점을 눌러 그리는 판" onToggle={(y, b) => setRows((rs) => rs.map((r, i) => (i === y ? r ^ (1 << b) : r)))} />
        </div>
        <p className="small muted kr">줄 오른쪽의 수는 그 줄 8비트를 이진수로 읽은 값입니다. 점을 누르면 비트가 바뀌고 수도 함께 바뀝니다. 이 그림 전체는 8바이트입니다.</p>
      </div>
    </ExerciseShell>
  );
}

// ── 게이트로 만든 메모리 ─────────────────────────────────────────

const bin = (v: number, n: number) => v.toString(2).padStart(n, '0');

function RamTask({ ex, no }: { ex: RamEx; no: string }) {
  const j = useJourney();
  const init = j.ex[ex.id]?.work;
  const [ram, setRam] = useState(() => new GateRam(Array.isArray(init) ? (init as number[]) : []));
  const [addr, setAddr] = useState(0);
  const [data, setData] = useState(0);
  const [we, setWe] = useState(0);
  const [, setVer] = useState(0);
  ram.set(addr, data, we);
  const cells = ram.cells();
  useSaver(ex.id, useMemo(() => cells, [cells.join()])); // eslint-disable-line react-hooks/exhaustive-deps
  const row = (label: string, v: number, n: number, set: (f: (x: number) => number) => void) => (
    <div className="jr-ram-row">
      <span className="kr small">{label}</span>
      <span className="jr-ram-bits">
        {Array.from({ length: n }, (_, i) => n - 1 - i).map((b) => (
          <Bit key={b} v={(v >> b) & 1} onClick={() => set((x) => x ^ (1 << b))} title={`${label} ${b}번 비트`} />
        ))}
      </span>
      <span className="num small muted">{n > 1 ? `= ${v}` : ''}</span>
    </div>
  );
  return (
    <ExerciseShell
      ex={ex}
      no={no}
      work={() => cells}
      check={() => {
        ram.set(addr, data, we);
        return view(gradeRam({ cells: ram.cells(), addr, out: ram.out }, ex.cells, ex.read));
      }}
      reset={() => {
        setRam(new GateRam());
        setAddr(0);
        setData(0);
        setWe(0);
      }}
      solve={() => {
        const r = new GateRam();
        for (const [a, v] of Object.entries(ex.cells)) {
          r.set(+a, v, 1);
          r.pulse();
        }
        setRam(r);
        setAddr(ex.read);
        setWe(0);
      }}
      checkNote="칸마다 저장된 값을 회로의 플립플롭에서 읽어 봅니다."
    >
      <div className="jr-ram">
        <div className="jr-ram-ctl">
          {row('주소', addr, 3, setAddr)}
          {row('데이터', data, 4, setData)}
          {row('WE (쓰기)', we, 1, setWe)}
          <button
            className="btn"
            onClick={() => {
              ram.set(addr, data, we);
              ram.pulse();
              setVer((x) => x + 1);
            }}
          >
            클록 한 번
          </button>
          <div className="jr-readout">
            <span className="kr">출력 (지금 주소의 값)</span>
            <b className="num">{bin(ram.out, 4)}</b>
          </div>
          <p className="small muted kr">NAND {ram.gates.toLocaleString()}개로 된 회로를 시뮬레이션합니다. 표의 값은 회로 안 플립플롭의 출력입니다.</p>
        </div>
        <table className="grid jr-ram-cells">
          <thead>
            <tr>
              <th className="kr">주소</th>
              <th className="kr">저장된 값</th>
            </tr>
          </thead>
          <tbody>
            {cells.map((v, a) => (
              <tr key={a} className={a === addr ? 'hl' : ''}>
                <td className="num">
                  {bin(a, 3)} ({a}번)
                </td>
                <td className="num">{bin(v, 4)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ExerciseShell>
  );
}

// ── 기계어 직접 적기 ─────────────────────────────────────────────

function WordsTask({ ex, no }: { ex: WordsEx; no: string }) {
  const [text, setText] = useCode(ex);
  const { words } = parseWords(text);
  const lines = words.length ? disassemble((a) => words[a - MEM.KERNEL_START] ?? 0, MEM.KERNEL_START, words.length).filter((l) => l.addr < MEM.KERNEL_START + words.length) : [];
  const regs = (r: Record<number, number>) =>
    Object.entries(r)
      .map(([k, v]) => `R${k}=${s16(v)}`)
      .join(' ');
  return (
    <ExerciseShell
      ex={ex}
      no={no}
      wide
      work={() => text}
      check={() => {
        const g = gradeWords(text, ex.tests, ex.require);
        return {
          ...view(g),
          extra: g.trace.length ? (
            <div className="jr-trace">
              <div className="label kr">정밀 CPU가 한 일 (첫 번째 시험, 한 줄 = 한 클록, 값은 16진수)</div>
              <ol className="num">
                {g.trace.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ol>
            </div>
          ) : undefined,
        };
      }}
      reset={() => setText(ex.start)}
      solve={() => setText(ex.solution)}
      checkNote={`워드를 0410번지부터 넣고 정밀 CPU로 실행합니다. 시험 ${ex.tests.length}가지.`}
    >
      <div className="jr-code">
        <div className="jr-words">
          <textarea className="field num" spellCheck={false} rows={8} value={text} onChange={(e) => setText(e.target.value)} aria-label="16진수 워드" />
          <div className="label kr">CPU가 읽는 뜻 (역어셈블러)</div>
          <table className="grid">
            <tbody>
              {lines.map((l) => (
                <tr key={l.addr}>
                  <td className="num muted">{hex4(l.addr)}</td>
                  <td className="num">{l.words.map(hex4).join(' ')}</td>
                  <td className="num">{l.text}</td>
                </tr>
              ))}
              {!lines.length && (
                <tr>
                  <td className="small muted kr">아직 워드가 없습니다.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="jr-tests">
          <div className="label kr">쓸 수 있는 명령 (뒤의 수는 16진수 네 글자)</div>
          <table className="grid">
            <tbody>
              {ex.table.map(([w, name, what]) => (
                <tr key={w}>
                  <td className="num">{w}</td>
                  <td className="num">{name}</td>
                  <td className="kr small">{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="label kr">시험</div>
          <table className="grid">
            <tbody>
              {ex.tests.map((t, i) => (
                <tr key={i}>
                  <td className="num">{regs(t.regs) || '실행'}</td>
                  <td className="num">→ R0={s16(t.r0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted kr">워드는 빈칸이나 줄바꿈으로 띄어 씁니다. ; 뒤는 설명이라 메모리에 들어가지 않습니다.</p>
        </div>
      </div>
    </ExerciseShell>
  );
}

// ── 회로 ─────────────────────────────────────────────────────────

const PROVIDED = new Set<PartKind>(PROVIDERS.map((e) => e.provides!));

function restoreCircuit(work: unknown, start: Circuit): Circuit | null {
  if (!work) return null;
  try {
    const c = validateCircuit(work);
    // 단자(입력·출력)는 실습이 정한 그대로여야 한다
    for (const t of start.parts) if (!c.parts.some((p) => p.id === t.id && p.kind === t.kind)) return null;
    return c;
  } catch {
    return null;
  }
}

function CircuitTask({ ex, no }: { ex: CircuitEx; no: string }) {
  const j = useJourney();
  const passed = passedCircuits(j);
  const ovKey = PROVIDERS.map((e) => (e.provides !== ex.provides && passed[e.id] ? e.id + JSON.stringify(passed[e.id]) : '')).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const overrides = useMemo(() => buildOverrides(passed, ex.provides), [ovKey]);
  const [circuit, setCircuit] = useState<Circuit>(() => restoreCircuit(j.ex[ex.id]?.work, ex.start) ?? structuredClone(ex.start));
  const [sel, setSel] = useState<BoardSel | null>(null);
  const [, setVer] = useState(0);
  const bump = () => setVer((x) => x + 1);
  const [step, setStep] = useState<number | null>(null);
  const board = useRef<BoardHandle>(null);
  useSaver(ex.id, circuit);

  const topo = JSON.stringify([circuit.parts.map((p) => [p.id, p.kind]), circuit.wires.map((w) => [w.from, w.to])]);
  const sim = useMemo(() => {
    try {
      return { lab: new LabSim(circuit, overrides), err: null as string | null };
    } catch (e) {
      return { lab: new LabSim(circuit), err: String((e as Error).message ?? e) };
    }
  }, [topo, overrides]); // eslint-disable-line react-hooks/exhaustive-deps
  const lab = sim.lab;

  const termIds = useMemo(() => new Set(ex.start.parts.map((p) => p.id)), [ex]);
  const inPart = (n: string) => circuit.parts.find((p) => p.kind === 'in' && p.label === n);
  const outPart = (n: string) => circuit.parts.find((p) => p.kind === 'out' && p.label === n);

  const onChange = useCallback((update: (c: Circuit) => Circuit) => {
    setCircuit(update);
    setStep(null);
  }, []);

  const toggle = (p: Part) => {
    if (p.kind !== 'in') return;
    p.value = (p.value ?? 0) ^ 1;
    lab.setInput(p.id, p.value);
    lab.settle();
    setStep(null);
    bump();
  };

  /** 조합 회로: 한 줄의 입력을 스위치에 놓고 (채점과 같이) 전원을 새로 켠다. */
  const applyRow = (row: number) => {
    const k = ex.spec.inputs.length;
    ex.spec.inputs.forEach((n, i) => {
      const p = inPart(n);
      if (p) p.value = (row >> (k - 1 - i)) & 1;
    });
    lab.powerOn();
    bump();
  };

  /** 순차 회로: 채점과 같은 차례로 0번부터 k번 단계까지 적용한다. */
  const replay = (k: number) => {
    const seq = ex.spec.seq!;
    for (const n of ex.spec.inputs) {
      const p = inPart(n);
      if (p) p.value = 0;
    }
    for (const [n, v] of Object.entries(seq[0].set)) {
      const p = inPart(n);
      if (p) p.value = v;
    }
    lab.powerOn();
    for (let i = 0; i <= k && i < seq.length; i++) {
      for (const [n, v] of Object.entries(seq[i].set)) {
        const p = inPart(n);
        if (!p) continue;
        p.value = v;
        lab.setInput(p.id, v);
      }
      lab.settle();
    }
    setStep(k);
    bump();
  };

  const badge = (p: Part) => (overrides[p.kind] ? '내 것' : PROVIDED.has(p.kind) ? '기준' : undefined);
  const fit = (c: Circuit) => setTimeout(() => board.current?.fit(c), 30);

  const check = (): GradeView => {
    const g = gradeCircuit(circuit, ex.spec, overrides);
    const stepOf = ex.spec.seq ? ex.spec.seq.map((s, i) => (s.expect ? i : -1)).filter((i) => i >= 0) : [];
    return {
      ...view(g),
      summary: g.summary + (g.cases.length ? ` NAND ${g.nand}개로 만들어졌습니다.` : ''),
      cases: g.cases.map((c, i) => ({ ...c, show: ex.spec.fn ? () => applyRow(i) : () => replay(stepOf[i]) })),
    };
  };

  const cur = ex.spec.inputs.map((n) => inPart(n)?.value ?? 0);
  const live = ex.spec.outputs.map((n) => {
    const p = outPart(n);
    return p ? readOut(lab, p) : 0;
  });
  const used = [...new Set(circuit.parts.map((p) => p.kind))].filter((k) => PROVIDED.has(k));

  return (
    <ExerciseShell
      ex={ex}
      no={no}
      wide
      work={() => circuit}
      check={check}
      reset={() => {
        const c = structuredClone(ex.start);
        setCircuit(c);
        setStep(null);
        fit(c);
      }}
      solve={() => {
        const c = structuredClone(ex.solution);
        setCircuit(c);
        setStep(null);
        fit(c);
      }}
      checkNote={ex.spec.fn ? `입력 ${2 ** ex.spec.inputs.length}가지를 모두 넣어 봅니다.` : `${ex.spec.seq!.length}단계를 차례로 적용합니다.`}
    >
      <div className="jr-circuit">
        <aside className="jr-palette" aria-label="부품 상자">
          <div className="label kr">부품</div>
          {ex.palette.map((k) => (
            <button key={k} className="pal-item" onClick={() => board.current?.addPart(k)} title={PART_DEFS[k].desc}>
              <b>{PART_DEFS[k].short}</b>
              <span>{PART_DEFS[k].name}</span>
              {overrides[k] ? <i className="jr-own">내 것</i> : PROVIDED.has(k) ? <i className="jr-ref">기준</i> : null}
            </button>
          ))}
          <p className="small muted kr jr-palette-help">출력 핀(오른쪽)에서 입력 핀(왼쪽)으로 끌어 잇습니다. 스위치는 눌러서 켭니다. 선이나 부품을 고르고 Delete로 지웁니다.</p>
        </aside>
        <CircuitBoard
          ref={board}
          className="jr-board"
          circuit={circuit}
          onChange={onChange}
          lab={lab}
          sel={sel}
          onSel={setSel}
          onToggle={toggle}
          fixed={(p) => termIds.has(p.id)}
          badge={badge}
          ariaLabel={ex.title + ' 회로 판'}
        />
        <aside className="jr-spec">
          <SpecView ex={ex} cur={cur} live={live} stable={lab.stable} step={step} onRow={applyRow} onStep={replay} />
          <div className="jr-meter small">
            <span className="kr">NAND</span>
            <b className="num">{lab.gateCount}</b>
            {ex.spec.maxNand !== undefined && <span className="kr">/ 최대 {ex.spec.maxNand}</span>}
          </div>
          {used.length > 0 && (
            <p className="small kr jr-origin">
              {used.map((k) => (
                <span key={k}>
                  {PART_DEFS[k].short}: {overrides[k] ? <b className="jr-own-t">여러분이 만든 회로</b> : <span className="jr-ref-t">기준 칩 (그 실습을 아직 통과하지 않음)</span>}
                  <br />
                </span>
              ))}
            </p>
          )}
          {sim.err && <p className="small err kr">{sim.err} · 기준 칩으로 대신 보여 줍니다.</p>}
          {lab.issues
            .filter((i) => i.level === 'error')
            .map((i, k) => (
              <p key={k} className="small err kr">
                {i.msg}
              </p>
            ))}
          {!lab.stable && <p className="small err kr">회로가 안정되지 않습니다 (진동). 되먹임 고리를 확인하세요.</p>}
        </aside>
      </div>
    </ExerciseShell>
  );
}

function SpecView({
  ex,
  cur,
  live,
  stable,
  step,
  onRow,
  onStep,
}: {
  ex: CircuitEx;
  cur: number[];
  live: number[];
  stable: boolean;
  step: number | null;
  onRow: (row: number) => void;
  onStep: (k: number) => void;
}) {
  const { inputs, outputs, fn, seq } = ex.spec;
  if (fn) {
    const k = inputs.length;
    const row = cur.reduce((r, b) => (r << 1) | b, 0);
    const want = fn(cur);
    if (k > 4)
      return (
        <div className="jr-specbox">
          <div className="label kr">지금 스위치에서 기대하는 출력</div>
          <table className="grid jr-tt">
            <thead>
              <tr>
                {outputs.map((o) => (
                  <th key={o}>{o}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>{want.map((v, i) => <td key={i} className={'num' + (stable && live[i] === v ? ' ok' : ' no')}>{v} {stable ? (live[i] === v ? '✓' : `(지금 ${live[i]})`) : ''}</td>)}</tr>
            </tbody>
          </table>
          <p className="small muted kr">입력 조합은 {2 ** k}가지라 표 대신 지금 스위치 상태만 보여 줍니다. 확인하기는 모두 시험합니다.</p>
        </div>
      );
    const rows = Array.from({ length: 1 << k }, (_, r) => Array.from({ length: k }, (_, i) => (r >> (k - 1 - i)) & 1));
    return (
      <div className="jr-specbox">
        <div className="label kr">만들어야 할 진리표</div>
        <table className="grid jr-tt">
          <thead>
            <tr>
              {inputs.map((n) => (
                <th key={n}>{n}</th>
              ))}
              {outputs.map((n) => (
                <th key={n} className="out">
                  {n}
                </th>
              ))}
              <th className="kr">지금</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((ins, r) => {
              const w = fn(ins);
              const here = r === row;
              return (
                <tr key={r} className={here ? 'hl' : ''} onClick={() => onRow(r)} title="이 줄의 입력을 스위치에 놓기">
                  {ins.map((b, i) => (
                    <td key={i} className="num">
                      {b}
                    </td>
                  ))}
                  {w.map((b, i) => (
                    <td key={'o' + i} className="num out">
                      {b}
                    </td>
                  ))}
                  <td className="num">{here ? (stable ? (live.every((v, i) => v === w[i]) ? '✓' : live.join(' ')) : '~') : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="small muted kr">줄을 누르면 그 입력을 스위치에 놓습니다. '지금' 칸은 여러분 회로의 실제 출력입니다.</p>
      </div>
    );
  }
  const s = seq!;
  const at = step ?? -1;
  return (
    <div className="jr-specbox">
      <div className="label kr">시험 순서 (전원을 켠 뒤 차례로)</div>
      <ol className="jr-seq">
        {s.map((x, i) => (
          <li key={i} className={i === at ? 'hl' : i < at ? 'done' : ''}>
            <span className="num">{Object.entries(x.set).map(([n, v]) => `${n}=${v}`).join(' ')}</span>
            {x.expect && <span className="num"> → {Object.entries(x.expect).map(([n, v]) => `${n}=${v}`).join(' ')}</span>}
            <span className="small muted kr"> {x.note}</span>
            {i === at && x.expect && (
              <span className={'num small ' + (Object.entries(x.expect).every(([n], q) => live[outputs.indexOf(n)] === x.expect![n] || q < 0) ? 'ok' : 'err')}>
                {' '}
                지금 {outputs.map((o, q) => `${o}=${live[q]}`).join(' ')}
              </span>
            )}
          </li>
        ))}
      </ol>
      <div className="toolbar">
        <button className="btn small" onClick={() => onStep(0)}>
          처음부터
        </button>
        <button className="btn small" onClick={() => onStep(Math.min(s.length - 1, at + 1))} disabled={at >= s.length - 1}>
          다음 단계 ▸
        </button>
      </div>
      <p className="small muted kr">단계를 누르면 여러분 회로에 그 단계까지 차례로 적용합니다. 스위치를 직접 눌러 봐도 됩니다.</p>
    </div>
  );
}

// ── 마이크로 연산 ────────────────────────────────────────────────

function MicroTask({ ex, no }: { ex: MicroEx; no: string }) {
  const j = useJourney();
  const init = j.ex[ex.id]?.work;
  const valid = (x: unknown): number[] => (Array.isArray(x) ? x.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < ex.cards.length) : []);
  const [order, setOrder] = useState<number[]>(() => [...new Set(valid(init))]);
  const [traces, setTraces] = useState<string[][] | null>(null);
  useSaver(ex.id, order);
  const w = ex.words[0];
  const rd = REG_NAMES[(w >> 9) & 7];
  const rs = REG_NAMES[(w >> 6) & 7];
  const text = (op: MicroOp) => op.rtl.replace(/\bRd\b/g, rd).replace(/\bRs\b/g, rs).replace(/\s{2,}/g, '  ');
  const move = (k: number, d: number) =>
    setOrder((o) => {
      const n = [...o];
      const t = k + d;
      if (t < 0 || t >= n.length) return o;
      [n[k], n[t]] = [n[t], n[k]];
      return n;
    });
  const s0 = ex.setups[0];
  const start = [
    `PC=${hex4(0x40)}`,
    ...Object.entries(s0.regs).map(([r, v]) => `${REG_NAMES[+r]}=${hex4(v & 0xffff)}${+r === 7 ? '' : ` (${s16(v)})`}`),
    `M[0040]=${hex4(w)} (${ex.asm})`,
    ...(s0.mem ? [`M[${hex4(s0.mem.addr)}]=${s0.mem.words.map((x) => hex4(x)).join(' ')}`] : []),
  ];
  return (
    <ExerciseShell
      ex={ex}
      no={no}
      wide
      work={() => order}
      check={() => {
        const g = gradeMicro(
          order.map((i) => ex.cards[i]),
          ex.setups,
        );
        setTraces(g.traces);
        return {
          ...view(g),
          extra: g.traces[0]?.length ? (
            <div className="jr-trace">
              <div className="label kr">여러분의 순서로 CPU가 실제로 한 일 (첫 번째 시험, 클록마다, 값은 16진수)</div>
              <ol className="num">
                {g.traces[0].map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ol>
            </div>
          ) : undefined,
        };
      }}
      reset={() => {
        setOrder([]);
        setTraces(null);
      }}
      solve={() => setOrder([...ex.solution])}
      checkNote={`시험 ${ex.setups.length}가지: 같은 명령을 실제 CPU가 실행한 결과와 레지스터, PC, 플래그, 메모리를 비교합니다.`}
    >
      <div className="jr-micro">
        <div className="jr-micro-start small">
          <span className="label kr">시작 상태 (16진수, 괄호 안은 10진수)</span> <span className="num">{start.join('  ')}</span>
        </div>
        <div className="jr-micro-cols">
          <div>
            <div className="label kr">카드 상자 (누르면 순서 끝에 놓임)</div>
            <div className="jr-cards">
              {ex.cards.map((op, i) =>
                order.includes(i) ? null : (
                  <button key={i} className="jr-card num" onClick={() => setOrder((o) => [...o, i])}>
                    {text(op)}
                  </button>
                ),
              )}
              {order.length === ex.cards.length && <span className="small muted kr">상자가 비었습니다.</span>}
            </div>
          </div>
          <div>
            <div className="label kr">제어 순서 (한 줄 = 한 클록)</div>
            <ol className="jr-order">
              {order.map((ci, k) => (
                <li key={ci}>
                  <span className="jr-clk num">{k + 1}</span>
                  <span className="num jr-order-t">{text(ex.cards[ci])}</span>
                  <button className="btn small ghost" onClick={() => move(k, -1)} disabled={k === 0} aria-label="위로">
                    ↑
                  </button>
                  <button className="btn small ghost" onClick={() => move(k, 1)} disabled={k === order.length - 1} aria-label="아래로">
                    ↓
                  </button>
                  <button className="btn small ghost" onClick={() => setOrder((o) => o.filter((x) => x !== ci))} aria-label="빼기">
                    ×
                  </button>
                </li>
              ))}
              {!order.length && <li className="small muted kr">아직 비어 있습니다. 왼쪽에서 카드를 고르세요.</li>}
            </ol>
          </div>
        </div>
        {traces && !traces[0]?.length && <p className="small muted kr">실행된 클록이 없습니다.</p>}
      </div>
    </ExerciseShell>
  );
}

// ── 어셈블리와 SEED ──────────────────────────────────────────────

function useCode(ex: Exercise & { start: string }) {
  const j = useJourney();
  const init = j.ex[ex.id]?.work;
  const [code, setCode] = useState(typeof init === 'string' ? init : ex.start);
  useSaver(ex.id, code, 700);
  return [code, setCode] as const;
}

function AsmTask({ ex, no }: { ex: AsmEx; no: string }) {
  const [code, setCode] = useCode(ex);
  const [errs, setErrs] = useState<number[]>([]);
  const regs = (r: Record<number, number>) =>
    Object.entries(r)
      .map(([k, v]) => `R${k}=${s16(v)}`)
      .join(' ');
  return (
    <ExerciseShell
      ex={ex}
      no={no}
      wide
      work={() => code}
      check={() => {
        const g = gradeAsm(code, ex.tests, { forbid: ex.forbid, require: ex.require });
        setErrs(g.errors.map((e) => e.line));
        return { ...view(g), summary: g.summary + (g.words ? ` 기계어 ${g.words}워드.` : '') };
      }}
      reset={() => (setCode(ex.start), setErrs([]))}
      solve={() => (setCode(ex.solution), setErrs([]))}
      checkNote={`시험 ${ex.tests.length}가지: 새 기계에서 레지스터를 채우고 0x0410부터 실행해 HALT 때의 R0을 봅니다.`}
    >
      <div className="jr-code">
        <div className="jr-editor">
          <CodeEditor value={code} lang="zasm" onChange={setCode} marks={{ exec: null, linked: [], errors: errs }} />
        </div>
        <div className="jr-tests">
          <div className="label kr">시험</div>
          <table className="grid">
            <tbody>
              {ex.tests.map((t, i) => (
                <tr key={i}>
                  <td className="num">{regs(t.regs)}</td>
                  <td className="num">
                    → R0={s16(t.r0)}
                    {t.memOut?.words.map((w, k) => ` [${hex4(t.memOut!.addr + k)}]=${s16(w)}`)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {ex.require && <p className="small kr">꼭 써야 하는 명령: {ex.require.map((r) => r.name).join(', ')}</p>}
          {ex.forbid && <p className="small kr">쓰면 안 되는 명령: {ex.forbid.map((f) => f.toUpperCase()).join(', ')}</p>}
          <p className="small muted kr">줄 맨 앞의 이름: 은 레이블, ; 뒤는 주석입니다. 명령 목록은 IDE의 ISA 표에 있습니다.</p>
        </div>
      </div>
    </ExerciseShell>
  );
}

function SeedTask({ ex, no }: { ex: SeedEx; no: string }) {
  const [code, setCode] = useCode(ex);
  const [errs, setErrs] = useState<number[]>([]);
  return (
    <ExerciseShell
      ex={ex}
      no={no}
      wide
      work={() => code}
      check={() => {
        const g = gradeSeed(code, ex.fn, ex.tests);
        setErrs(g.errors.map((e) => e.line));
        return { ...view(g), summary: g.summary + (g.words ? ` 시험 장치까지 합쳐 기계어 ${g.words}워드로 컴파일되었습니다.` : '') };
      }}
      reset={() => (setCode(ex.start), setErrs([]))}
      solve={() => (setCode(ex.solution), setErrs([]))}
      checkNote={`SEED 컴파일러로 컴파일해 CPU에서 실행합니다. 시험 ${ex.tests.length}가지.`}
    >
      <div className="jr-code">
        <div className="jr-editor">
          <CodeEditor value={code} lang="seed" onChange={setCode} marks={{ exec: null, linked: [], errors: errs }} />
        </div>
        <div className="jr-tests">
          <div className="label kr">시험</div>
          <table className="grid">
            <tbody>
              {ex.tests.map((t, i) => (
                <tr key={i}>
                  <td className="num">
                    {ex.fn}({t.args.join(', ')})
                  </td>
                  <td className="num">→ {ex.fn === 'is_prime' ? (t.expect ? 'true' : 'false') : t.expect}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted kr">채점기는 여러분의 함수 뒤에 main을 붙여, 함수를 부르고 결과를 메모리에 적게 한 뒤 읽습니다.</p>
        </div>
      </div>
    </ExerciseShell>
  );
}

// ── 셸 (살아 있는 가상 컴퓨터) ───────────────────────────────────

const liveReader: FsReader = {
  list: async (p) => {
    try {
      return (await vm.listdir(p)).map((e) => ({ name: e.name, type: e.type }));
    } catch {
      return null;
    }
  },
  read: async (p) => {
    try {
      return wordsToText(await vm.readfile(p));
    } catch {
      return null;
    }
  },
};

function casesView(cases: CaseResult[]): GradeView {
  const good = cases.filter((c) => c.ok).length;
  return { ok: cases.length > 0 && good === cases.length, summary: `확인 ${cases.length}개 중 ${good}개가 맞습니다.`, problems: [], cases };
}

function ShellTask({ ex, no }: { ex: ShellEx; no: string }) {
  const st = useVmStarted();
  const f = st.frame;
  useEffect(() => {
    if (st.ready && f) vm.autoPowerOn(f.powered);
  }, [st.ready, f]);
  return (
    <ExerciseShell
      ex={ex}
      no={no}
      wide
      work={() => null}
      check={async () => {
        if (!st.ready) return { ok: false, summary: '컴퓨터가 아직 준비되지 않았습니다. 잠시 뒤에 다시 누르세요.', problems: [], cases: [] };
        return casesView(await ex.check(liveReader));
      }}
      reset={() => vm.send({ type: 'type', text: 'rm /home/lab/me.txt\nrm /home/lab\n' })}
      solve={() => vm.send({ type: 'type', text: ex.solution.join('\n') + '\n' })}
      checkNote="확인하기는 이 컴퓨터의 디스크를 직접 읽습니다."
    >
      <div className="jr-shell">
        <div className="jr-vm">{st.ready ? <VmScreen label="Journey의 가상 컴퓨터" /> : <p className="small kr">가상 컴퓨터를 준비하는 중: 부트 ROM과 커널, 프로그램을 소스에서 빌드합니다…</p>}</div>
        <div className="small kr jr-shell-help">
          <p>
            화면을 한 번 누르면 키보드가 이 컴퓨터에 이어집니다. <code>help</code>로 명령 목록을, <code>ls /home</code>으로 결과를 볼 수 있습니다.
          </p>
          <p className="muted">
            컴퓨터 화면(<a href="#/computer">#/computer</a>)의 기계와 같은 기계입니다. 디스크는 이 브라우저에 저장되므로, 만든 파일은 다음에도 남아 있습니다.
          </p>
          <p className="muted">
            처음으로를 누르면 <code>rm</code>으로 파일과 디렉터리를 지웁니다. 해답 넣기는 명령을 대신 쳐 줍니다.
          </p>
        </div>
      </div>
    </ExerciseShell>
  );
}

// ── DAWN 프로그램 ────────────────────────────────────────────────

function ProgramTask({ ex, no }: { ex: ProgramEx; no: string }) {
  const [code, setCode] = useCode(ex);
  const [errs, setErrs] = useState<number[]>([]);
  return (
    <ExerciseShell
      ex={ex}
      no={no}
      wide
      work={() => code}
      check={() => {
        const g = gradeProgram(code, ex.name, ex.scenarios, ex.check);
        setErrs(g.errors.map((e) => e.line));
        return {
          ...view(g),
          summary: g.summary + (g.words ? ` /bin/${ex.name}: ${g.words}워드.` : ''),
          extra: g.vm ? <ProgramRunView ex={ex} g={g} /> : undefined,
        };
      }}
      reset={() => (setCode(ex.start), setErrs([]))}
      solve={() => (setCode(ex.solution), setErrs([]))}
      checkNote="컴파일해 디스크 사본의 /bin에 넣고, 그 디스크로 컴퓨터를 켜서 셸에 명령을 칩니다 (이 페이지 안에서)."
    >
      <div className="jr-code">
        <div className="jr-editor">
          <CodeEditor value={code} lang="seed" onChange={setCode} marks={{ exec: null, linked: [], errors: errs }} />
        </div>
        <div className="jr-tests">
          <div className="label kr">셸에 칠 명령</div>
          <ul className="num jr-cmds">
            {ex.scenarios.map((s, i) => (
              <li key={i}>
                {'> '}
                {s.command}
                {s.input !== undefined && <span className="muted kr"> (그다음 키보드로: {s.input.split('\n').join(' ↵ ')})</span>}
              </li>
            ))}
          </ul>
          <div className="label kr">확인할 것</div>
          <ul className="kr small">
            {ex.expects.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
          <p className="small muted kr">print, println, print_int, read_line 같은 함수는 std 라이브러리에, open·write는 io 라이브러리에 있습니다 (자동으로 붙음).</p>
        </div>
      </div>
    </ExerciseShell>
  );
}

function ProgramRunView({ ex, g }: { ex: ProgramEx; g: ReturnType<typeof gradeProgram> }) {
  const [msg, setMsg] = useState<ReactNode>(null);
  const install = async (run: boolean) => {
    setMsg('설치하는 중…');
    try {
      await vm.install([{ path: '/bin/' + ex.name, words: Array.from(g.image!) }], run ? ex.name : undefined);
      if (run) location.hash = '#/computer';
      else
        setMsg(
          <>
            /bin/{ex.name}에 설치했습니다. 컴퓨터가 다시 켜졌습니다. <a href="#/computer">컴퓨터 화면</a>에서 <code>{ex.name}</code>을(를) 치세요.
          </>,
        );
    } catch (e) {
      setMsg('설치하지 못했습니다: ' + String((e as Error).message ?? e));
    }
  };
  // 프로그램이 그림 화면에 그렸다면: 커널은 프로그램이 끝나면 글자 모드로 되돌리지만(after_program),
  // 그림은 메모리(E000–)에 남아 있으므로 그 메모리를 그대로 보여 줄 수 있습니다.
  const m = g.vm!.m;
  const drew = m.mem.subarray(MEM.FB_START, MEM.FB_START + MEM.FB_WORDS).some((w) => w !== 0);
  const [showFb, setShowFb] = useState(drew);
  return (
    <div className="jr-run">
      <div>
        <div className="toolbar jr-run-head">
          <span className="label kr">채점에 쓴 컴퓨터의 마지막 {showFb ? '그림 메모리' : '화면'}</span>
          <span className="grow" />
          {drew && (
            <div className="seg">
              <button className={'kr' + (showFb ? '' : ' on')} onClick={() => setShowFb(false)}>
                글자 화면
              </button>
              <button className={'kr' + (showFb ? ' on' : '')} onClick={() => setShowFb(true)}>
                그림 메모리
              </button>
            </div>
          )}
        </div>
        <MachineScreen machine={m} version={1} mode={showFb ? 2 : undefined} />
        {showFb && <p className="small muted kr">프로그램이 끝나면 커널이 화면을 글자 모드로 되돌립니다. 그림은 메모리 E000부터에 그대로 남아 있어, 그 메모리를 그림 모드로 그린 것입니다.</p>}
      </div>
      <div className="jr-run-side">
        {g.runs.map((r, i) => (
          <div key={i} className="small">
            <div className="label">&gt; {r.scenario.command}</div>
            <pre className="mono-block">{r.out.trimEnd() || ' '}</pre>
          </div>
        ))}
        {g.image && (
          <div className="jr-install">
            <p className="small kr">이 프로그램을 여러분의 가상 컴퓨터(컴퓨터 화면의 그 기계)에도 넣을 수 있습니다. 디스크를 바꾸므로 컴퓨터가 다시 켜집니다.</p>
            <div className="toolbar">
              <button className="btn" onClick={() => install(false)}>
                내 컴퓨터에 설치
              </button>
              <button className="btn" onClick={() => install(true)}>
                설치하고 실행 →
              </button>
            </div>
            {msg && <p className="small kr">{msg}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
