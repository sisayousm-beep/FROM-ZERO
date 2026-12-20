/**
 * SEED abstract syntax tree (Compiler stage 2 output).
 *
 * Every node records where it came from (file, line, col and the source
 * offsets [pos, end)) so the IDE can highlight it, and so errors can point at
 * the exact place. The type checker later fills in `ty` (and `sym` for names).
 */
import type { Type, Symbol } from './types';

export interface Span {
  file: string;
  line: number;
  col: number;
  pos: number;
  end: number;
}

export type TypeNode =
  | ({ k: 'tname'; name: string } & Span)
  | ({ k: 'tptr'; to: TypeNode } & Span)
  | ({ k: 'tarray'; of: TypeNode; size: Expr } & Span)
  | ({ k: 'tfn'; params: TypeNode[]; ret: TypeNode | null } & Span);

interface ExprBase extends Span {
  /** Filled in by the type checker. */
  ty?: Type;
  /** Compile-time value, if the checker could fold it. */
  cv?: number;
}

export type Expr =
  | ({ k: 'num'; value: number } & ExprBase)
  | ({ k: 'char'; value: number } & ExprBase)
  | ({ k: 'str'; codes: number[] } & ExprBase)
  | ({ k: 'bool'; value: boolean } & ExprBase)
  | ({ k: 'null' } & ExprBase)
  | ({ k: 'name'; name: string; sym?: Symbol } & ExprBase)
  | ({ k: 'unary'; op: '-' | '~' | '!' | 'not' | '&' | '*'; e: Expr } & ExprBase)
  | ({ k: 'binary'; op: string; l: Expr; r: Expr } & ExprBase)
  | ({ k: 'logic'; op: 'and' | 'or'; l: Expr; r: Expr } & ExprBase)
  | ({ k: 'call'; callee: Expr; args: Expr[] } & ExprBase)
  | ({ k: 'index'; e: Expr; index: Expr } & ExprBase)
  | ({ k: 'field'; e: Expr; name: string; offset?: number; viaPtr?: boolean } & ExprBase)
  | ({ k: 'cast'; e: Expr; to: TypeNode } & ExprBase)
  | ({ k: 'sizeof'; t: TypeNode } & ExprBase)
  | ({ k: 'arraylit'; items: Expr[] } & ExprBase);

export type Stmt =
  | ({ k: 'let'; name: string; type: TypeNode | null; init: Expr | null; sym?: Symbol } & Span)
  | ({ k: 'const'; name: string; type: TypeNode | null; value: Expr } & Span)
  | ({ k: 'assign'; op: string; target: Expr; value: Expr } & Span)
  | ({ k: 'expr'; e: Expr } & Span)
  | ({ k: 'if'; cond: Expr; then: Stmt[]; else: Stmt[] | null } & Span)
  | ({ k: 'while'; cond: Expr; body: Stmt[] } & Span)
  | ({ k: 'for'; name: string; from: Expr; to: Expr; inclusive: boolean; body: Stmt[]; sym?: Symbol; endSym?: Symbol } & Span)
  | ({ k: 'return'; e: Expr | null } & Span)
  | ({ k: 'break' } & Span)
  | ({ k: 'continue' } & Span)
  | ({ k: 'block'; body: Stmt[] } & Span)
  | ({ k: 'asm'; text: string } & Span);

export interface Param {
  name: string;
  type: TypeNode;
  span: Span;
}

export type Decl =
  | ({ k: 'fn'; name: string; params: Param[]; ret: TypeNode | null; body: Stmt[]; interrupt: boolean; endLine: number } & Span)
  | ({ k: 'global'; name: string; type: TypeNode | null; init: Expr | null } & Span)
  | ({ k: 'const'; name: string; type: TypeNode | null; value: Expr } & Span)
  | ({ k: 'struct'; name: string; fields: Param[] } & Span)
  | ({ k: 'import'; path: string } & Span)
  | ({ k: 'asm'; text: string } & Span);

export interface Program {
  file: string;
  decls: Decl[];
}
