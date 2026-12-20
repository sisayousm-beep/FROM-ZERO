/**
 * SEED types and symbols. Every value is built from 16-bit words: `int`
 * (signed), `uint` and `char` (unsigned), `bool` (0 or 1), pointers (word
 * addresses), arrays and structs (consecutive words).
 */
import type { Decl } from './ast';

export interface StructInfo {
  name: string;
  fields: { name: string; type: Type; offset: number }[];
  size: number;
  complete: boolean;
}

export type Type =
  | { k: 'int' }
  | { k: 'uint' }
  | { k: 'char' }
  | { k: 'bool' }
  | { k: 'void' }
  | { k: 'null' }
  | { k: 'ptr'; to: Type }
  | { k: 'array'; of: Type; n: number }
  | { k: 'struct'; info: StructInfo }
  | { k: 'fn'; params: Type[]; ret: Type };

export const T_INT: Type = { k: 'int' };
export const T_UINT: Type = { k: 'uint' };
export const T_CHAR: Type = { k: 'char' };
export const T_BOOL: Type = { k: 'bool' };
export const T_VOID: Type = { k: 'void' };
export const T_NULL: Type = { k: 'null' };

export const ptr = (to: Type): Type => ({ k: 'ptr', to });

export function sizeOf(t: Type): number {
  switch (t.k) {
    case 'array':
      return t.n * sizeOf(t.of);
    case 'struct':
      return t.info.size;
    case 'void':
      return 1;
    default:
      return 1;
  }
}

export function typeStr(t: Type): string {
  switch (t.k) {
    case 'ptr':
      return `*${typeStr(t.to)}`;
    case 'array':
      return `[${typeStr(t.of)}; ${t.n}]`;
    case 'struct':
      return t.info.name;
    case 'fn':
      return `fn(${t.params.map(typeStr).join(', ')})${t.ret.k === 'void' ? '' : ` -> ${typeStr(t.ret)}`}`;
    default:
      return t.k;
  }
}

export function sameType(a: Type, b: Type): boolean {
  if (a.k !== b.k) return false;
  switch (a.k) {
    case 'ptr':
      return sameType(a.to, (b as typeof a).to);
    case 'array':
      return a.n === (b as typeof a).n && sameType(a.of, (b as typeof a).of);
    case 'struct':
      return a.info === (b as typeof a).info;
    case 'fn': {
      const bf = b as typeof a;
      return a.params.length === bf.params.length && a.params.every((p, i) => sameType(p, bf.params[i])) && sameType(a.ret, bf.ret);
    }
    default:
      return true;
  }
}

export const isInteger = (t: Type) => t.k === 'int' || t.k === 'uint' || t.k === 'char';
/** Unsigned comparison / division / right shift? */
export const isUnsigned = (t: Type) => t.k === 'uint' || t.k === 'char' || t.k === 'ptr' || t.k === 'null' || t.k === 'bool' || t.k === 'fn';
export const isScalar = (t: Type) => t.k !== 'array' && t.k !== 'struct' && t.k !== 'void';
export const isPtrLike = (t: Type) => t.k === 'ptr' || t.k === 'null';

export type Symbol =
  | { kind: 'global'; name: string; type: Type; label: string; decl: Decl; used: boolean }
  | { kind: 'local'; name: string; type: Type; offset: number; line: number; used: boolean; fn: string }
  | { kind: 'param'; name: string; type: Type; offset: number; line: number; used: boolean; fn: string }
  | { kind: 'const'; name: string; type: Type; value: number; line: number }
  | { kind: 'fn'; name: string; type: Extract<Type, { k: 'fn' }>; label: string; decl: Decl | null; builtin?: string; used: boolean };

/** Where a variable lives, as a ZASM memory operand (for display and inline asm). */
export function symOperand(s: Symbol): string {
  if (s.kind === 'local' || s.kind === 'param') return s.offset >= 0 ? `[FP+${s.offset}]` : `[FP-${-s.offset}]`;
  if (s.kind === 'global') return `[${s.label}]`;
  return '';
}
