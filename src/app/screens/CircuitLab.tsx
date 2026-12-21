/**
 * Circuit Lab (§3): place parts, wire them, flip switches and watch the
 * NAND network answer. Every part is built from NAND gates by the same chip
 * functions the CPU is made of; the lab turns the drawing into a netlist
 * (lib/lab.ts) and runs it on the event-driven gate simulator.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import {
  LabSim,
  PART_DEFS,
  listSaves,
  loadCurrent,
  nextId,
  putSave,
  readOut,
  saveCurrent,
  truthTable,
  validateCircuit,
  type Circuit,
  type Part,
  type PartKind,
  type PinRef,
  type TruthTable,
} from '../lib/lab';
import { LAB_EXAMPLES } from '../lib/labExamples';
import { GateGraph } from '../components/GateGraph';

// ── geometry ────────────────────────────────────────────────────────
const PITCH = 24;
const GATES = new Set<PartKind>(['nand', 'and', 'or', 'nor', 'xor', 'xnor', 'not']);

function size(kind: PartKind): { w: number; h: number } {
  const d = PART_DEFS[kind];
  if (kind === 'in' || kind === 'clock' || kind === 'const0' || kind === 'const1') return { w: 56, h: 36 };
  if (kind === 'out') return { w: 40, h: 40 };
  if (kind === 'hex') return { w: 64, h: 4 * PITCH + 16 };
  if (GATES.has(kind)) return { w: kind === 'not' ? 56 : 64, h: 48 };
  const n = Math.max(d.inputs.length, d.outputs.length, 2);
  return { w: 92, h: n * PITCH + 16 };
}

function pinPos(p: Part, side: 'in' | 'out', i: number): { x: number; y: number } {
  const d = PART_DEFS[p.kind];
  const { w, h } = size(p.kind);
  const n = side === 'in' ? d.inputs.length : d.outputs.length;
  const span = (n - 1) * PITCH;
  const y = GATES.has(p.kind) && n === 2 ? h / 2 + (i === 0 ? -12 : 12) : n === 1 ? h / 2 : (h - span) / 2 + i * PITCH;
  return side === 'in' ? { x: p.x - 10, y: p.y + y } : { x: p.x + w + 10, y: p.y + y };
}

/** 출력 핀 a에서 입력 핀 b로 가는 선. 뒤로 가는 선(되먹임, 자리올림)은 높이 y를 지나 돌아간다. */
function wirePath(a: { x: number; y: number }, b: { x: number; y: number }, via?: number): string {
  if (via === undefined || b.x >= a.x + 24) {
    const dx = Math.max(30, Math.abs(b.x - a.x) / 2);
    return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
  }
  const x1 = a.x + 16;
  const x2 = b.x - 16;
  return rounded([a, { x: x1, y: a.y }, { x: x1, y: via }, { x: x2, y: via }, { x: x2, y: b.y }, b], 10);
}

/** 꺾인 선의 모서리를 둥글게 깎는다. */
function rounded(pts: { x: number; y: number }[], r: number): string {
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1], c = pts[i], n = pts[i + 1];
    const l1 = Math.hypot(c.x - p.x, c.y - p.y), l2 = Math.hypot(n.x - c.x, n.y - c.y);
    const k = Math.min(r, l1 / 2, l2 / 2);
    if (k < 0.5) { d += ` L${c.x},${c.y}`; continue; }
    const ax = c.x + ((p.x - c.x) / l1) * k, ay = c.y + ((p.y - c.y) / l1) * k;
    const bx = c.x + ((n.x - c.x) / l2) * k, by = c.y + ((n.y - c.y) / l2) * k;
    d += ` L${ax},${ay} Q${c.x},${c.y} ${bx},${by}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L${last.x},${last.y}`;
}

