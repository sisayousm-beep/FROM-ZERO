/**
 * 회로 판 (circuit board): 부품을 놓고, 끌어 옮기고, 핀을 끌어 선을 잇고,
 * 스위치를 누르는 편집 화면. 회로 실험실과 Journey의 실습이 함께 씁니다.
 * 시뮬레이션(LabSim)은 부모가 갖고, 판은 그 값을 그리기만 합니다.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { PART_DEFS, readOut, nextId, type Circuit, type LabSim, type Part, type PartKind, type PinRef } from '../lib/lab';

// ── geometry ────────────────────────────────────────────────────────
export const PITCH = 24;
export const GATES = new Set<PartKind>(['nand', 'and', 'or', 'nor', 'xor', 'xnor', 'not']);

export function size(kind: PartKind): { w: number; h: number } {
  const d = PART_DEFS[kind];
  if (kind === 'in' || kind === 'clock' || kind === 'const0' || kind === 'const1') return { w: 56, h: 36 };
  if (kind === 'out') return { w: 40, h: 40 };
  if (kind === 'hex') return { w: 64, h: 4 * PITCH + 16 };
  if (GATES.has(kind)) return { w: kind === 'not' ? 56 : 64, h: 48 };
  const n = Math.max(d.inputs.length, d.outputs.length, 2);
  return { w: 92, h: n * PITCH + 16 };
}

export function pinPos(p: Part, side: 'in' | 'out', i: number): { x: number; y: number } {
  const d = PART_DEFS[p.kind];
  const { w, h } = size(p.kind);
  const n = side === 'in' ? d.inputs.length : d.outputs.length;
  const span = (n - 1) * PITCH;
  const y = GATES.has(p.kind) && n === 2 ? h / 2 + (i === 0 ? -12 : 12) : n === 1 ? h / 2 : (h - span) / 2 + i * PITCH;
  return side === 'in' ? { x: p.x - 10, y: p.y + y } : { x: p.x + w + 10, y: p.y + y };
}

/** 출력 핀 a에서 입력 핀 b로 가는 선. 뒤로 가는 선(되먹임, 자리올림)은 높이 y를 지나 돌아간다. */
export function wirePath(a: { x: number; y: number }, b: { x: number; y: number }, via?: number): string {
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

// ── the board ───────────────────────────────────────────────────────
export type BoardSel = { type: 'part' | 'wire'; id: string };

type Drag =
  | { kind: 'part'; id: string; ox: number; oy: number; moved: boolean; sx: number; sy: number }
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | { kind: 'wire'; from?: PinRef; to?: PinRef; x: number; y: number };

export interface BoardHandle {
  /** 보이는 영역의 가운데쯤에 부품을 놓는다. 새 부품의 id를 돌려준다. */
  addPart(kind: PartKind): string;
  fit(c?: Circuit): void;
}

export interface CircuitBoardProps {
  circuit: Circuit;
  /** 회로가 바뀔 때. kind = 'move'는 부품을 끌어 옮긴 것(구조는 그대로). */
  onChange: (update: (c: Circuit) => Circuit, kind: 'edit' | 'move') => void;
  lab: LabSim;
  sel: BoardSel | null;
  onSel: (s: BoardSel | null) => void;
  /** 스위치를 눌렀을 때 (부모가 시뮬레이션에 알리고 다시 그린다). */
  onToggle: (p: Part) => void;
  /** 지우거나 옮길 수 없는 부품 (실습의 입력·출력 단자). */
  fixed?: (p: Part) => boolean;
  /** 부품 위에 붙일 작은 표 (예: '내 것', '기준'). */
  badge?: (p: Part) => string | undefined;
  className?: string;
  ariaLabel?: string;
  children?: ReactNode;
}

export const CircuitBoard = forwardRef<BoardHandle, CircuitBoardProps>(function CircuitBoard(props, ref) {
  const { circuit, onChange, lab, sel, onSel, onToggle, fixed, badge } = props;
  const [view, setView] = useState({ x: 40, y: 40, z: 1 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const host = useRef<HTMLDivElement>(null);

  const toCircuit = (clientX: number, clientY: number) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: (clientX - r.left - view.x) / view.z, y: (clientY - r.top - view.y) / view.z };
  };

  const fit = useCallback((c: Circuit = circuit) => {
    const el = svg.current;
    if (!el || !c.parts.length) return;
    const xs = c.parts.flatMap((p) => [p.x - 20, p.x + size(p.kind).w + 40]);
    const ys = c.parts.flatMap((p) => [p.y - 30, p.y + size(p.kind).h + 30]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const z = Math.min(1.4, Math.max(0.3, Math.min(r.width / (x1 - x0), r.height / (y1 - y0))));
    setView({ z, x: (r.width - (x1 - x0) * z) / 2 - x0 * z, y: (r.height - (y1 - y0) * z) / 2 - y0 * z });
  }, [circuit]);

  useImperativeHandle(ref, () => ({
    addPart(kind: PartKind) {
      const r = svg.current!.getBoundingClientRect();
      const c = toCircuit(r.left + r.width / 2, r.top + r.height / 2);
      const id = nextId(circuit, kind === 'in' ? 's' : kind === 'out' ? 'l' : 'p');
      const n = circuit.parts.length % 5;
      const part: Part = { id, kind, x: Math.round(c.x - 30 + n * 14), y: Math.round(c.y - 20 + n * 14), value: 0 };
      if (kind === 'clock') part.period = 1000;
      onChange((cc) => ({ ...cc, parts: [...cc.parts, part] }), 'edit');
      onSel({ type: 'part', id });
      return id;
    },
    fit,
  }));

  // 처음 그릴 때 회로가 보이게
  useEffect(() => {
    const t = setTimeout(() => fit(), 40);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 휠: 포인터를 중심으로 확대·축소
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

  const removeSel = () => {
    if (!sel) return;
    if (sel.type === 'part') {
      const p = circuit.parts.find((x) => x.id === sel.id);
      if (!p || fixed?.(p)) return;
      onChange((c) => ({ parts: c.parts.filter((x) => x.id !== sel.id), wires: c.wires.filter((w) => w.from.part !== sel.id && w.to.part !== sel.id), name: c.name }), 'edit');
    } else onChange((c) => ({ ...c, wires: c.wires.filter((w) => w.id !== sel.id) }), 'edit');
    onSel(null);
  };

  // 지우기는 이 판에 포커스가 있을 때만 (한 쪽에 판이 여럿 있어도 엉뚱한 판을 지우지 않도록)
  const onKey = (e: KeyboardEvent) => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
      e.preventDefault();
      removeSel();
    }
    if (e.key === 'Escape') {
      setDrag(null);
      onSel(null);
    }
  };

  const connect = (from: PinRef, to: PinRef) => {
    // 입력 하나에는 선 하나: 새 선이 옛 선을 대신한다
    onChange((c) => {
      const wires = c.wires.filter((w) => !(w.to.part === to.part && w.to.pin === to.pin));
      return { ...c, wires: [...wires, { id: nextId(c, 'w'), from, to }] };
    }, 'edit');
  };

  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    host.current?.focus({ preventScroll: true });
    const target = e.target as Element;
    const pin = target.closest('[data-pin]') as SVGElement | null;
    const partEl = target.closest('[data-part]') as SVGElement | null;
    const wireEl = target.closest('[data-wire]') as SVGElement | null;
    const pt = toCircuit(e.clientX, e.clientY);
    svg.current!.setPointerCapture(e.pointerId);
    if (pin) {
      const [part, side, i] = pin.dataset.pin!.split(':');
      const r = { part, pin: +i };
      setDrag(side === 'out' ? { kind: 'wire', from: r, ...pt } : { kind: 'wire', to: r, ...pt });
      return;
    }
    if (partEl) {
      const p = circuit.parts.find((x) => x.id === partEl.dataset.part)!;
      onSel({ type: 'part', id: p.id });
      setDrag({ kind: 'part', id: p.id, ox: pt.x - p.x, oy: pt.y - p.y, moved: false, sx: e.clientX, sy: e.clientY });
      return;
    }
    if (wireEl) {
      onSel({ type: 'wire', id: wireEl.dataset.wire! });
      return;
    }
    onSel(null);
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
        onChange((c) => ({ ...c, parts: c.parts.map((p) => (p.id === drag.id ? { ...p, x, y } : p)) }), 'move');
        if (!drag.moved) setDrag({ ...drag, moved: true });
      }
    } else setDrag({ ...drag, ...toCircuit(e.clientX, e.clientY) });
  };

  const onUp = (e: RPointerEvent<SVGSVGElement>) => {
    if (drag?.kind === 'part' && !drag.moved) {
      const p = circuit.parts.find((x) => x.id === drag.id);
      if (p && p.kind === 'in') onToggle(p);
    }
    if (drag?.kind === 'wire') {
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-pin]') as SVGElement | null;
      if (el && svg.current?.contains(el)) {
        const [part, side, i] = el.dataset.pin!.split(':');
        const r = { part, pin: +i };
        if (drag.from && side === 'in') connect(drag.from, r);
        else if (drag.to && side === 'out') connect(r, drag.to);
      }
    }
    setDrag(null);
  };

  const issues = lab.issues;
  const gridId = useRef('g' + Math.random().toString(36).slice(2, 8)).current;
  return (
    <div ref={host} className={'lab-canvas' + (lab.stable ? '' : ' unstable') + (props.className ? ' ' + props.className : '')} tabIndex={0} onKeyDown={onKey}>
      <svg ref={svg} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} role="application" aria-label={props.ariaLabel ?? '회로 판'}>
        <defs>
          <pattern id={gridId} width={24 * view.z} height={24 * view.z} patternUnits="userSpaceOnUse" x={view.x} y={view.y}>
            <circle cx={1} cy={1} r={0.9} fill="#c9c5bb" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${gridId})`} />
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
            <PartView key={p.id} p={p} lab={lab} selected={sel?.id === p.id} warn={issues.some((x) => x.part === p.id)} circuit={circuit} badge={badge?.(p)} />
          ))}
        </g>
      </svg>
      {props.children}
    </div>
  );
});

export function PartView({ p, lab, selected, warn, circuit, badge }: { p: Part; lab: LabSim; selected: boolean; warn: boolean; circuit: Circuit; badge?: string }) {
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
          <text x={w / 2} y={p.kind === 'out' ? h + 15 : -6} className="lp-label">
            {p.label || p.id}
          </text>
        )}
        {badge && (
          <text x={w / 2} y={p.kind === 'out' ? -6 : h + 13} className={'lp-badge' + (badge === '기준' ? ' ref' : '')}>
            {badge}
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

export function GateShape({ kind, w, h, on }: { kind: PartKind; w: number; h: number; on: boolean }) {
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
