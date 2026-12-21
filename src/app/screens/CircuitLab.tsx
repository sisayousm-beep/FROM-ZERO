/**
 * Circuit Lab (§3): place parts, wire them, flip switches and watch the
 * NAND network answer. Every part is built from NAND gates by the same chip
 * functions the CPU is made of; the lab turns the drawing into a netlist
 * (lib/lab.ts) and runs it on the event-driven gate simulator.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LabSim,
  PART_DEFS,
  listSaves,
  loadCurrent,
  putSave,
  saveCurrent,
  truthTable,
  validateCircuit,
  type Circuit,
  type Part,
  type PartKind,
  type TruthTable,
} from '../lib/lab';
import { LAB_EXAMPLES } from '../lib/labExamples';
import { GateGraph } from '../components/GateGraph';
import { CircuitBoard, type BoardHandle, type BoardSel } from '../components/CircuitBoard';
import { useRoute } from '../router';

const PALETTE: [string, PartKind[]][] = [
  ['L0 입력과 출력', ['in', 'clock', 'const0', 'const1', 'out', 'hex']],
  ['L1 게이트', ['nand', 'not', 'and', 'or', 'nor', 'xor', 'xnor']],
  ['L2 조합 회로', ['mux', 'dmux', 'dec2', 'enc4', 'cmp2', 'ha', 'fa']],
  ['L3 순차 회로', ['sr', 'dlatch', 'dff']],
];

const EMPTY: Circuit = { parts: [], wires: [] };

export default function CircuitLab() {
  const [circuit, setCircuitState] = useState<Circuit>(() => loadCurrent() ?? structuredClone(LAB_EXAMPLES[2].circuit));
  const [exampleId, setExampleId] = useState<string | null>(() => (loadCurrent() ? null : LAB_EXAMPLES[2].id));
  const [sel, setSel] = useState<BoardSel | null>(null);
  const [ver, setVer] = useState(0);
  const [slow, setSlow] = useState(false);
  const [delays, setDelays] = useState(0);
  const [table, setTable] = useState<TruthTable | null>(null);
  const [saveName, setSaveName] = useState('');
  const [saves, setSaves] = useState(() => listSaves());
  const [msg, setMsg] = useState<string | null>(null);
  const [peek, setPeek] = useState<string | null>(null);
  const board = useRef<BoardHandle>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const dirty = useRef(false);

  const bump = useCallback(() => setVer((v) => v + 1), []);
  const setCircuit = (c: Circuit, isEdit = true) => {
    setCircuitState(c);
    if (isEdit) dirty.current = true;
    setTable(null);
  };

  // the simulation is rebuilt only when what is connected to what changes
  const topo = useMemo(
    () => JSON.stringify([circuit.parts.map((p) => [p.id, p.kind]), circuit.wires.map((w) => [w.from, w.to])]),
    [circuit],
  );
  const lab = useMemo(() => new LabSim(circuit), [topo]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => saveCurrent(circuit), [circuit]);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 4000);
    return () => clearTimeout(t);
  }, [msg]);

  const afterInput = useCallback(() => {
    if (slow) setDelays(0);
    else lab.settle();
    bump();
  }, [lab, slow, bump]);

  // slow motion: one gate delay at a time while something is still changing
  useEffect(() => {
    if (!slow) return;
    const id = setInterval(() => {
      const n = lab.step();
      if (n > 0) {
        setDelays((d) => d + 1);
        bump();
      }
    }, 280);
    return () => clearInterval(id);
  }, [slow, lab, bump]);

  // clocks tick on their own
  const clocks = circuit.parts.filter((p) => p.kind === 'clock');
  const clockKey = clocks.map((c) => c.id + ':' + (c.period ?? 1000)).join(',');
  useEffect(() => {
    const timers = clocks.map((c) =>
      setInterval(() => {
        c.value = (c.value ?? 0) ^ 1;
        lab.setInput(c.id, c.value);
        afterInput();
      }, c.period ?? 1000),
    );
    return () => timers.forEach(clearInterval);
  }, [clockKey, lab, afterInput]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── editing ─────────────────────────────────────────────────────
  const removeSel = () => {
    if (!sel) return;
    if (sel.type === 'part')
      setCircuit({ parts: circuit.parts.filter((p) => p.id !== sel.id), wires: circuit.wires.filter((w) => w.from.part !== sel.id && w.to.part !== sel.id) });
    else setCircuit({ ...circuit, wires: circuit.wires.filter((w) => w.id !== sel.id) });
    setSel(null);
  };

  const toggle = (p: Part) => {
    if (p.kind !== 'in') return;
    p.value = (p.value ?? 0) ^ 1;
    lab.setInput(p.id, p.value);
    dirty.current = true;
    saveCurrent(circuit);
    afterInput();
  };

  const onBoardChange = useCallback((update: (c: Circuit) => Circuit, kind: 'edit' | 'move') => {
    dirty.current = true;
    setCircuitState(update);
    if (kind === 'edit') setTable(null);
  }, []);

  const fit = (c?: Circuit) => board.current?.fit(c);

  // ── files ───────────────────────────────────────────────────────
  const load = (c: Circuit, ex: string | null) => {
    if (dirty.current && circuit.parts.length && !confirm('지금 회로를 바꿀까요? 저장하지 않은 변경은 사라집니다.')) return;
    const copy = structuredClone(c);
    setCircuit(copy, false);
    dirty.current = false;
    setExampleId(ex);
    setSel(null);
    setDelays(0);
    setTimeout(() => fit(copy), 30);
  };

  // #/lab?ex=xor4: 다른 화면(Journey 등)에서 예제를 바로 열기
  const route = useRoute();
  const exParam = route.query.ex;
  useEffect(() => {
    const x = exParam ? LAB_EXAMPLES.find((y) => y.id === exParam) : undefined;
    if (x && x.id !== exampleId) load(x.circuit, x.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exParam]);

  const exportFile = () => {
    const blob = new Blob([JSON.stringify({ ...circuit, format: 'from-zero-circuit/1' }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (saveName || circuit.name || 'circuit') + '.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const importFile = async (f: File) => {
    try {
      const c = validateCircuit(JSON.parse(await f.text()));
      load(c, null);
      setMsg(`불러왔습니다: ${f.name}`);
    } catch (e) {
      setMsg('불러오지 못했습니다: ' + String((e as Error).message ?? e));
    }
  };

  // ── drawing ─────────────────────────────────────────────────────
  const selPart = sel?.type === 'part' ? circuit.parts.find((p) => p.id === sel.id) : undefined;
  const example = LAB_EXAMPLES.find((x) => x.id === exampleId);
  const errors = lab.issues;
  void ver;


  const peekPart = peek ? circuit.parts.find((p) => p.id === peek) : undefined;
  const peekRange = peekPart ? lab.gateRange.get(peekPart.id) : undefined;
  const peekInside = peekPart && peekRange && peekRange[1] - peekRange[0] > 0 && peekRange[1] - peekRange[0] <= 40 ? lab.internals(peekPart.id) : null;

  return (
    <div className="lab">
      <h1 className="sr-only">회로 실험실 (Circuit Lab): NAND 게이트로 회로를 만들고 시험합니다</h1>
      <div className="lab-bar">
        <select
          className="field"
          value=""
          onChange={(e) => {
            const x = LAB_EXAMPLES.find((y) => y.id === e.target.value);
            if (x) load(x.circuit, x.id);
          }}
          aria-label="예제"
        >
          <option value="">예제 불러오기…</option>
          {LAB_EXAMPLES.map((x) => (
            <option key={x.id} value={x.id}>
              {x.layer} · {x.title}
            </option>
          ))}
        </select>
        <button className="btn" onClick={() => load(EMPTY, null)}>
          새 회로
        </button>
        <span className="sep" />
        <input className="field" style={{ width: 120 }} placeholder="저장할 이름" value={saveName} onChange={(e) => setSaveName(e.target.value)} />
        <button
          className="btn"
          disabled={!saveName.trim()}
          onClick={() => {
            putSave(saveName.trim(), circuit);
            setSaves(listSaves());
            dirty.current = false;
            setMsg(`저장했습니다: ${saveName.trim()} (이 브라우저)`);
          }}
        >
          저장
        </button>
        <select
          className="field"
          value=""
          onChange={(e) => {
            const s = saves[e.target.value];
            if (s) {
              load(s, null);
              setSaveName(e.target.value);
            }
          }}
          aria-label="저장한 회로"
        >
          <option value="">저장한 회로 ({Object.keys(saves).length})</option>
          {Object.keys(saves).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        {saves[saveName] && (
          <button
            className="btn ghost small"
            onClick={() => {
              putSave(saveName, null);
              setSaves(listSaves());
            }}
          >
            "{saveName}" 지우기
          </button>
        )}
        <button className="btn" onClick={exportFile}>
          파일로 내보내기
        </button>
        <button className="btn" onClick={() => fileIn.current?.click()}>
          파일 가져오기
        </button>
        <input ref={fileIn} type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
        <span className="sep" />
        <div className="seg" role="group" aria-label="시뮬레이션 빠르기">
          <button className={!slow ? 'on' : ''} onClick={() => (setSlow(false), lab.settle(), bump())}>
            즉시
          </button>
          <button className={slow ? 'on' : ''} onClick={() => (setSlow(true), setDelays(0))}>
            한 게이트 지연씩
          </button>
        </div>
        <button className="btn" onClick={() => fit()}>
          맞춤
        </button>
        {msg && <span className="small kr">{msg}</span>}
      </div>

      <aside className="lab-palette">
        {PALETTE.map(([title, kinds]) => (
          <div key={title} className="pal-group">
            <div className="label">{title}</div>
            {kinds.map((k) => (
              <button key={k} className="pal-item" onClick={() => board.current?.addPart(k)} title={PART_DEFS[k].desc}>
                <b>{PART_DEFS[k].short}</b> <span>{PART_DEFS[k].name}</span>
              </button>
            ))}
          </div>
        ))}
        <div className="small muted kr" style={{ marginTop: 10, lineHeight: 1.5 }}>
          부품을 누르면 가운데에 놓입니다. 출력 핀(오른쪽)에서 입력 핀(왼쪽)으로 끌어 선을 잇고, 스위치는 눌러서 켭니다. 빈 곳을 끌면 이동, 휠로 확대, Delete로 지웁니다.
        </div>
      </aside>

      <CircuitBoard ref={board} circuit={circuit} onChange={onBoardChange} lab={lab} sel={sel} onSel={setSel} onToggle={toggle}>
        {!circuit.parts.length && <div className="lab-empty kr">왼쪽에서 부품을 골라 회로를 시작하거나, 위의 "예제 불러오기"에서 하나를 여세요.</div>}
        {peekPart && peekInside && (
          <div className="lab-peek">
            <div className="lab-peek-head">
              <b>{peekPart.label ?? peekPart.id}</b>
              <span className="kr">
                {PART_DEFS[peekPart.kind].name}의 속 · NAND {peekInside.gates.length}개 · 지금 값
              </span>
              <span className="grow" />
              <span className="small muted kr">게이트 사이의 연결은 이 회로의 회로 자료(netlist)에서 그대로 읽었습니다.</span>
              <button className="btn small" onClick={() => setPeek(null)}>
                닫기
              </button>
            </div>
            <GateGraph
              topology={peekInside.topology}
              gates={peekInside.gates}
              pins={peekInside.pins}
              outputs={peekInside.outputs}
              height={Math.max(200, Math.min(340, peekInside.gates.length * 20))}
            />
          </div>
        )}
      </CircuitBoard>

      <aside className="lab-side">
        <div className="panel">
          <h3>회로 상태</h3>
          <div className="kv small">
            <span>NAND 게이트</span>
            <span className="num">{lab.gateCount.toLocaleString()}개</span>
            <span>부품 · 선</span>
            <span className="num">
              {circuit.parts.length} · {circuit.wires.length}
            </span>
            <span>상태</span>
            <span>
              {lab.stable ? (
                <span className="ok">
                  안정
                  {(slow ? delays : lab.lastSteps) > 0 && ` · 마지막 변화가 ${slow ? delays : lab.lastSteps} 게이트 지연 만에 가라앉음`}
                </span>
              ) : (
                <span className="err">{slow ? `바뀌는 중… ${delays} 게이트 지연` : '진동: 안정되지 않는 되먹임 고리'}</span>
              )}
            </span>
          </div>
          {!lab.stable && !slow && (
            <div className="note warn small kr" style={{ marginTop: 8 }}>
              {lab.lastSteps.toLocaleString()} 게이트 지연 동안 값이 계속 바뀌어 계산을 멈췄습니다. 출력을 입력으로 되돌리는 고리가 스스로 뒤집히고 있습니다(진동). "한 게이트
              지연씩"으로 보면 신호가 도는 모습이 보입니다.
            </div>
          )}
          {errors.length > 0 && (
            <ul className="lab-issues small kr">
              {errors.slice(0, 8).map((x, i) => (
                <li key={i} className={x.level === 'error' ? 'err' : ''}>
                  {x.msg}
                </li>
              ))}
              {errors.length > 8 && <li className="muted">… 외 {errors.length - 8}개</li>}
            </ul>
          )}
        </div>

        {example && (
          <div className="panel">
            <h3>
              해 볼 것 <span className="aside">{example.title}</span>
            </h3>
            <p className="small kr" style={{ margin: 0, lineHeight: 1.6 }}>
              {example.goal}
            </p>
          </div>
        )}

        {selPart ? (
          <PartPanel
            p={selPart}
            lab={lab}
            onChange={(np) => setCircuit({ ...circuit, parts: circuit.parts.map((x) => (x.id === np.id ? np : x)) })}
            onRemove={removeSel}
            peek={peek === selPart.id}
            onPeek={() => setPeek(peek === selPart.id ? null : selPart.id)}
          />
        ) : sel?.type === 'wire' ? (
          <div className="panel">
            <h3>선</h3>
            <button className="btn small" onClick={removeSel}>
              이 선 지우기
            </button>
          </div>
        ) : null}

        <div className="panel">
          <h3>
            진리표 <span className="aside">스위치의 모든 조합</span>
          </h3>
          <button className="btn small" onClick={() => setTable(truthTable(circuit))}>
            {table ? '다시 만들기' : '진리표 만들기'}
          </button>
          {table === null ? null : (
            <TruthTableView t={table} loop={lab.hasLoop} />
          )}
          {table === null && <div className="small muted kr" style={{ marginTop: 6 }}>스위치 8개, 램프·표시기 1개 이상일 때 만들 수 있습니다.</div>}
        </div>
      </aside>
    </div>
  );
}

function PartPanel({
  p,
  lab,
  onChange,
  onRemove,
  peek,
  onPeek,
}: {
  p: Part;
  lab: LabSim;
  onChange: (p: Part) => void;
  onRemove: () => void;
  peek: boolean;
  onPeek: () => void;
}) {
  const d = PART_DEFS[p.kind];
  const range = lab.gateRange.get(p.id);
  const gates = range ? range[1] - range[0] : 0;
  const canPeek = gates > 0 && gates <= 40;
  return (
    <div className="panel">
      <h3>
        {d.name} <span className="aside">{d.layer} · NAND {gates}개</span>
      </h3>
      <p className="small kr" style={{ margin: '0 0 8px', lineHeight: 1.6 }}>
        {d.desc}
      </p>
      <div className="kv small">
        <span>이름</span>
        <input className="field" style={{ height: 24 }} value={p.label ?? ''} placeholder={p.id} onChange={(e) => onChange({ ...p, label: e.target.value || undefined })} />
        {d.inputs.map((n, i) => (
          <PinRow key={'i' + i} name={'입력 ' + n} v={lab.inValue(p.id, i)} />
        ))}
        {d.outputs.map((n, i) => (
          <PinRow key={'o' + i} name={'출력 ' + n} v={lab.outValue(p.id, i)} />
        ))}
        {p.kind === 'clock' && (
          <>
            <span>반주기</span>
            <select className="field" style={{ height: 24 }} value={p.period ?? 1000} onChange={(e) => onChange({ ...p, period: +e.target.value })}>
              {[250, 500, 1000, 2000].map((ms) => (
                <option key={ms} value={ms}>
                  {ms} ms
                </option>
              ))}
            </select>
          </>
        )}
      </div>
      {canPeek && (
        <button className={'btn small' + (peek ? ' primary' : '')} style={{ marginTop: 8 }} onClick={onPeek}>
          {peek ? '속 닫기' : `속 보기: NAND ${gates}개`}
        </button>
      )}
      {!canPeek && gates > 40 && <div className="small muted kr" style={{ marginTop: 8 }}>NAND가 {gates}개라 한 화면에 그리지 않습니다.</div>}
      <button className="btn ghost small" style={{ marginTop: 8 }} onClick={onRemove}>
        부품 지우기
      </button>
    </div>
  );
}

function PinRow({ name, v }: { name: string; v: number }) {
  return (
    <>
      <span>{name}</span>
      <span>
        <span className={'bit' + (v ? ' one' : '')}>{v}</span>
      </span>
    </>
  );
}

function TruthTableView({ t, loop }: { t: TruthTable; loop: boolean }) {
  return (
    <div style={{ marginTop: 8, maxHeight: 320, overflow: 'auto' }}>
      {loop && <div className="small muted kr" style={{ marginBottom: 6 }}>되먹임(기억)이 있는 회로입니다. 각 줄은 전원을 새로 켠 상태에서 계산했습니다.</div>}
      <table className="grid small num tt">
        <thead>
          <tr>
            {t.inputs.map((n) => (
              <th key={'i' + n}>{n}</th>
            ))}
            {t.outputs.map((n) => (
              <th key={'o' + n} className="tt-out">
                {n}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {t.rows.map((r, k) => (
            <tr key={k}>
              {r.in.map((v, i) => (
                <td key={'i' + i} className={v ? 'one' : 'zero'}>
                  {v}
                </td>
              ))}
              {r.out.map((v, i) => (
                <td key={'o' + i} className={'tt-out ' + (v === null ? 'err' : v ? 'one' : 'zero')}>
                  {v === null ? '진동' : v > 1 ? v.toString(16).toUpperCase() : v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