/** 뒤로 가는 선이 지나갈 높이: 두 부품 사이에 틈이 있으면 그 가운데, 없으면 둘 다의 아래. */
function viaY(a: Part, b: Part): number {
  const aBot = a.y + size(a.kind).h, bBot = b.y + size(b.kind).h;
  if (b.y - aBot >= 16) return (aBot + b.y) / 2;
  if (a.y - bBot >= 16) return (bBot + a.y) / 2;
  return Math.max(aBot, bBot) + 26;
}

const PALETTE: [string, PartKind[]][] = [
  ['L0 입력과 출력', ['in', 'clock', 'const0', 'const1', 'out', 'hex']],
  ['L1 게이트', ['nand', 'not', 'and', 'or', 'nor', 'xor', 'xnor']],
  ['L2 조합 회로', ['mux', 'dmux', 'dec2', 'enc4', 'cmp2', 'ha', 'fa']],
  ['L3 순차 회로', ['sr', 'dlatch', 'dff']],
];

type Drag =
  | { kind: 'part'; id: string; ox: number; oy: number; moved: boolean; sx: number; sy: number }
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | { kind: 'wire'; from?: PinRef; to?: PinRef; x: number; y: number };

const EMPTY: Circuit = { parts: [], wires: [] };

export default function CircuitLab() {
  const [circuit, setCircuitState] = useState<Circuit>(() => loadCurrent() ?? structuredClone(LAB_EXAMPLES[2].circuit));
  const [exampleId, setExampleId] = useState<string | null>(() => (loadCurrent() ? null : LAB_EXAMPLES[2].id));
  const [view, setView] = useState({ x: 40, y: 40, z: 1 });
  const [sel, setSel] = useState<{ type: 'part' | 'wire'; id: string } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [ver, setVer] = useState(0);
  const [slow, setSlow] = useState(false);
  const [delays, setDelays] = useState(0);
  const [table, setTable] = useState<TruthTable | null>(null);
  const [saveName, setSaveName] = useState('');
  const [saves, setSaves] = useState(() => listSaves());
  const [msg, setMsg] = useState<string | null>(null);
  const [peek, setPeek] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);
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
  const toCircuit = (clientX: number, clientY: number) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: (clientX - r.left - view.x) / view.z, y: (clientY - r.top - view.y) / view.z };
  };

  const addPart = (kind: PartKind) => {
    const r = svg.current!.getBoundingClientRect();
    const c = toCircuit(r.left + r.width / 2, r.top + r.height / 2);
    const id = nextId(circuit, kind === 'in' ? 's' : kind === 'out' ? 'l' : 'p');
    const n = circuit.parts.length % 5;
    const part: Part = { id, kind, x: Math.round(c.x - 30 + n * 14), y: Math.round(c.y - 20 + n * 14), value: 0 };
    if (kind === 'clock') part.period = 1000;
    setCircuit({ ...circuit, parts: [...circuit.parts, part] });
    setSel({ type: 'part', id });
  };

  const removeSel = () => {
    if (!sel) return;
    if (sel.type === 'part')
      setCircuit({ parts: circuit.parts.filter((p) => p.id !== sel.id), wires: circuit.wires.filter((w) => w.from.part !== sel.id && w.to.part !== sel.id) });
    else setCircuit({ ...circuit, wires: circuit.wires.filter((w) => w.id !== sel.id) });
    setSel(null);
  };

  const connect = (from: PinRef, to: PinRef) => {
    // one driver per input: a new wire replaces the old one
    const wires = circuit.wires.filter((w) => !(w.to.part === to.part && w.to.pin === to.pin));
    setCircuit({ ...circuit, wires: [...wires, { id: nextId(circuit, 'w'), from, to }] });
  };

  const toggle = (p: Part) => {
    if (p.kind !== 'in') return;
    p.value = (p.value ?? 0) ^ 1;
    lab.setInput(p.id, p.value);
    dirty.current = true;
    saveCurrent(circuit);
    afterInput();
  };

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA') return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
        e.preventDefault();
        removeSel();
      }
      if (e.key === 'Escape') {
        setDrag(null);
        setSel(null);
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  });

  // wheel zoom around the pointer
  useEffect(() => {
    const el = svg.current!;
    const on = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      setView((v) => {
        const z = Math.min(3, Math.max(0.3, v.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
        return { z, x: mx - ((mx - v.x) * z) / v.z, y: my - ((my - v.y) * z) / v.z };
      });
    };
    el.addEventListener('wheel', on, { passive: false });
    return () => el.removeEventListener('wheel', on);
  }, []);

  const fit = useCallback(
    (c: Circuit = circuit) => {
      const el = svg.current;
      if (!el || !c.parts.length) return;
      const xs = c.parts.flatMap((p) => [p.x - 20, p.x + size(p.kind).w + 40]);
      const ys = c.parts.flatMap((p) => [p.y - 30, p.y + size(p.kind).h + 30]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const r = el.getBoundingClientRect();
      const z = Math.min(1.6, Math.max(0.3, Math.min(r.width / (x1 - x0), r.height / (y1 - y0))));
      setView({ z, x: (r.width - (x1 - x0) * z) / 2 - x0 * z, y: (r.height - (y1 - y0) * z) / 2 - y0 * z });
    },
    [circuit],
  );
  useEffect(() => {
    const t = setTimeout(() => fit(), 50);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── pointer handling ────────────────────────────────────────────
  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    const target = e.target as Element;
    const pin = target.closest('[data-pin]') as SVGElement | null;
    const partEl = target.closest('[data-part]') as SVGElement | null;
    const wireEl = target.closest('[data-wire]') as SVGElement | null;
    const pt = toCircuit(e.clientX, e.clientY);
    svg.current!.setPointerCapture(e.pointerId);
    if (pin) {
      const [part, side, i] = pin.dataset.pin!.split(':');
      const ref = { part, pin: +i };
      setDrag(side === 'out' ? { kind: 'wire', from: ref, ...pt } : { kind: 'wire', to: ref, ...pt });
      return;
    }
    if (partEl) {
      const p = circuit.parts.find((x) => x.id === partEl.dataset.part)!;
      setSel({ type: 'part', id: p.id });
      setDrag({ kind: 'part', id: p.id, ox: pt.x - p.x, oy: pt.y - p.y, moved: false, sx: e.clientX, sy: e.clientY });
      return;
    }
    if (wireEl) {
      setSel({ type: 'wire', id: wireEl.dataset.wire! });
      return;
    }
    setSel(null);
    setDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y });
  };

  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    if (!drag) return;
    if (drag.kind === 'pan') setView((v) => ({ ...v, x: drag.vx + e.clientX - drag.sx, y: drag.vy + e.clientY - drag.sy }));
    else if (drag.kind === 'part') {
      const pt = toCircuit(e.clientX, e.clientY);
      const moved = drag.moved || Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 4;
      if (moved) {
        const x = Math.round((pt.x - drag.ox) / 4) * 4;
        const y = Math.round((pt.y - drag.oy) / 4) * 4;
        setCircuitState((c) => ({ ...c, parts: c.parts.map((p) => (p.id === drag.id ? { ...p, x, y } : p)) }));
        if (!drag.moved) setDrag({ ...drag, moved: true });
      }
    } else setDrag({ ...drag, ...toCircuit(e.clientX, e.clientY) });
  };

  const onUp = (e: RPointerEvent<SVGSVGElement>) => {
    if (drag?.kind === 'part' && !drag.moved) {
      const p = circuit.parts.find((x) => x.id === drag.id);
      if (p) toggle(p);
    }
    if (drag?.kind === 'part' && drag.moved) dirty.current = true;
    if (drag?.kind === 'wire') {
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-pin]') as SVGElement | null;
      if (el) {
        const [part, side, i] = el.dataset.pin!.split(':');
        const ref = { part, pin: +i };
        if (drag.from && side === 'in') connect(drag.from, ref);
        else if (drag.to && side === 'out') connect(ref, drag.to);
      }
    }
    setDrag(null);
  };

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
              <button key={k} className="pal-item" onClick={() => addPart(k)} title={PART_DEFS[k].desc}>
                <b>{PART_DEFS[k].short}</b> <span>{PART_DEFS[k].name}</span>
              </button>
            ))}
          </div>
        ))}
        <div className="small muted kr" style={{ marginTop: 10, lineHeight: 1.5 }}>
          부품을 누르면 가운데에 놓입니다. 출력 핀(오른쪽)에서 입력 핀(왼쪽)으로 끌어 선을 잇고, 스위치는 눌러서 켭니다. 빈 곳을 끌면 이동, 휠로 확대, Delete로 지웁니다.
        </div>
      </aside>

      <div className={'lab-canvas' + (lab.stable ? '' : ' unstable')}>
        <svg ref={svg} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} role="application" aria-label="회로 판">
          <defs>
            <pattern id="labgrid" width={24 * view.z} height={24 * view.z} patternUnits="userSpaceOnUse" x={view.x} y={view.y}>
              <circle cx={1} cy={1} r={0.9} fill="#c9c5bb" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#labgrid)" />
          <g transform={`translate(${view.x},${view.y}) scale(${view.z})`}>
            {circuit.wires.map((w) => {
              const a = circuit.parts.find((p) => p.id === w.from.part);
              const b = circuit.parts.find((p) => p.id === w.to.part);
              if (!a || !b) return null;
              const on = lab.outValue(w.from.part, w.from.pin) === 1;
              const d = wirePath(pinPos(a, 'out', w.from.pin), pinPos(b, 'in', w.to.pin), viaY(a, b));
              return (
                <g key={w.id} data-wire={w.id} className={'lw' + (on ? ' on' : '') + (sel?.id === w.id ? ' sel' : '')}>
                  <path d={d} className="lw-hit" />
                  <path d={d} className="lw-line" />
                </g>
              );
            })}
            {drag?.kind === 'wire' && (() => {
              const anchor = drag.from
                ? pinPos(circuit.parts.find((p) => p.id === drag.from!.part)!, 'out', drag.from.pin)
                : pinPos(circuit.parts.find((p) => p.id === drag.to!.part)!, 'in', drag.to!.pin);
              return <path className="lw-ghost" d={drag.from ? wirePath(anchor, drag) : wirePath(drag, anchor)} />;
            })()}
            {circuit.parts.map((p) => (
              <PartView key={p.id} p={p} lab={lab} selected={sel?.id === p.id} warn={errors.some((x) => x.part === p.id)} circuit={circuit} />
            ))}
          </g>
        </svg>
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
      </div>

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

