/** Small shared pieces: bit boxes, register tables, hex dumps. */
import type { ReactNode } from 'react';
import { F, REG_NAMES } from '../../core/isa/isa';
import type { RegSnapshot } from '../../core/machine/machine';
import { chr, hex4, s16 } from '../lib/format';

export function Bit({ v, onClick, changed, title }: { v: number; onClick?: () => void; changed?: boolean; title?: string }) {
  const cls = 'bit' + (v ? ' one' : '') + (changed ? ' changed' : '');
  if (onClick)
    return (
      <button type="button" className={cls} onClick={onClick} title={title} aria-pressed={!!v}>
        {v ? 1 : 0}
      </button>
    );
  return (
    <span className={cls} title={title}>
      {v ? 1 : 0}
    </span>
  );
}

/** A word as boxes, most significant bit first, grouped by nibbles. */
export function Bits({
  value,
  n = 16,
  prev,
  onToggle,
  group = 4,
}: {
  value: number;
  n?: number;
  prev?: number;
  onToggle?: (bit: number) => void;
  group?: number;
}) {
  const nibs: ReactNode[] = [];
  for (let g = n - 1; g >= 0; g -= group) {
    const bits: ReactNode[] = [];
    for (let i = g; i > g - group && i >= 0; i--) {
      const v = (value >>> i) & 1;
      const ch = prev !== undefined && ((prev >>> i) & 1) !== v;
      bits.push(<Bit key={i} v={v} changed={ch} onClick={onToggle ? () => onToggle(i) : undefined} title={`bit ${i}`} />);
    }
    nibs.push(
      <span className="nib" key={g}>
        {bits}
      </span>,
    );
  }
  return <span className="bits">{nibs}</span>;
}

export const FLAG_LIST: [string, number, string][] = [
  ['Z', F.Z, '결과가 0 (zero)'],
  ['C', F.C, '자리올림 (carry)'],
  ['N', F.N, '음수 (negative)'],
  ['V', F.V, '부호 넘침 (overflow)'],
  ['IE', F.IE, '인터럽트 허용 (interrupt enable)'],
  ['U', F.U, '사용자 모드 (user mode)'],
];

export function Flags({ flags, prev }: { flags: number; prev?: number }) {
  return (
    <span className="bits" style={{ gap: 3 }}>
      {FLAG_LIST.map(([n, b, t]) => (
        <span
          key={n}
          className={'bit' + (flags & b ? ' one' : '') + (prev !== undefined && (prev ^ flags) & b ? ' changed' : '')}
          style={{ width: n.length > 1 ? 24 : 18 }}
          title={`${n}: ${t}`}
        >
          {n}
        </span>
      ))}
    </span>
  );
}

export function RegTable({ regs, prev, compact }: { regs: RegSnapshot; prev?: RegSnapshot | null; compact?: boolean }) {
  return (
    <table className="grid num" style={{ fontSize: 12 }}>
      <tbody>
        {regs.r.map((v, i) => (
          <tr key={i} className={prev && prev.r[i] !== v ? 'hl' : ''}>
            <td style={{ width: 34, color: 'var(--ink-3)' }}>{REG_NAMES[i]}</td>
            <td className="addr">{hex4(v)}</td>
            <td className="r">{s16(v)}</td>
            {!compact && <td className="muted">{chr(v)}</td>}
          </tr>
        ))}
        <tr className={prev && prev.pc !== regs.pc ? 'hl' : ''}>
          <td style={{ color: 'var(--ink-3)' }}>PC</td>
          <td className="addr">{hex4(regs.pc)}</td>
          <td className="r" colSpan={compact ? 1 : 2}>
            {regs.flags & F.U ? 'user' : 'kernel'}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

export interface HexDumpProps {
  addr: number;
  words: ArrayLike<number>;
  stamps?: ArrayLike<number>;
  /** Words written after this instruction count are marked as new. */
  since?: number;
  perRow?: number;
  current?: number;
  onPick?: (addr: number) => void;
  label?: (addr: number) => string | undefined;
}

export function HexDump({ addr, words, stamps, since, perRow = 8, current, onPick, label }: HexDumpProps) {
  const rows: ReactNode[] = [];
  for (let i = 0; i < words.length; i += perRow) {
    const cells: ReactNode[] = [];
    let asc = '';
    for (let j = 0; j < perRow && i + j < words.length; j++) {
      const a = addr + i + j;
      const w = words[i + j];
      const isNew = stamps && since !== undefined && stamps[i + j] > since;
      cells.push(
        <span
          key={j}
          className={'w' + (w === 0 ? ' z' : '') + (isNew ? ' new' : '') + (a === current ? ' cur' : '')}
          onClick={onPick ? () => onPick(a) : undefined}
          title={`${hex4(a)}: ${w} (${s16(w)})${label?.(a) ? ' · ' + label(a) : ''}`}
          style={onPick ? { cursor: 'pointer' } : undefined}
        >
          {hex4(w)}
        </span>,
      );
      asc += chr(w);
    }
    rows.push(
      <div className="row" key={i}>
        <span className="addr">{hex4(addr + i)}</span>
        <span>{cells}</span>
        <span className="asc">{asc}</span>
      </div>,
    );
  }
  return <div className="hexdump">{rows}</div>;
}

export function Section({ no, title, aside, children }: { no?: string; title: ReactNode; aside?: ReactNode; children?: ReactNode }) {
  return (
    <>
      <div className="sec">
        {no && <span className="sec-no">{no}</span>}
        <h2>{title}</h2>
        {aside && <span className="sec-aside">{aside}</span>}
      </div>
      {children}
    </>
  );
}
