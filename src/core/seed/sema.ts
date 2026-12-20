/**
 * SEED semantic analysis (Compiler stage 3): name resolution, type checking,
 * constant folding, stack-frame layout and control-flow checks.
 *
 * Input: the parsed main program plus every imported module.
 * Output: the same AST annotated with types (`ty`), symbols (`sym`) and
 * compile-time values (`cv`), plus the symbol tables the code generator needs.
 */
import type { Decl, Expr, Program, Span, Stmt, TypeNode } from './ast';
import { CompileError } from './lexer';
import {
  isInteger, isPtrLike, isScalar, isUnsigned, ptr, sameType, sizeOf, symOperand, T_BOOL, T_CHAR, T_INT, T_NULL, T_UINT, T_VOID,
  typeStr, type StructInfo, type Symbol, type Type,
} from './types';

export interface Diagnostic {
  file: string;
  line: number;
  col: number;
  message: string;
}

export interface FnInfo {
  decl: Extract<Decl, { k: 'fn' }>;
  sym: Extract<Symbol, { kind: 'fn' }>;
  frameSize: number;
  params: Extract<Symbol, { kind: 'param' }>[];
  locals: Extract<Symbol, { kind: 'local' }>[];
}

export interface GlobalInfo {
  decl: Extract<Decl, { k: 'global' }>;
  sym: Extract<Symbol, { kind: 'global' }>;
  /** Initial words as ZASM expressions (numbers or labels), length = sizeOf(type). */
  words: string[] | null;
}

export interface Checked {
  programs: Program[];
  globals: Map<string, Symbol>;
  functions: FnInfo[];
  globalVars: GlobalInfo[];
  strings: { label: string; codes: number[] }[];
  structs: Map<string, StructInfo>;
  asmBlocks: Extract<Decl, { k: 'asm' }>[];
  errors: Diagnostic[];
  warnings: Diagnostic[];
}

/** Built-in functions that compile to single instructions. */
export const BUILTINS: Record<string, { params: number; ret: Type; doc: string; constArgs?: number[] }> = {
  __in: { params: 1, ret: T_INT, doc: 'IN 명령: 입출력 포트에서 값을 읽습니다 (커널 모드 전용)', constArgs: [0] },
  __out: { params: 2, ret: T_VOID, doc: 'OUT 명령: 입출력 포트에 값을 씁니다 (커널 모드 전용)', constArgs: [0] },
  __halt: { params: 0, ret: T_VOID, doc: 'HALT: CPU를 멈춥니다' },
  __wait: { params: 0, ret: T_VOID, doc: 'WAIT: 인터럽트가 올 때까지 쉽니다' },
  __ei: { params: 0, ret: T_VOID, doc: 'EI: 인터럽트 허용' },
  __di: { params: 0, ret: T_VOID, doc: 'DI: 인터럽트 금지' },
  __brk: { params: 0, ret: T_VOID, doc: 'BRK: 디버거 정지점 트랩' },
  __nop: { params: 0, ret: T_VOID, doc: 'NOP: 아무것도 하지 않음' },
  __sys: { params: 4, ret: T_INT, doc: 'SYS: 시스템 호출 (R0=번호, R1..R3=인자, 결과 R0)' },
  __mfsr: { params: 1, ret: T_INT, doc: 'MFSR: 특수 레지스터 읽기', constArgs: [0] },
  __mtsr: { params: 2, ret: T_VOID, doc: 'MTSR: 특수 레지스터 쓰기 (커널 모드 전용)', constArgs: [0] },
  __sp: { params: 0, ret: T_INT, doc: '현재 스택 포인터 값' },
};