function PartView({ p, lab, selected, warn, circuit }: { p: Part; lab: LabSim; selected: boolean; warn: boolean; circuit: Circuit }) {
  const d = PART_DEFS[p.kind];
  const { w, h } = size(p.kind);
  const outOn = (i: number) => lab.outValue(p.id, i) === 1;
  const connected = (i: number) => circuit.wires.some((x) => x.to.part === p.id && x.to.pin === i);
  const cls = 'lp' + (selected ? ' sel' : '') + (warn ? ' warn' : '');
  let body;
  if (p.kind === 'in' || p.kind === 'clock' || p.kind === 'const0' || p.kind === 'const1') {
    const v = lab.outValue(p.id, 0);
    body = (
      <>
        <rect className={'lp-src' + (v ? ' on' : '')} width={w} height={h} rx={p.kind === 'in' ? 18 : 3} />
        <text x={w / 2} y={h / 2 + 5} className="lp-val">
          {p.kind === 'clock' ? (v ? '⎍1' : '⎍0') : v}
        </text>
      </>
    );
  } else if (p.kind === 'out') {
    const v = lab.inValue(p.id, 0);
    body = <circle className={'lp-lamp' + (v ? ' on' : '')} cx={w / 2} cy={h / 2} r={h / 2} />;
  } else if (p.kind === 'hex') {
    const v = readOut(lab, p);
    body = (
      <>
        <rect className="lp-hex" width={w} height={h} />
        <text x={w / 2} y={h / 2 + 16} className="lp-hexd">
          {v.toString(16).toUpperCase()}
        </text>
      </>
    );
  } else if (GATES.has(p.kind)) {
    body = <GateShape kind={p.kind} w={w} h={h} on={outOn(0)} />;
  } else {
    body = (
      <>
        <rect className="lp-chip" width={w} height={h} />
        <text x={w / 2} y={14} className="lp-name">
          {d.short}
        </text>
        {d.inputs.map((n, i) => (
          <text key={'i' + i} x={6} y={pinPos(p, 'in', i).y - p.y + 4} className="lp-pin">
            {n}
          </text>
        ))}
        {d.outputs.map((n, i) => (
          <text key={'o' + i} x={w - 6} y={pinPos(p, 'out', i).y - p.y + 4} className="lp-pin r">
            {n}
          </text>
        ))}
      </>
    );
  }
  return (
    <g className={cls}>
      <g data-part={p.id} transform={`translate(${p.x},${p.y})`}>
        {body}
        {(p.label || p.kind === 'in' || p.kind === 'out') && (
          <text x={p.kind === 'out' ? w / 2 : w / 2} y={p.kind === 'out' ? h + 15 : -6} className="lp-label">
            {p.label || p.id}
          </text>
        )}
      </g>
      {d.inputs.map((_, i) => {
        const q = pinPos(p, 'in', i);
        const on = lab.inValue(p.id, i) === 1;
        return (
          <g key={'in' + i} data-pin={`${p.id}:in:${i}`} className={'lpin' + (on ? ' on' : '') + (connected(i) ? '' : ' open')}>
            <line x1={q.x} y1={q.y} x2={q.x + 10} y2={q.y} />
            <circle cx={q.x} cy={q.y} r={4.5} />
            <circle cx={q.x} cy={q.y} r={10} className="lpin-hit" />
          </g>
        );
      })}
      {d.outputs.map((_, i) => {
        const q = pinPos(p, 'out', i);
        return (
          <g key={'out' + i} data-pin={`${p.id}:out:${i}`} className={'lpin' + (outOn(i) ? ' on' : '')}>
            <line x1={q.x - 10} y1={q.y} x2={q.x} y2={q.y} />
            <circle cx={q.x} cy={q.y} r={4.5} />
            <circle cx={q.x} cy={q.y} r={10} className="lpin-hit" />
          </g>
        );
      })}
    </g>
  );
}

