/**
 * Draws a small NAND network from its real wiring: gates are placed in
 * columns by logic depth (longest path from the inputs) and every wire is
 * coloured by the value its source drives. The wiring comes from the
 * netlist (see adderTopology); nothing here decides what connects to what.
 */
import { useMemo } from 'react';

/** 전가산기 안 칩 경로(ha1/xor …)를 화면용 한국어 이름으로. */
export function adderChipKo(c: string): string {
  if (c.startsWith('ha1/xor')) return '반가산기1 XOR';
  if (c.startsWith('ha1/and')) return '반가산기1 AND';
  if (c.startsWith('ha2/xor')) return '반가산기2 XOR';
  if (c.startsWith('ha2/and')) return '반가산기2 AND';
  if (c.startsWith('or')) return 'OR';
  return c;
}

export interface GateValue {
  a: number;
  b: number;
  out: number;
  /** Gate delays until the output last changed (-1 = unchanged). */
  t?: number;
}

export interface GateGraphProps {
  /** For each gate, its two input sources: a pin name or another gate's index. */
  topology: (string | number)[][];
  gates: GateValue[];
  pins: { name: string; label?: string; value: number }[];
  outputs: { name: string; gate: number }[];
  /** Optional per-gate caption (e.g. which sub-chip it belongs to). */
  caption?: (i: number) => string;
  height?: number;
}

const GW = 34; // gate body width
const GH = 26; // gate body height
const COL = 92;
const LEFT = 64;

export function GateGraph({ topology, gates, pins, outputs, caption, height = 320 }: GateGraphProps) {
  const layout = useMemo(() => {
    const n = topology.length;
    const depth = new Array<number>(n).fill(-1);
    const d = (i: number, seen = 0): number => {
      if (depth[i] >= 0) return depth[i];
      if (seen > n) return 1;
      let m = 0;
      for (const s of topology[i]) if (typeof s === 'number') m = Math.max(m, d(s, seen + 1));
      return (depth[i] = m + 1);
    };
    for (let i = 0; i < n; i++) d(i);
    const cols = Math.max(...depth);
    // pins spread down the left edge
    const pinY = new Map<string, number>();
    const top = 34;
    const usable = height - top - 30;
    pins.forEach((p, i) => pinY.set(p.name, top + ((i + 0.5) * usable) / pins.length));
    const y = new Array<number>(n).fill(0);
    for (let c = 1; c <= cols; c++) {
      const ids = [...Array(n).keys()].filter((i) => depth[i] === c);
      // barycentre of the sources keeps wires short
      const bary = (i: number) => {
        const ys = topology[i].map((s) => (typeof s === 'number' ? y[s] : (pinY.get(s) ?? 0)));
        return ys.reduce((a, b) => a + b, 0) / ys.length;
      };
      ids.sort((p, q) => bary(p) - bary(q) || p - q);
      const want = ids.map(bary);
      // place in order, at the barycentre but at least a gate apart
      const minGap = GH + 18;
      for (let k = 0; k < ids.length; k++) {
        let v = want[k];
        if (k > 0) v = Math.max(v, y[ids[k - 1]] + minGap);
        y[ids[k]] = v;
      }
      // shift the column back up if it ran off the bottom
      const last = ids.length ? y[ids[ids.length - 1]] : 0;
      const over = last - (height - 30);
      if (over > 0) for (const i of ids) y[i] -= over;
      for (let k = ids.length - 2; k >= 0; k--) y[ids[k]] = Math.min(y[ids[k]], y[ids[k + 1]] - minGap);
    }
    const x = depth.map((c) => LEFT + (c - 1) * COL + 40);
    const width = LEFT + cols * COL + 90;
    return { x, y, pinY, width };
  }, [topology, pins, height]);

  const { x, y, pinY, width } = layout;
  const srcPoint = (s: string | number): [number, number] => (typeof s === 'number' ? [x[s] + GW + 7, y[s]] : [LEFT - 14, pinY.get(s) ?? 0]);
  const srcVal = (s: string | number) => (typeof s === 'number' ? gates[s]?.out : pins.find((p) => p.name === s)?.value) ?? 0;

  return (
    <svg className="gategraph" viewBox={`0 0 ${width} ${height}`} width="100%" style={{ maxWidth: width }} role="img" aria-label="NAND 게이트 회로">
      {/* wires */}
      {topology.map((ins, i) =>
        ins.map((s, k) => {
          const [sx, sy] = srcPoint(s);
          const tx = x[i];
          const ty = y[i] + (k === 0 ? -GH / 4 : GH / 4);
          const mid = (sx + tx) / 2;
          const on = srcVal(s) === 1;
          return <path key={i + ':' + k} className={'wire' + (on ? ' on' : '')} d={`M${sx},${sy} C${mid},${sy} ${mid},${ty} ${tx},${ty}`} />;
        }),
      )}
      {/* outputs */}
      {outputs.map((o, k) => {
        const [sx, sy] = srcPoint(o.gate);
        const on = gates[o.gate]?.out === 1;
        const ty = 40 + k * 60;
        const tx = width - 46;
        return (
          <g key={o.name}>
            <path className={'wire' + (on ? ' on' : '')} d={`M${sx},${sy} C${(sx + tx) / 2},${sy} ${(sx + tx) / 2},${ty} ${tx},${ty}`} />
            <text x={tx + 4} y={ty + 4} className={'gg-pin' + (on ? ' on' : '')}>
              {o.name}={on ? 1 : 0}
            </text>
          </g>
        );
      })}
      {/* pins */}
      {pins.map((p) => {
        const py = pinY.get(p.name)!;
        return (
          <g key={p.name}>
            <text x={4} y={py + 4} className={'gg-pin' + (p.value ? ' on' : '')}>
              {p.label ?? p.name}={p.value}
            </text>
            <circle cx={LEFT - 14} cy={py} r={3} className={'gg-dot' + (p.value ? ' on' : '')} />
          </g>
        );
      })}
      {/* gates */}
      {gates.map((g, i) => {
        const gx = x[i];
        const gy = y[i] - GH / 2;
        const changed = g.t !== undefined && g.t >= 0;
        return (
          <g key={i} className={'gg-gate' + (g.out ? ' on' : '')}>
            <title>{`NAND #${i}${caption ? ' · ' + caption(i) : ''}: ${g.a}, ${g.b} → ${g.out}${changed ? ` (t=${g.t})` : ' (그대로)'}`}</title>
            <path d={`M${gx},${gy} h${GW / 2} a${GH / 2},${GH / 2} 0 0 1 0,${GH} h${-GW / 2} z`} />
            <circle cx={gx + GW / 2 + GH / 2 + 3} cy={y[i]} r={3} />
            <text x={gx + 5} y={y[i] + 4} className="gg-out">
              {g.out}
            </text>
            <text x={gx} y={gy - 4} className="gg-t">
              {changed ? `t${g.t}` : '·'}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