const RESERVED_LABELS = new Set(['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'FP', 'SP', 'FLAGS', 'USP', 'KSP', 'CAUSE', 'FADDR']);
const labelFor = (name: string) => (RESERVED_LABELS.has(name.toUpperCase()) ? `_${name}` : name);

const BASE_TYPES: Record<string, Type> = { int: T_INT, uint: T_UINT, char: T_CHAR, bool: T_BOOL, void: T_VOID };

const u16 = (v: number) => v & 0xffff;
const s16 = (v: number) => ((v & 0xffff) ^ 0x8000) - 0x8000;

class Scope {
  vars = new Map<string, Symbol>();
  constructor(public parent: Scope | null) {}
  lookup(name: string): Symbol | undefined {
    return this.vars.get(name) ?? this.parent?.lookup(name);
  }
}

export interface SemaOptions {
  /** Allow names starting with "__" (system modules). */
  system?: boolean;
}

export function analyze(programs: Program[], _opts: SemaOptions = {}): Checked {
  const errors: Diagnostic[] = [];
  const warnings: Diagnostic[] = [];
  const globals = new Map<string, Symbol>();
  const structs = new Map<string, StructInfo>();
  const structDecls = new Map<string, Extract<Decl, { k: 'struct' }>>();
  const constDecls = new Map<string, Extract<Decl, { k: 'const' }>>();
  const functions: FnInfo[] = [];
  const globalVars: GlobalInfo[] = [];
  const strings: { label: string; codes: number[] }[] = [];
  const asmBlocks: Extract<Decl, { k: 'asm' }>[] = [];
  const stringLabels = new Map<string, string>();

  const err = (msg: string, at: Span) => new CompileError(msg, at.line, at.col, at.file);
  const report = (e: unknown) => {
    if (e instanceof CompileError) errors.push({ file: e.file, line: e.line, col: e.col, message: e.message });
    else throw e;
  };
  const warn = (msg: string, at: { file: string; line: number; col: number }) =>
    warnings.push({ file: at.file, line: at.line, col: at.col, message: msg });

  for (const [name, b] of Object.entries(BUILTINS)) {
    globals.set(name, {
      kind: 'fn', name, label: name, decl: null, builtin: name, used: false,
      type: { k: 'fn', params: new Array(b.params).fill(T_INT), ret: b.ret },
    });
  }

  // ── pass 1: collect top-level names ──
  const allDecls: Decl[] = programs.flatMap((p) => p.decls);
  for (const d of allDecls) {
    try {
      if (d.k === 'import') continue;
      if (d.k === 'asm') {
        asmBlocks.push(d);
        continue;
      }
      if (d.k === 'struct') {
        if (structDecls.has(d.name) || BASE_TYPES[d.name]) throw err(`구조체 '${d.name}'이(가) 이미 정의되어 있습니다`, d);
        structDecls.set(d.name, d);
        structs.set(d.name, { name: d.name, fields: [], size: 0, complete: false });
        continue;
      }
      if (globals.has(d.name)) {
        const prev = globals.get(d.name)!;
        const where = prev.kind === 'fn' && prev.decl ? ` (${prev.decl.file}:${prev.decl.line})` : prev.kind === 'fn' ? ' (내장 함수)' : '';
        throw err(`'${d.name}'이(가) 이미 정의되어 있습니다${where}`, d);
      }
      if (d.k === 'const') {
        constDecls.set(d.name, d);
        globals.set(d.name, { kind: 'const', name: d.name, type: T_INT, value: NaN, line: d.line });
      } else if (d.k === 'global') {
        globals.set(d.name, { kind: 'global', name: d.name, type: T_INT, label: labelFor(d.name), decl: d, used: false });
      } else if (d.k === 'fn') {
        globals.set(d.name, {
          kind: 'fn', name: d.name, label: labelFor(d.name), decl: d, used: d.name === 'main' || d.interrupt,
          type: { k: 'fn', params: [], ret: T_VOID },
        });
      }
    } catch (e) {
      report(e);
    }
  }

  // ── types ──
  const constBusy = new Set<string>();
  function resolveType(t: TypeNode, allowVoid = false): Type {
    switch (t.k) {
      case 'tname': {
        const b = BASE_TYPES[t.name];
        if (b) {
          if (b.k === 'void' && !allowVoid) throw err(`void 타입의 변수는 만들 수 없습니다`, t);
          return b;
        }
        const s = structs.get(t.name);
        if (s) return { k: 'struct', info: s };
        const hint = Object.keys(BASE_TYPES).find((n) => n.toLowerCase() === t.name.toLowerCase());
        throw err(`알 수 없는 타입 '${t.name}'${hint ? ` (혹시 '${hint}'?)` : ''}`, t);
      }
      case 'tptr': {
        // Pointers may refer to structs that are still being laid out (linked lists).
        if (t.to.k === 'tname' && structs.has(t.to.name)) return ptr({ k: 'struct', info: structs.get(t.to.name)! });
        return ptr(resolveType(t.to, true));
      }
      case 'tarray': {
        const of = resolveType(t.of);
        const n = constValue(t.size, globalScope);
        if (n < 1 || n > 32768) throw err(`배열 크기는 1 이상이어야 합니다 (현재 ${s16(n)})`, t.size);
        if (of.k === 'struct' && !of.info.complete) throw err(`구조체 '${of.info.name}'가 아직 완성되지 않았습니다`, t);
        return { k: 'array', of, n };
      }
      case 'tfn':
        return { k: 'fn', params: t.params.map((p) => resolveType(p)), ret: t.ret ? resolveType(t.ret, true) : T_VOID };
    }
  }

  function constValue(e: Expr, scope: Scope): number {
    const t = check(e, scope);
    if (e.cv === undefined) throw err(`여기에는 컴파일할 때 값을 알 수 있는 상수가 필요합니다`, e);
    if (!isInteger(t) && t.k !== 'bool') throw err(`상수는 정수여야 합니다 (현재 ${typeStr(t)})`, e);
    return e.cv;
  }

  const globalScope = new Scope(null);
  globalScope.vars = globals;

  // Struct layouts (in dependency order; recursion by value is an error).
  const layoutBusy = new Set<string>();
  function layout(name: string): void {
    const info = structs.get(name)!;
    if (info.complete) return;
    const d = structDecls.get(name)!;
    if (layoutBusy.has(name)) throw err(`구조체 '${name}'가 자기 자신을 값으로 포함합니다 (포인터 *${name}를 쓰세요)`, d);
    layoutBusy.add(name);
    let off = 0;
    const seen = new Set<string>();
    for (const f of d.fields) {
      if (seen.has(f.name)) throw err(`필드 '${f.name}'이(가) 중복되었습니다`, f.span);
      seen.add(f.name);
      // Make sure nested struct-by-value fields are laid out first.
      let inner: TypeNode = f.type;
      while (inner.k === 'tarray') inner = inner.of;
      if (inner.k === 'tname' && structDecls.has(inner.name)) layout(inner.name);
      const ft = resolveType(f.type);
      info.fields.push({ name: f.name, type: ft, offset: off });
      off += sizeOf(ft);
    }
    info.size = Math.max(off, 1);
    info.complete = true;
    layoutBusy.delete(name);
  }
  for (const name of structDecls.keys()) {
    try {
      layout(name);
    } catch (e) {
      report(e);
      structs.get(name)!.complete = true;
    }
  }

  // Constants (lazily, so they may refer to each other in any order).
  function resolveConst(name: string): void {
    const sym = globals.get(name);
    if (!sym || sym.kind !== 'const' || !Number.isNaN(sym.value)) return;
    const d = constDecls.get(name)!;
    if (constBusy.has(name)) throw err(`상수 '${name}'의 정의가 자기 자신을 참조합니다`, d);
    constBusy.add(name);
    try {
      const v = constValue(d.value, globalScope);
      const t = d.type ? resolveType(d.type) : d.value.ty!.k === 'bool' ? T_BOOL : d.value.ty!.k === 'char' ? T_CHAR : d.value.ty!.k === 'uint' ? T_UINT : T_INT;
      if (!isScalar(t) || t.k === 'ptr' || t.k === 'fn') throw err(`상수는 정수, char, bool만 될 수 있습니다`, d);
      sym.value = u16(v);
      sym.type = t;
    } finally {
      constBusy.delete(name);
    }
  }
  for (const name of constDecls.keys()) {
    try {
      resolveConst(name);
    } catch (e) {
      report(e);
      const s = globals.get(name);
      if (s && s.kind === 'const' && Number.isNaN(s.value)) s.value = 0;
    }
  }

  // Function signatures.
  for (const d of allDecls) {
    if (d.k !== 'fn') continue;
    const sym = globals.get(d.name);
    if (!sym || sym.kind !== 'fn' || sym.decl !== d) continue;
    try {
      const params = d.params.map((p) => {
        const t = resolveType(p.type);
        if (t.k === 'struct') throw err(`구조체는 값으로 넘길 수 없습니다. 포인터 *${t.info.name}를 쓰세요`, p.span);
        if (t.k === 'array') throw err(`배열 매개변수는 포인터로 쓰세요 (예: ${p.name}: *${typeStr(t.of)})`, p.span);
        return t;
      });
      const ret = d.ret ? resolveType(d.ret, true) : T_VOID;
      if (ret.k === 'struct' || ret.k === 'array') throw err(`함수는 구조체나 배열을 반환할 수 없습니다 (포인터를 반환하세요)`, d.ret!);
      if (d.interrupt && (params.length || ret.k !== 'void')) throw err(`interrupt 함수는 매개변수와 반환값을 가질 수 없습니다`, d);
      sym.type = { k: 'fn', params, ret };
    } catch (e) {
      report(e);
    }
  }

  // Global variable types.
  for (const d of allDecls) {
    if (d.k !== 'global') continue;
    const sym = globals.get(d.name);
    if (!sym || sym.kind !== 'global' || sym.decl !== d) continue;
    try {
      let t: Type;
      if (d.type) t = resolveType(d.type);
      else {
        if (d.init!.k === 'arraylit') throw err(`배열 리터럴로 초기화할 때는 타입을 적어 주세요 (예: let ${d.name}: [int; ${d.init!.items.length}] = …)`, d);
        t = decay(check(d.init!, globalScope));
        if (t.k === 'null') throw err(`null만으로는 타입을 알 수 없습니다. 타입을 적어 주세요`, d);
        if (t.k === 'void') throw err(`반환값이 없는 식으로 변수를 초기화할 수 없습니다`, d.init!);
      }
      sym.type = t;
    } catch (e) {
      report(e);
    }
  }

  // ── expression checking ──
  function decay(t: Type): Type {
    return t.k === 'array' ? ptr(t.of) : t;
  }
  function unify(l: Expr, r: Expr, lt: Type, rt: Type): Type {
    if (sameType(lt, rt)) return lt;
    const lLit = l.cv !== undefined && lt.k === 'int';
    const rLit = r.cv !== undefined && rt.k === 'int';
    if (rLit && isInteger(lt)) return lt;
    if (lLit && isInteger(rt)) return rt;
    if (isUnsigned(lt) || isUnsigned(rt)) return T_UINT;
    return T_INT;
  }
  function isLvalue(e: Expr): boolean {
    if (e.k === 'name') return e.sym?.kind === 'local' || e.sym?.kind === 'param' || e.sym?.kind === 'global';
    if (e.k === 'unary' && e.op === '*') return true;
    if (e.k === 'index') return true;
    if (e.k === 'field') return e.viaPtr || isLvalue(e.e);
    return false;
  }
  function assignable(target: Type, e: Expr, what: string): void {
    const vt = e.ty!;
    if (sameType(target, vt)) return;
    if (isInteger(target) && isInteger(vt)) return;
    if (target.k === 'ptr' && vt.k === 'null') return;
    if (target.k === 'fn' && vt.k === 'null') return;
    if (target.k === 'ptr' && vt.k === 'array' && sameType(target.to, vt.of)) return;
    if (target.k === 'ptr' && vt.k === 'array' && target.to.k === 'void') return;
    if (target.k === 'ptr' && vt.k === 'ptr' && target.to.k === 'void') return;
    if (target.k === 'ptr' && vt.k === 'ptr' && vt.to.k === 'void') return;
    if (target.k === 'bool' && isInteger(vt))
      throw err(`${what}: bool 자리에 ${typeStr(vt)} 값을 넣을 수 없습니다 (비교식을 쓰세요, 예: x != 0)`, e);
    if (isInteger(target) && vt.k === 'bool')
      throw err(`${what}: ${typeStr(target)} 자리에 bool 값을 넣을 수 없습니다 (필요하면 'as ${typeStr(target)}'로 바꾸세요)`, e);
    if (target.k === 'array') throw err(`${what}: 배열은 통째로 대입할 수 없습니다 (원소를 하나씩 복사하세요)`, e);
    throw err(`${what}: ${typeStr(target)} 자리에 ${typeStr(vt)} 값을 넣을 수 없습니다`, e);
  }

  let curFn: FnInfo | null = null;

  function fold(e: Expr, t: Type, v: number | undefined): Type {
    if (v !== undefined) e.cv = u16(v);
    e.ty = t;
    return t;
  }

  function check(e: Expr, scope: Scope): Type {
    switch (e.k) {
      case 'num':
        return fold(e, T_INT, e.value);
      case 'char':
        return fold(e, T_CHAR, e.value);
      case 'bool':
        return fold(e, T_BOOL, e.value ? 1 : 0);
      case 'null':
        return fold(e, T_NULL, 0);
      case 'str': {
        const key = e.codes.join(',');
        if (!stringLabels.has(key)) {
          const label = `__str${strings.length}`;
          stringLabels.set(key, label);
          strings.push({ label, codes: e.codes });
        }
        return fold(e, ptr(T_CHAR), undefined);
      }
      case 'name': {
        let sym = scope.lookup(e.name);
        if (!sym) {
          const all = [...collectNames(scope)];
          const guess = all.find((n) => levenshtein(n, e.name) <= (e.name.length > 3 ? 2 : 1));
          throw err(`'${e.name}'이(가) 정의되지 않았습니다${guess ? ` (혹시 '${guess}'?)` : ''}`, e);
        }
        if (sym.kind === 'const') {
          if (Number.isNaN(sym.value)) resolveConst(sym.name);
          sym = scope.lookup(e.name)!;
          e.sym = sym;
          return fold(e, (sym as { type: Type }).type, (sym as { value: number }).value);
        }
        e.sym = sym;
        (sym as { used?: boolean }).used = true;
        return fold(e, sym.type, undefined);
      }
      case 'unary': {
        if (e.op === '&') {
          const t = check(e.e, scope);
          if (e.e.k === 'name' && e.e.sym?.kind === 'fn') return fold(e, t, undefined);
          if (!isLvalue(e.e)) throw err(`'&'는 변수나 메모리 위치에만 쓸 수 있습니다`, e);
          return fold(e, t.k === 'array' ? ptr(t.of) : ptr(t), undefined);
        }
        const t = decay(check(e.e, scope));
        const v = e.e.cv;
        switch (e.op) {
          case '-':
            if (!isInteger(t)) throw err(`'-'는 정수에만 쓸 수 있습니다 (현재 ${typeStr(t)})`, e);
            return fold(e, t, v === undefined ? undefined : -v);
          case '~':
            if (!isInteger(t)) throw err(`'~'는 정수에만 쓸 수 있습니다 (현재 ${typeStr(t)})`, e);
            return fold(e, t, v === undefined ? undefined : ~v);
          case '!':
          case 'not':
            if (t.k !== 'bool') throw err(`'${e.op}'는 bool에만 쓸 수 있습니다 (현재 ${typeStr(t)}; 정수라면 x == 0 처럼 비교하세요)`, e);
            return fold(e, T_BOOL, v === undefined ? undefined : v ? 0 : 1);
          case '*':
            if (t.k !== 'ptr') throw err(`'*'는 포인터에만 쓸 수 있습니다 (현재 ${typeStr(t)})`, e);
            if (t.to.k === 'void') throw err(`*void 포인터는 역참조할 수 없습니다. 먼저 'as *int' 등으로 바꾸세요`, e);
            return fold(e, t.to, undefined);
        }
        throw err(`알 수 없는 단항 연산자 ${e.op}`, e);
      }
      case 'binary':
        return checkBinary(e, scope);
      case 'logic': {
        const lt = check(e.l, scope);
        const rt = check(e.r, scope);
        if (lt.k !== 'bool') throw err(`'${e.op}'의 왼쪽은 bool이어야 합니다 (현재 ${typeStr(lt)})`, e.l);
        if (rt.k !== 'bool') throw err(`'${e.op}'의 오른쪽은 bool이어야 합니다 (현재 ${typeStr(rt)})`, e.r);
        let v: number | undefined;
        if (e.l.cv !== undefined && e.r.cv !== undefined) v = e.op === 'and' ? e.l.cv & e.r.cv : e.l.cv | e.r.cv;
        return fold(e, T_BOOL, v);
      }
      case 'call':
        return checkCall(e, scope);
      case 'index': {
        const bt = check(e.e, scope);
        const it = check(e.index, scope);
        if (!isInteger(it)) throw err(`배열 인덱스는 정수여야 합니다 (현재 ${typeStr(it)})`, e.index);
        if (bt.k === 'array') {
          if (e.index.cv !== undefined && (s16(e.index.cv) < 0 || s16(e.index.cv) >= bt.n))
            throw err(`인덱스 ${s16(e.index.cv)}는 배열 범위(0..${bt.n - 1})를 벗어납니다`, e.index);
          return fold(e, bt.of, undefined);
        }
        if (bt.k === 'ptr') {
          if (bt.to.k === 'void') throw err(`*void 포인터에는 인덱스를 쓸 수 없습니다`, e);
          return fold(e, bt.to, undefined);
        }
        throw err(`${typeStr(bt)} 값에는 [ ]를 쓸 수 없습니다 (배열이나 포인터만 가능)`, e);
      }
      case 'field': {
        const bt = check(e.e, scope);
        let info: StructInfo;
        if (bt.k === 'struct') {
          info = bt.info;
          e.viaPtr = false;
        } else if (bt.k === 'ptr' && bt.to.k === 'struct') {
          info = bt.to.info;
          e.viaPtr = true;
        } else throw err(`${typeStr(bt)} 값에는 필드 '.${e.name}'가 없습니다 (구조체만 가능)`, e);
        const f = info.fields.find((x) => x.name === e.name);
        if (!f) {
          const names = info.fields.map((x) => x.name);
          throw err(`구조체 '${info.name}'에는 필드 '${e.name}'가 없습니다 (있는 필드: ${names.join(', ')})`, e);
        }
        e.offset = f.offset;
        return fold(e, f.type, undefined);
      }
      case 'cast': {
        const from = decay(check(e.e, scope));
        const to = resolveType(e.to);
        const ok =
          (isScalar(from) && isScalar(to) && from.k !== 'null') || (from.k === 'null' && (to.k === 'ptr' || isInteger(to)));
        if (!ok) throw err(`${typeStr(from)}을(를) ${typeStr(to)}(으)로 바꿀 수 없습니다`, e);
        let v = e.e.cv;
        if (v !== undefined && to.k === 'bool') v = v !== 0 ? 1 : 0;
        if (to.k === 'ptr' || to.k === 'fn') v = from.k === 'null' ? 0 : v;
        return fold(e, to, isScalar(to) ? v : undefined);
      }
      case 'sizeof':
        return fold(e, T_INT, sizeOf(resolveType(e.t)));
      case 'arraylit':
        throw err(`배열 리터럴은 선언의 초기값으로만 쓸 수 있습니다`, e);
    }
  }

  function checkBinary(e: Extract<Expr, { k: 'binary' }>, scope: Scope): Type {
    const lt0 = check(e.l, scope);
    const rt0 = check(e.r, scope);
    const lt = decay(lt0);
    const rt = decay(rt0);
    const lv = e.l.cv;
    const rv = e.r.cv;
    const both = lv !== undefined && rv !== undefined;
    const op = e.op;
    const name = `'${op}'`;
    if (op === '==' || op === '!=' || op === '<' || op === '<=' || op === '>' || op === '>=') {
      let unsigned: boolean;
      if (isInteger(lt) && isInteger(rt)) unsigned = isUnsigned(unify(e.l, e.r, lt, rt));
      else if (lt.k === 'bool' && rt.k === 'bool') {
        if (op !== '==' && op !== '!=') throw err(`bool 값은 ==, != 로만 비교할 수 있습니다`, e);
        unsigned = true;
      } else if ((isPtrLike(lt) || lt.k === 'fn') && (isPtrLike(rt) || rt.k === 'fn')) {
        if (lt.k !== 'null' && rt.k !== 'null' && !sameType(lt, rt) && !(lt.k === 'ptr' && rt.k === 'ptr' && (lt.to.k === 'void' || rt.to.k === 'void')))
          throw err(`서로 다른 포인터 타입 ${typeStr(lt)}와 ${typeStr(rt)}는 비교할 수 없습니다`, e);
        unsigned = true;
      } else throw err(`${typeStr(lt)}와 ${typeStr(rt)}는 ${name}로 비교할 수 없습니다`, e);
      let v: number | undefined;
      if (both) {
        const a = unsigned ? u16(lv) : s16(lv);
        const b = unsigned ? u16(rv) : s16(rv);
        v = op === '==' ? +(a === b) : op === '!=' ? +(a !== b) : op === '<' ? +(a < b) : op === '<=' ? +(a <= b) : op === '>' ? +(a > b) : +(a >= b);
      }
      (e as { unsigned?: boolean }).unsigned = unsigned;
      return fold(e, T_BOOL, v);
    }
    if (op === '+' || op === '-') {
      if (lt.k === 'ptr' && isInteger(rt)) return fold(e, lt, undefined);
      if (op === '+' && isInteger(lt) && rt.k === 'ptr') return fold(e, rt, undefined);
      if (op === '-' && lt.k === 'ptr' && rt.k === 'ptr') {
        if (!sameType(lt, rt)) throw err(`서로 다른 포인터 ${typeStr(lt)}와 ${typeStr(rt)}는 뺄 수 없습니다`, e);
        return fold(e, T_INT, undefined);
      }
    }
    if ((op === '&' || op === '|' || op === '^') && lt.k === 'bool' && rt.k === 'bool') {
      return fold(e, T_BOOL, both ? (op === '&' ? lv & rv : op === '|' ? lv | rv : lv ^ rv) : undefined);
    }
    if (!isInteger(lt)) throw err(`${name}의 왼쪽은 정수여야 합니다 (현재 ${typeStr(lt)})`, e.l);
    if (!isInteger(rt)) throw err(`${name}의 오른쪽은 정수여야 합니다 (현재 ${typeStr(rt)})`, e.r);
    const isShift = op === '<<' || op === '>>' || op === '>>>';
    const t = isShift ? lt : unify(e.l, e.r, lt, rt);
    if (!both) {
      if ((op === '/' || op === '%') && rv === 0) throw err(`0으로 나눌 수 없습니다`, e.r);
      return fold(e, t, undefined);
    }
    const uns = isUnsigned(t);
    const a = uns ? u16(lv) : s16(lv);
    const b = uns ? u16(rv) : s16(rv);
    let v: number;
    switch (op) {
      case '+': v = a + b; break;
      case '-': v = a - b; break;
      case '*': v = Math.imul(a, b); break;
      case '/':
        if (b === 0) throw err(`0으로 나눌 수 없습니다`, e.r);
        v = Math.trunc(a / b);
        break;
      case '%':
        if (b === 0) throw err(`0으로 나눌 수 없습니다`, e.r);
        v = a % b;
        break;
      case '&': v = a & b; break;
      case '|': v = a | b; break;
      case '^': v = a ^ b; break;
      case '<<': v = (u16(lv) << (rv & 15)) & 0xffff; break;
      case '>>': v = uns ? u16(lv) >>> (rv & 15) : s16(lv) >> (rv & 15); break;
      case '>>>': v = u16(lv) >>> (rv & 15); break;
      default:
        throw err(`알 수 없는 연산자 ${op}`, e);
    }
    return fold(e, t, v);
  }

  function checkCall(e: Extract<Expr, { k: 'call' }>, scope: Scope): Type {
    const ct = check(e.callee, scope);
    if (ct.k !== 'fn') {
      if (e.callee.k === 'name') throw err(`'${e.callee.name}'은(는) 함수가 아닙니다 (${typeStr(ct)})`, e.callee);
      throw err(`${typeStr(ct)} 값은 호출할 수 없습니다`, e);
    }
    const sym = e.callee.k === 'name' ? e.callee.sym : undefined;
    const fname = e.callee.k === 'name' ? e.callee.name : '함수';
    if (sym?.kind === 'fn' && sym.decl?.k === 'fn' && sym.decl.interrupt)
      throw err(`interrupt 함수 '${fname}'는 직접 호출할 수 없습니다`, e);
    if (e.args.length !== ct.params.length)
      throw err(`'${fname}'에는 인자가 ${ct.params.length}개 필요합니다 (현재 ${e.args.length}개)`, e);
    e.args.forEach((a, i) => {
      const at = check(a, scope);
      if (at.k === 'void') throw err(`반환값이 없는 식은 인자로 쓸 수 없습니다`, a);
      assignable(ct.params[i], a, `'${fname}'의 ${i + 1}번째 인자`);
    });
    if (sym?.kind === 'fn' && sym.builtin) {
      const b = BUILTINS[sym.builtin];
      for (const k of b.constArgs ?? []) {
        const v = e.args[k].cv;
        if (v === undefined) throw err(`'${fname}'의 ${k + 1}번째 인자는 상수여야 합니다`, e.args[k]);
        if ((sym.builtin === '__in' || sym.builtin === '__out') && v > 63) throw err(`포트 번호는 0–63이어야 합니다`, e.args[k]);
        if ((sym.builtin === '__mfsr' || sym.builtin === '__mtsr') && v > 4) throw err(`특수 레지스터 번호는 0–4여야 합니다`, e.args[k]);
      }
    }
    return fold(e, ct.ret, undefined);
  }

  function collectNames(scope: Scope | null): Set<string> {
    const out = new Set<string>();
    for (let s = scope; s; s = s.parent) for (const k of s.vars.keys()) out.add(k);
    return out;
  }

  // ── statements ──
  interface Ctx {
    fn: FnInfo;
    loops: number;
  }
  function declareLocal(scope: Scope, name: string, t: Type, at: Span): Extract<Symbol, { kind: 'local' }> {
    if (scope.vars.has(name)) throw err(`'${name}'이(가) 이 블록에서 이미 선언되었습니다`, at);
    const fn = curFn!;
    fn.frameSize += sizeOf(t);
    const sym: Extract<Symbol, { kind: 'local' }> = { kind: 'local', name, type: t, offset: -fn.frameSize, line: at.line, used: false, fn: fn.sym.name };
    scope.vars.set(name, sym);
    fn.locals.push(sym);
    return sym;
  }

  function checkInit(t: Type, init: Expr, scope: Scope, what: string): void {
    if (init.k === 'arraylit') {
      if (t.k !== 'array') throw err(`${what}: 배열 리터럴은 배열 타입에만 쓸 수 있습니다 (현재 ${typeStr(t)})`, init);
      if (init.items.length > t.n) throw err(`${what}: 원소가 ${init.items.length}개인데 배열 크기는 ${t.n}입니다`, init);
      init.ty = t;
      for (const it of init.items) checkInit(t.of, it, scope, what);
      return;
    }
    if (t.k === 'array' && init.k === 'str') {
      if (t.of.k !== 'char') throw err(`${what}: 문자열은 char 배열에만 넣을 수 있습니다`, init);
      if (init.codes.length + 1 > t.n) throw err(`${what}: 문자열(${init.codes.length}글자 + 끝 표시 0)이 배열 크기 ${t.n}보다 깁니다`, init);
      init.ty = t;
      return;
    }
    const vt = check(init, scope);
    if (vt.k === 'void') throw err(`${what}: 반환값이 없는 식으로 초기화할 수 없습니다`, init);
    if (t.k === 'struct') {
      if (!sameType(t, vt)) throw err(`${what}: ${typeStr(t)} 자리에 ${typeStr(vt)} 값을 넣을 수 없습니다`, init);
      return;
    }
    assignable(t, init, what);
  }

  function checkBlock(stmts: Stmt[], scope: Scope, ctx: Ctx): void {
    for (const s of stmts) {
      try {
        checkStmt(s, scope, ctx);
      } catch (e) {
        report(e);
      }
    }
  }

  function checkStmt(s: Stmt, scope: Scope, ctx: Ctx): void {
    switch (s.k) {
      case 'let': {
        if (globals.get(s.name)?.kind === 'fn') warn(`지역 변수 '${s.name}'가 같은 이름의 함수를 가립니다`, s);
        let t: Type;
        if (s.type) t = resolveType(s.type);
        else {
          if (s.init!.k === 'arraylit') throw err(`배열 리터럴로 초기화할 때는 타입을 적어 주세요 (예: let ${s.name}: [int; ${s.init!.items.length}] = …)`, s);
          t = check(s.init!, scope);
          if (t.k === 'void') throw err(`반환값이 없는 식으로 변수를 초기화할 수 없습니다`, s.init!);
          if (t.k === 'null') throw err(`null만으로는 타입을 알 수 없습니다. 타입을 적어 주세요 (예: let ${s.name}: *int = null;)`, s);
          t = decay(t);
        }
        if (s.init && s.type) checkInit(t, s.init, scope, `변수 '${s.name}'`);
        s.sym = declareLocal(scope, s.name, t, s);
        return;
      }
      case 'const': {
        if (scope.vars.has(s.name)) throw err(`'${s.name}'이(가) 이 블록에서 이미 선언되었습니다`, s);
        const v = constValue(s.value, scope);
        const t = s.type ? resolveType(s.type) : s.value.ty!.k === 'bool' ? T_BOOL : s.value.ty!.k === 'char' ? T_CHAR : s.value.ty!.k === 'uint' ? T_UINT : T_INT;
        scope.vars.set(s.name, { kind: 'const', name: s.name, type: t, value: u16(v), line: s.line });
        return;
      }
      case 'assign': {
        const tt = check(s.target, scope);
        if (s.target.k === 'name' && s.target.sym?.kind === 'const') throw err(`상수 '${s.target.name}'에는 값을 대입할 수 없습니다`, s.target);
        if (s.target.k === 'name' && s.target.sym?.kind === 'fn') throw err(`함수 '${s.target.name}'에는 값을 대입할 수 없습니다`, s.target);
        if (!isLvalue(s.target)) throw err(`대입의 왼쪽은 변수나 메모리 위치여야 합니다`, s.target);
        if (tt.k === 'array') throw err(`배열은 통째로 대입할 수 없습니다 (원소를 하나씩 대입하세요)`, s.target);
        if (s.op === '=') {
          const vt = check(s.value, scope);
          if (vt.k === 'void') throw err(`반환값이 없는 식은 대입할 수 없습니다`, s.value);
          if (tt.k === 'struct') {
            if (!sameType(tt, vt)) throw err(`${typeStr(tt)} 자리에 ${typeStr(vt)} 값을 넣을 수 없습니다`, s.value);
            if (tt.info.size > 64) throw err(`구조체가 너무 커서(${tt.info.size}워드) 한 번에 복사할 수 없습니다`, s);
            return;
          }
          assignable(tt, s.value, '대입');
          return;
        }
        // Compound: target op= value  ≡  target = target op value
        const op = s.op.slice(0, -1);
        const fake: Expr = { k: 'binary', op, l: s.target, r: s.value, file: s.file, line: s.line, col: s.col, pos: s.pos, end: s.end };
        const rt = checkBinary(fake as Extract<Expr, { k: 'binary' }>, scope);
        if (rt.k === 'bool' && tt.k !== 'bool') throw err(`'${s.op}'의 결과(bool)를 ${typeStr(tt)}에 넣을 수 없습니다`, s);
        if (tt.k === 'ptr' && rt.k !== 'ptr') throw err(`포인터에는 '${s.op}'를 쓸 수 없습니다`, s);
        (s as { opType?: Type }).opType = rt;
        return;
      }
      case 'expr': {
        const t = check(s.e, scope);
        if (s.e.k !== 'call') {
          if (s.e.k === 'binary' && s.e.op === '==') throw err(`비교식 '=='의 결과가 버려집니다. 대입하려면 '='를 쓰세요`, s.e);
          throw err(`이 식의 결과가 사용되지 않습니다 (함수 호출이나 대입만 문장이 될 수 있습니다)`, s.e);
        }
        void t;
        return;
      }
      case 'if': {
        const ct = check(s.cond, scope);
        if (ct.k !== 'bool') throw err(`if의 조건은 bool이어야 합니다 (현재 ${typeStr(ct)}; 예: if x != 0 { … })`, s.cond);
        checkBlock(s.then, new Scope(scope), ctx);
        if (s.else) checkBlock(s.else, new Scope(scope), ctx);
        return;
      }
      case 'while': {
        const ct = check(s.cond, scope);
        if (ct.k !== 'bool') throw err(`while의 조건은 bool이어야 합니다 (현재 ${typeStr(ct)})`, s.cond);
        checkBlock(s.body, new Scope(scope), { ...ctx, loops: ctx.loops + 1 });
        return;
      }
      case 'for': {
        const ft = decay(check(s.from, scope));
        const tt = decay(check(s.to, scope));
        if (!isInteger(ft)) throw err(`for 범위의 시작은 정수여야 합니다 (현재 ${typeStr(ft)})`, s.from);
        if (!isInteger(tt)) throw err(`for 범위의 끝은 정수여야 합니다 (현재 ${typeStr(tt)})`, s.to);
        const vt = unify(s.from, s.to, ft, tt);
        const inner = new Scope(scope);
        s.sym = declareLocal(inner, s.name, vt, s);
        s.sym.used = true;
        s.endSym = declareLocal(inner, `${s.name}$end`, vt, s);
        checkBlock(s.body, inner, { ...ctx, loops: ctx.loops + 1 });
        return;
      }
      case 'return': {
        const rt = ctx.fn.sym.type.ret;
        if (!s.e) {
          if (rt.k !== 'void') throw err(`함수 '${ctx.fn.sym.name}'는 ${typeStr(rt)} 값을 반환해야 합니다`, s);
          return;
        }
        const t = check(s.e, scope);
        if (rt.k === 'void') throw err(`반환 타입이 없는 함수에서는 값을 반환할 수 없습니다 (함수에 -> ${typeStr(decay(t))}를 붙이세요)`, s.e);
        assignable(rt, s.e, '반환값');
        return;
      }
      case 'break':
      case 'continue':
        if (!ctx.loops) throw err(`'${s.k}'는 반복문(while, for) 안에서만 쓸 수 있습니다`, s);
        return;
      case 'block':
        checkBlock(s.body, new Scope(scope), ctx);
        return;
      case 'asm':
        (s as { resolved?: string }).resolved = resolveAsm(s.text, scope, s);
        return;
    }
  }

  function resolveAsm(text: string, scope: Scope, at: Span): string {
    return text.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name: string) => {
      const sym = scope.lookup(name);
      if (!sym) throw err(`asm 안의 {${name}}: 정의되지 않은 이름입니다`, at);
      if (sym.kind === 'const') return String(sym.value);
      if (sym.kind === 'fn') return sym.label;
      (sym as { used?: boolean }).used = true;
      return symOperand(sym);
    });
  }

  /** Does control definitely leave (return / infinite loop) at the end of these statements? */
  function terminates(stmts: Stmt[]): boolean {
    for (const s of stmts) {
      if (s.k === 'return') return true;
      if (s.k === 'if' && s.else && terminates(s.then) && terminates(s.else)) return true;
      if (s.k === 'while' && s.cond.cv === 1 && !hasBreak(s.body)) return true;
      if (s.k === 'block' && terminates(s.body)) return true;
      if (s.k === 'expr' && s.e.k === 'call' && s.e.callee.k === 'name' && s.e.callee.name === '__halt') return true;
    }
    return false;
  }
  function hasBreak(stmts: Stmt[]): boolean {
    return stmts.some((s) => {
      if (s.k === 'break') return true;
      if (s.k === 'if') return hasBreak(s.then) || (s.else ? hasBreak(s.else) : false);
      if (s.k === 'block') return hasBreak(s.body);
      return false; // breaks inside nested loops belong to those loops
    });
  }

  // ── function bodies ──
  for (const d of allDecls) {
    if (d.k !== 'fn') continue;
    const sym = globals.get(d.name);
    if (!sym || sym.kind !== 'fn' || sym.decl !== d) continue;
    const info: FnInfo = { decl: d, sym, frameSize: 0, params: [], locals: [] };
    functions.push(info);
    curFn = info;
    const scope = new Scope(globalScope);
    d.params.forEach((p, i) => {
      try {
        if (scope.vars.has(p.name)) throw err(`매개변수 '${p.name}'가 중복되었습니다`, p.span);
        const ps: Extract<Symbol, { kind: 'param' }> = {
          kind: 'param', name: p.name, type: sym.type.params[i] ?? T_INT, offset: 2 + i, line: p.span.line, used: false, fn: d.name,
        };
        scope.vars.set(p.name, ps);
        info.params.push(ps);
      } catch (e) {
        report(e);
      }
    });
    checkBlock(d.body, new Scope(scope), { fn: info, loops: 0 });
    if (sym.type.ret.k !== 'void' && !terminates(d.body)) {
      errors.push({ file: d.file, line: d.endLine, col: 1, message: `함수 '${d.name}'가 값을 반환하지 않고 끝날 수 있습니다 (마지막에 return을 넣으세요)` });
    }
    for (const l of info.locals) if (!l.used && !l.name.includes('$')) warn(`변수 '${l.name}'를 선언했지만 사용하지 않았습니다`, { file: d.file, line: l.line, col: 1 });
    curFn = null;
  }

  // ── global initializers (must be known at compile time) ──
  function staticWords(t: Type, e: Expr | null, what: string): string[] {
    const n = sizeOf(t);
    if (!e) return new Array(n).fill('0');
    if (e.k === 'arraylit') {
      const at = t as Extract<Type, { k: 'array' }>;
      const out: string[] = [];
      for (const it of e.items) out.push(...staticWords(at.of, it, what));
      while (out.length < n) out.push('0');
      return out;
    }
    if (t.k === 'array' && e.k === 'str') {
      const out = e.codes.map(String);
      while (out.length < n) out.push('0');
      return out;
    }
    if (e.cv !== undefined) return [String(e.cv)];
    if (e.k === 'str') return [stringLabels.get(e.codes.join(','))!];
    if (e.k === 'name' && e.sym?.kind === 'fn') return [e.sym.label];
    if (e.k === 'name' && e.sym?.kind === 'global' && e.sym.type.k === 'array') return [e.sym.label];
    if (e.k === 'unary' && e.op === '&' && e.e.k === 'name' && (e.e.sym?.kind === 'global' || e.e.sym?.kind === 'fn'))
      return [(e.e.sym as { label: string }).label];
    if (e.k === 'cast') return staticWords(t, e.e, what);
    throw err(`${what}: 전역 변수의 초기값은 컴파일할 때 알 수 있는 값이어야 합니다 (상수, 문자열, 전역 주소)`, e);
  }
  for (const d of allDecls) {
    if (d.k !== 'global') continue;
    const sym = globals.get(d.name);
    if (!sym || sym.kind !== 'global' || sym.decl !== d) continue;
    const info: GlobalInfo = { decl: d, sym, words: null };
    globalVars.push(info);
    try {
      if (d.init) checkInit(sym.type, d.init, globalScope, `전역 변수 '${d.name}'`);
      info.words = staticWords(sym.type, d.init, `전역 변수 '${d.name}'`);
    } catch (e) {
      report(e);
    }
  }

  if (!globals.has('main')) {
    const f = programs[0];
    errors.push({ file: f?.file ?? '', line: 1, col: 1, message: `시작 함수 'fn main()'이 없습니다` });
  } else {
    const m = globals.get('main')!;
    if (m.kind !== 'fn') errors.push({ file: programs[0].file, line: 1, col: 1, message: `'main'은 함수여야 합니다` });
    else if (m.type.params.length) errors.push({ file: m.decl!.file, line: m.decl!.line, col: m.decl!.col, message: `main 함수는 매개변수를 가질 수 없습니다` });
  }

  return { programs, globals, functions, globalVars, strings, structs, asmBlocks, errors, warnings };
}

function levenshtein(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

export { s16, u16 };