function GateShape({ kind, w, h, on }: { kind: PartKind; w: number; h: number; on: boolean }) {
  const bubble = kind === 'nand' || kind === 'nor' || kind === 'xnor' || kind === 'not';
  const bw = bubble ? w - 8 : w;
  let d: string;
  if (kind === 'not') d = `M0,4 L${bw},${h / 2} L0,${h - 4} Z`;
  else if (kind === 'and' || kind === 'nand') d = `M0,0 H${bw - h / 2} A${h / 2},${h / 2} 0 0 1 ${bw - h / 2},${h} H0 Z`;
  else d = `M0,0 Q${bw * 0.62},0 ${bw},${h / 2} Q${bw * 0.62},${h} 0,${h} Q${bw * 0.22},${h / 2} 0,0 Z`;
  return (
    <>
      <path className={'lp-gate' + (on ? ' on' : '')} d={d} />
      {(kind === 'xor' || kind === 'xnor') && <path className="lp-gate-x" d={`M-6,0 Q${bw * 0.22 - 6},${h / 2} -6,${h}`} />}
      {bubble && <circle className="lp-gate" cx={bw + 4} cy={h / 2} r={4} />}
      <text x={kind === 'not' ? bw * 0.36 : bw * 0.44} y={h / 2 + 4} className="lp-name">
        {PART_DEFS[kind].short}
      </text>
    </>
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
