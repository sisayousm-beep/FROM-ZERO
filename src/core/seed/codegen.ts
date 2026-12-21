/**
 * SEED code generator (Compiler stage 4): annotated AST → ZASM assembly.
 *
 * Registers: expression temporaries use R0..R5 as a stack. Operand-stack
 * position p lives in register R(p mod 6); when a 7th temporary is needed the
 * oldest one is spilled with PUSH and restored with POP when the stack shrinks
 * again. The spill state therefore depends only on the depth, so every branch
 * of an expression meets with the same register layout.
 *
 * Calling convention (see LANGUAGE.md):
 *   caller saves its live temporaries, pushes arguments right-to-left, CALLs,
 *   then removes the arguments (ADD SP, n). The result comes back in R0.
 *   callee: PUSH FP; MOV FP, SP; SUB SP, <locals>  …  MOV SP, FP; POP FP; RET
 *   frame:  [FP+2+i] = argument i, [FP+1] = return address, [FP] = caller's FP,
 *           [FP-1], [FP-2], … = local variables.
 */
import type { Expr, Stmt } from './ast';
import type { Checked, FnInfo } from './sema';
import { s16 } from './sema';
import { isUnsigned, sizeOf, typeStr, type Symbol, type Type } from './types';

/**
 * Fault hook for the fault-injection suite: while set, the code generator
 * compiles operator `from` as if it were `to` (e.g. '-' as '+', '<' as '<=').
 */
export const CGFAULT: { op: { from: string; to: string } | null } = { op: null };
const faultOp = (op: string): string => (CGFAULT.op && CGFAULT.op.from === op ? CGFAULT.op.to : op);

export interface CodegenOptions {
  /** Use compile-time values (constant folding). Off in the trace build. */
  fold?: boolean;
  /** Run the peephole optimizer. */
  optimize?: boolean;
  /** Leave out functions and data that nothing reachable uses (default true). */
  prune?: boolean;
}

type Line =
  | { k: 'ins'; op: string; a: string[]; c?: string }
  | { k: 'label'; name: string }
  | { k: 'loc'; file: string; line: number }
  | { k: 'raw'; text: string }
  | { k: 'cmt'; text: string };

interface MemRef {
  base: string | null; // register name, 'FP', or null (absolute)
  label: string | null;
  off: number;
  temps: number; // operand-stack positions held by this reference (0 or 1)
}

const REGS = ['R0', 'R1', 'R2', 'R3', 'R4', 'R5'];
const regOf = (p: number) => REGS[p % 6];
const SR_NAME = ['FLAGS', 'USP', 'KSP', 'CAUSE', 'FADDR'];

const JCC: Record<string, [string, string]> = {
  // op: [signed, unsigned]
  '==': ['JZ', 'JZ'],
  '!=': ['JNZ', 'JNZ'],
  '<': ['JLT', 'JB'],
  '<=': ['JLE', 'JBE'],
  '>': ['JGT', 'JA'],
  '>=': ['JGE', 'JAE'],
};
const NEG_OP: Record<string, string> = { '==': '!=', '!=': '==', '<': '>=', '>=': '<', '>': '<=', '<=': '>' };

function imm(v: number): string {
  const s = s16(v);
  return s >= -4096 && s <= 4096 ? String(s) : `0x${(v & 0xffff).toString(16).toUpperCase()}`;
}
function log2(v: number): number {
  return v > 0 && (v & (v - 1)) === 0 ? Math.log2(v) : -1;
}

class InternalError extends Error {}

export class FnGen {
  lines: Line[] = [];
  depth = 0;
  maxDepth = 0;
  private n = 0;
  private loops: { brk: string; cont: string }[] = [];
  private lastLoc = '';

  constructor(
    private fn: FnInfo,
    private fold: boolean,
  ) {}

  // ── emission helpers ──
  ins(op: string, ...a: string[]): void {
    this.lines.push({ k: 'ins', op, a });
  }
  label(name: string): void {
    this.lines.push({ k: 'label', name });
  }
  newLabel(kind: string): string {
    return `@${kind}${++this.n}`;
  }
  loc(file: string, line: number, force = false): void {
    const key = `${file}:${line}`;
    if (key === this.lastLoc && !force) return;
    this.lastLoc = key;
    this.lines.push({ k: 'loc', file, line });
  }

  // ── operand stack ──
  push(): string {
    const p = this.depth++;
    if (this.depth > this.maxDepth) this.maxDepth = this.depth;
    if (p >= 6) this.ins('PUSH', regOf(p)); // spill position p-6 (same register)
    return regOf(p);
  }
  pop(): void {
    const p = --this.depth;
    if (p < 0) throw new InternalError('operand stack underflow');
    if (p >= 6) this.ins('POP', regOf(p)); // restore position p-6
  }
  top(): string {
    return regOf(this.depth - 1);
  }
  second(): string {
    return regOf(this.depth - 2);
  }

  constOf(e: Expr): number | undefined {
    if (e.cv === undefined) return undefined;
    if (this.fold) return e.cv;
    // Without folding only literal leaves are used directly.
    if (e.k === 'num' || e.k === 'char' || e.k === 'bool' || e.k === 'null' || e.k === 'sizeof') return e.cv;
    if (e.k === 'name' && e.sym?.kind === 'const') return e.cv;
    if (e.k === 'unary' && e.op === '-' && e.e.k === 'num') return e.cv;
    return undefined;
  }

  fmt(m: MemRef): string {
    let inner = m.base ?? '';
    let rest = '';
    if (m.label) rest = m.label;
    if (m.off || (!m.label && !m.base)) {
      if (rest) rest += m.off < 0 ? `-${-m.off}` : `+${m.off}`;
      else rest = m.base ? String(Math.abs(m.off)) : String(m.off & 0xffff);
    }
    if (!m.base) return `[${rest}]`;
    if (!rest) return `[${inner}]`;
    if (!m.label && m.off < 0) return `[${inner}-${rest}]`;
    inner += `+${rest}`;
    return `[${inner}]`;
  }

  // ── function ──
  genFunction(): Line[] {
    const d = this.fn.decl;
    const label = this.fn.sym.label;
    this.loc(d.file, d.line);
    this.lines.push({ k: 'cmt', text: `fn ${d.name}(${this.fn.params.map((p) => `${p.name}: ${typeStr(p.type)}`).join(', ')})${this.fn.sym.type.ret.k !== 'void' ? ' -> ' + typeStr(this.fn.sym.type.ret) : ''}` });
    for (const p of this.fn.params) this.lines.push({ k: 'cmt', text: `  ${p.name} = [FP+${p.offset}]` });
    for (const l of this.fn.locals) this.lines.push({ k: 'cmt', text: `  ${l.name.replace('$end', '의 끝값')} = [FP${l.offset}]${sizeOf(l.type) > 1 ? ` … ${sizeOf(l.type)}워드` : ''}` });
    this.label(label);
    if (d.interrupt) for (const r of REGS) this.ins('PUSH', r);
    this.ins('PUSH', 'FP');
    this.ins('MOV', 'FP', 'SP');
    if (this.fn.frameSize) this.ins('SUB', 'SP', String(this.fn.frameSize));
    this.block(d.body);
    this.loc(d.file, d.endLine, true);
    this.label('@ret');
    if (this.fn.frameSize) this.ins('MOV', 'SP', 'FP');
    this.ins('POP', 'FP');
    if (d.interrupt) {
      for (const r of [...REGS].reverse()) this.ins('POP', r);
      this.ins('IRET');
    } else this.ins('RET');
    if (this.depth !== 0) throw new InternalError(`operand stack not empty at end of ${d.name}`);
    return this.lines;
  }

  block(stmts: Stmt[]): void {
    for (const s of stmts) this.stmt(s);
  }

  stmt(s: Stmt): void {
    if (s.k !== 'block') this.loc(s.file, s.line);
    switch (s.k) {
      case 'let':
        return this.genLet(s);
      case 'const':
        return;
      case 'assign':
        return this.genAssign(s);
      case 'expr':
        return this.genCall(s.e as Extract<Expr, { k: 'call' }>, false);
      case 'block':
        return this.block(s.body);
      case 'if': {
        const c = this.constOf(s.cond);
        if (c !== undefined && this.fold) {
          if (c) this.block(s.then);
          else if (s.else) this.block(s.else);
          return;
        }
        const lEnd = this.newLabel('endif');
        const lElse = s.else ? this.newLabel('else') : lEnd;
        this.condJump(s.cond, lElse, false);
        this.block(s.then);
        if (s.else) {
          this.ins('JMP', lEnd);
          this.label(lElse);
          this.block(s.else);
        }
        this.label(lEnd);
        return;
      }
      case 'while': {
        const lTop = this.newLabel('loop');
        const lCond = this.newLabel('cond');
        const lEnd = this.newLabel('endloop');
        const c = this.constOf(s.cond);
        if (c === 1) {
          this.label(lTop);
          this.loops.push({ brk: lEnd, cont: lTop });
          this.block(s.body);
          this.loops.pop();
          this.loc(s.file, s.line, true);
          this.ins('JMP', lTop);
          this.label(lEnd);
          return;
        }
        this.ins('JMP', lCond);
        this.label(lTop);
        this.loops.push({ brk: lEnd, cont: lCond });
        this.block(s.body);
        this.loops.pop();
        this.label(lCond);
        this.loc(s.file, s.line, true);
        this.condJump(s.cond, lTop, true);
        this.label(lEnd);
        return;
      }
      case 'for':
        return this.genFor(s);
      case 'return': {
        if (s.e) {
          this.gen(s.e);
          this.pop();
        }
        this.ins('JMP', '@ret');
        return;
      }
      case 'break':
        this.ins('JMP', this.loops[this.loops.length - 1].brk);
        return;
      case 'continue':
        this.ins('JMP', this.loops[this.loops.length - 1].cont);
        return;
      case 'asm': {
        const text = (s as { resolved?: string }).resolved ?? s.text;
        for (const line of text.split('\n')) if (line.trim()) this.lines.push({ k: 'raw', text: line.trim() });
        return;
      }
    }
  }

  // ── let / assign ──
  private localRef(sym: Symbol): MemRef {
    if (sym.kind === 'local' || sym.kind === 'param') return { base: 'FP', label: null, off: sym.offset, temps: 0 };
    if (sym.kind === 'global') return { base: null, label: sym.label, off: 0, temps: 0 };
    throw new InternalError('not a variable');
  }

  private zeroFill(m: MemRef, n: number): void {
    if (n <= 6) {
      const z = this.push();
      this.ins('MOV', z, '0');
      for (let k = 0; k < n; k++) this.ins('ST', this.fmt({ ...m, off: m.off + k }), z);
      this.pop();
      return;
    }
    const a = this.push();
    const c = this.push();
    const z = this.push();
    this.addrInto(a, m);
    this.ins('MOV', c, String(n));
    this.ins('MOV', z, '0');
    const l = this.newLabel('zero');
    this.label(l);
    this.ins('ST', `[${a}]`, z);
    this.ins('ADD', a, '1');
    this.ins('SUB', c, '1');
    this.ins('JNZ', l);
    this.pop();
    this.pop();
    this.pop();
  }

  /** Load the address described by m (temps = 0) into register r. */
  private addrInto(r: string, m: MemRef): void {
    if (m.base === 'FP') {
      this.ins('MOV', r, 'FP');
      if (m.off) this.ins(m.off < 0 ? 'SUB' : 'ADD', r, String(Math.abs(m.off)));
      if (m.label) this.ins('ADD', r, m.label);
    } else if (m.base) {
      if (m.base !== r) this.ins('MOV', r, m.base);
      const o = m.label ? (m.off ? `${m.label}${m.off < 0 ? '' : '+'}${m.off}` : m.label) : m.off ? String(m.off) : '';
      if (o) this.ins('ADD', r, o);
    } else {
      this.ins('MOV', r, m.label ? (m.off ? `${m.label}${m.off < 0 ? '' : '+'}${m.off}` : m.label) : imm(m.off));
    }
  }

  private storeInit(m: MemRef, t: Type, init: Expr): void {
    if (init.k === 'arraylit' || (t.k === 'array' && init.k === 'str')) {
      const at = t as Extract<Type, { k: 'array' }>;
      const items = init.k === 'arraylit' ? init.items : null;
      const count = items ? items.length : (init as Extract<Expr, { k: 'str' }>).codes.length + 1;
      if (count < at.n) this.zeroFill(m, sizeOf(t));
      const es = sizeOf(at.of);
      if (items) items.forEach((it, i) => this.storeInit({ ...m, off: m.off + i * es }, at.of, it));
      else {
        const codes = [...(init as Extract<Expr, { k: 'str' }>).codes, 0];
        const r = this.push();
        let last = -1;
        codes.forEach((c, i) => {
          if (c === 0 && count < at.n) return; // already zero-filled
          if (c !== last) this.ins('MOV', r, imm(c));
          last = c;
          this.ins('ST', this.fmt({ ...m, off: m.off + i }), r);
        });
        this.pop();
      }
      return;
    }
    if (t.k === 'struct') {
      this.structCopy(m, init, t.info.size);
      return;
    }
    this.gen(init);
    this.ins('ST', this.fmt(m), this.top());
    this.pop();
  }

  private genLet(s: Extract<Stmt, { k: 'let' }>): void {
    const sym = s.sym!;
    const m = this.localRef(sym);
    if (!s.init) {
      this.zeroFill(m, sizeOf(sym.type));
      return;
    }
    this.storeInit(m, sym.type, s.init);
  }

  private structCopy(dst: MemRef, src: Expr, n: number): void {
    const ms = this.memRef(src);
    const t = this.push();
    for (let k = 0; k < n; k++) {
      this.ins('LD', t, this.fmt({ ...ms, off: ms.off + k }));
      this.ins('ST', this.fmt({ ...dst, off: dst.off + k }), t);
    }
    this.pop();
    if (ms.temps) this.pop();
  }

  private genAssign(s: Extract<Stmt, { k: 'assign' }>): void {
    const tt = s.target.ty!;
    if (tt.k === 'struct') {
      const md = this.memRef(s.target);
      this.structCopy(md, s.value, tt.info.size);
      if (md.temps) this.pop();
      return;
    }
    const m = this.memRef(s.target);
    if (s.op === '=') {
      this.gen(s.value);
      this.ins('ST', this.fmt(m), this.top());
      this.pop();
    } else {
      const v = this.push();
      this.ins('LD', v, this.fmt(m));
      const op = s.op.slice(0, -1);
      if (tt.k === 'ptr' && (op === '+' || op === '-')) this.scaledAdd(op, s.value, sizeOf(tt.to));
      else this.applyOp(op, s.value, (s as { opType?: Type }).opType ?? tt);
      this.ins('ST', this.fmt(m), this.top());
      this.pop();
    }
    if (m.temps) this.pop();
  }

  private genFor(s: Extract<Stmt, { k: 'for' }>): void {
    const iv = this.localRef(s.sym!);
    const unsigned = isUnsigned(s.sym!.type);
    this.gen(s.from);
    this.ins('ST', this.fmt(iv), this.top());
    this.pop();
    const endC = this.constOf(s.to);
    let endRef: MemRef | null = null;
    if (endC === undefined) {
      endRef = this.localRef(s.endSym!);
      this.gen(s.to);
      this.ins('ST', this.fmt(endRef), this.top());
      this.pop();
    }
    const lTop = this.newLabel('for');
    const lCont = this.newLabel('next');
    const lEnd = this.newLabel('endfor');
    const contOp = s.inclusive ? '<=' : '<';
    const compare = (r: string) => {
      if (endRef) {
        const t = this.push();
        this.ins('LD', t, this.fmt(endRef));
        this.ins('CMP', r, t);
        this.pop();
      } else this.ins('CMP', r, imm(endC!));
    };
    // entry test
    let r = this.push();
    this.ins('LD', r, this.fmt(iv));
    compare(r);
    this.pop();
    this.ins(JCC[NEG_OP[contOp]][unsigned ? 1 : 0], lEnd);
    this.label(lTop);
    this.loops.push({ brk: lEnd, cont: lCont });
    this.block(s.body);
    this.loops.pop();
    this.label(lCont);
    this.loc(s.file, s.line, true);
    r = this.push();
    this.ins('LD', r, this.fmt(iv));
    this.ins('ADD', r, '1');
    this.ins('ST', this.fmt(iv), r);
    compare(r);
    this.pop();
    this.ins(JCC[contOp][unsigned ? 1 : 0], lTop);
    this.label(lEnd);
  }

  // ── conditions ──
  condJump(e: Expr, target: string, sense: boolean): void {
    const c = this.constOf(e);
    if (c !== undefined) {
      if (!!c === sense) this.ins('JMP', target);
      return;
    }
    if (e.k === 'unary' && (e.op === '!' || e.op === 'not')) return this.condJump(e.e, target, !sense);
    if (e.k === 'logic') {
      const isAnd = e.op === 'and';
      if (isAnd !== sense) {
        // and/false or or/true: either side decides on its own
        this.condJump(e.l, target, sense);
        this.condJump(e.r, target, sense);
      } else {
        const skip = this.newLabel(isAnd ? 'and' : 'or');
        this.condJump(e.l, skip, !sense);
        this.condJump(e.r, target, sense);
        this.label(skip);
      }
      return;
    }
    if (e.k === 'binary' && JCC[e.op]) {
      const unsigned = !!(e as { unsigned?: boolean }).unsigned;
      this.gen(e.l);
      const rc = this.constOf(e.r);
      if (rc !== undefined) {
        if (rc === 0 && (e.op === '==' || e.op === '!=')) this.ins('TEST', this.top(), this.top());
        else this.ins('CMP', this.top(), imm(rc));
      } else {
        this.gen(e.r);
        this.ins('CMP', this.second(), this.top());
        this.pop();
      }
      this.pop();
      const eop = faultOp(e.op);
      const op = sense ? eop : NEG_OP[eop];
      this.ins(JCC[op][unsigned ? 1 : 0], target);
      return;
    }
    this.gen(e);
    this.ins('TEST', this.top(), this.top());
    this.pop();
    this.ins(sense ? 'JNZ' : 'JZ', target);
  }

  private boolValue(e: Expr): void {
    const r = this.push();
    const l = this.newLabel('bool');
    this.ins('MOV', r, '0');
    this.condJump(e, l, false);
    this.ins('MOV', r, '1');
    this.label(l);
  }

  // ── expressions ──
  gen(e: Expr): void {
    const c = this.constOf(e);
    if (c !== undefined) {
      this.ins('MOV', this.push(), imm(c));
      return;
    }
    switch (e.k) {
      case 'num':
      case 'char':
      case 'bool':
      case 'null':
      case 'sizeof':
        this.ins('MOV', this.push(), imm(e.cv ?? 0));
        return;
      case 'str':
        this.ins('MOV', this.push(), this.strLabel(e));
        return;
      case 'name': {
        const sym = e.sym!;
        if (sym.kind === 'fn') {
          this.ins('MOV', this.push(), sym.label);
          return;
        }
        if (sym.kind === 'const') {
          this.ins('MOV', this.push(), imm(sym.value));
          return;
        }
        if (sym.type.k === 'array' || sym.type.k === 'struct') return this.addrOf(e);
        this.ins('LD', this.push(), this.fmt(this.localRef(sym)));
        return;
      }
      case 'unary':
        switch (e.op) {
          case '-':
            this.gen(e.e);
            this.ins('NEG', this.top());
            return;
          case '~':
            this.gen(e.e);
            this.ins('NOT', this.top());
            return;
          case '!':
          case 'not':
            return this.boolValue(e);
          case '&':
            if (e.e.k === 'name' && e.e.sym?.kind === 'fn') return this.gen(e.e);
            return this.addrOf(e.e);
          case '*':
            return this.load(e);
        }
        return;
      case 'binary':
        return this.genBinary(e);
      case 'logic':
        return this.boolValue(e);
      case 'call':
        return this.genCall(e, true);
      case 'index':
      case 'field':
        if (e.ty!.k === 'array' || e.ty!.k === 'struct') return this.addrOf(e);
        return this.load(e);
      case 'cast': {
        this.gen(e.e);
        const from = e.e.ty!;
        const to = e.ty!;
        if (to.k === 'bool' && from.k !== 'bool') {
          const l = this.newLabel('tobool');
          const r = this.top();
          this.ins('TEST', r, r);
          this.ins('JZ', l);
          this.ins('MOV', r, '1');
          this.label(l);
        }
        return;
      }
      case 'arraylit':
        throw new InternalError('array literal in expression');
    }
  }

  strLabel(e: Extract<Expr, { k: 'str' }>): string {
    return (e as { label?: string }).label ?? '__str?';
  }

  private load(e: Expr): void {
    const m = this.memRef(e);
    if (m.temps) this.ins('LD', this.top(), this.fmt(m));
    else this.ins('LD', this.push(), this.fmt(m));
  }

  private addrOf(e: Expr): void {
    const m = this.memRef(e);
    if (m.temps) {
      const r = this.top();
      const o = m.label ? (m.off ? `${m.label}${m.off < 0 ? '' : '+'}${m.off}` : m.label) : m.off ? String(m.off) : '';
      if (o) this.ins('ADD', r, o);
      return;
    }
    this.addrInto(this.push(), m);
  }

  /** Memory reference for an lvalue (or array/struct-valued) expression. */
  memRef(e: Expr): MemRef {
    switch (e.k) {
      case 'name':
        return this.localRef(e.sym!);
      case 'unary': {
        if (e.op !== '*') break;
        const inner = e.e;
        // *(p + k) → [Rp + k*size]
        if (inner.k === 'binary' && (inner.op === '+' || inner.op === '-') && inner.l.ty?.k === 'ptr') {
          const k = this.constOf(inner.r);
          if (k !== undefined) {
            this.gen(inner.l);
            const off = s16(k) * sizeOf((inner.l.ty as Extract<Type, { k: 'ptr' }>).to);
            return { base: this.top(), label: null, off: inner.op === '+' ? off : -off, temps: 1 };
          }
        }
        this.gen(inner);
        return { base: this.top(), label: null, off: 0, temps: 1 };
      }
      case 'index': {
        const bt = e.e.ty!;
        const size = sizeOf(e.ty!);
        const k = this.constOf(e.index);
        if (bt.k === 'array') {
          const m = this.memRef(e.e);
          if (k !== undefined) return { ...m, off: m.off + s16(k) * size };
          this.gen(e.index);
          this.scale(size);
          const ri = this.top();
          if (m.temps) {
            this.ins('ADD', this.second(), ri);
            this.pop();
            return { ...m, base: this.top(), temps: 1 };
          }
          if (m.base === 'FP') this.ins('ADD', ri, 'FP');
          return { base: ri, label: m.label, off: m.off, temps: 1 };
        }
        // pointer
        this.gen(e.e);
        if (k !== undefined) return { base: this.top(), label: null, off: s16(k) * size, temps: 1 };
        this.gen(e.index);
        this.scale(size);
        this.ins('ADD', this.second(), this.top());
        this.pop();
        return { base: this.top(), label: null, off: 0, temps: 1 };
      }
      case 'field': {
        if (e.viaPtr) {
          this.gen(e.e);
          return { base: this.top(), label: null, off: e.offset!, temps: 1 };
        }
        const m = this.memRef(e.e);
        return { ...m, off: m.off + e.offset! };
      }
      case 'str': {
        return { base: null, label: this.strLabel(e), off: 0, temps: 0 };
      }
    }
    throw new InternalError(`not addressable: ${e.k}`);
  }

  /** Multiply the top register by an element size. */
  private scale(size: number): void {
    if (size !== 1) this.mulConst(this.top(), size);
  }

  private mulConst(r: string, c: number): void {
    c &= 0xffff;
    if (c === 1) return;
    if (c === 0) {
      this.ins('MOV', r, '0');
      return;
    }
    if (c === 0xffff) {
      this.ins('NEG', r);
      return;
    }
    const k = log2(c);
    if (k > 0) {
      this.ins('SHL', r, String(k));
      return;
    }
    const bits: number[] = [];
    for (let b = 15; b >= 0; b--) if (c & (1 << b)) bits.push(b);
    if (bits.length === 2) {
      const t = this.push();
      this.ins('MOV', t, r);
      this.ins('SHL', r, String(bits[0]));
      if (bits[1]) this.ins('SHL', t, String(bits[1]));
      this.ins('ADD', r, t);
      this.pop();
      return;
    }
    // 2^a - 2^b (e.g. 7, 15, 30, 60)
    const lo = Math.log2(c & -c);
    const run = (c >> lo) + 1;
    const a = log2(run);
    if (a > 0 && a + lo < 16) {
      const t = this.push();
      this.ins('MOV', t, r);
      this.ins('SHL', r, String(a + lo));
      if (lo) this.ins('SHL', t, String(lo));
      this.ins('SUB', r, t);
      this.pop();
      return;
    }
    this.ins('MUL', r, imm(c));
  }

  /** top = top ± rhs * size (pointer arithmetic). */
  private scaledAdd(op: string, rhs: Expr, size: number): void {
    const ins = op === '+' ? 'ADD' : 'SUB';
    const k = this.constOf(rhs);
    if (k !== undefined) {
      const v = (s16(k) * size) & 0xffff;
      if (v) this.ins(ins, this.top(), imm(v));
      return;
    }
    this.gen(rhs);
    this.scale(size);
    this.ins(ins, this.second(), this.top());
    this.pop();
  }

  private genBinary(e: Extract<Expr, { k: 'binary' }>): void {
    if (CGFAULT.op && CGFAULT.op.from === e.op) e = { ...e, op: faultOp(e.op) as typeof e.op };
    if (JCC[e.op]) return this.boolValue(e);
    const lt = e.l.ty!;
    const rt = e.r.ty!;
    const lp = lt.k === 'ptr' || lt.k === 'array';
    const rp = rt.k === 'ptr' || rt.k === 'array';
    if ((e.op === '+' || e.op === '-') && lp && !rp) {
      this.gen(e.l);
      return this.scaledAdd(e.op, e.r, sizeOf(lt.k === 'ptr' ? lt.to : (lt as Extract<Type, { k: 'array' }>).of));
    }
    if (e.op === '+' && rp && !lp) {
      this.gen(e.r);
      return this.scaledAdd('+', e.l, sizeOf(rt.k === 'ptr' ? rt.to : (rt as Extract<Type, { k: 'array' }>).of));
    }
    if (e.op === '-' && lp && rp) {
      this.gen(e.l);
      this.gen(e.r);
      this.ins('SUB', this.second(), this.top());
      this.pop();
      const size = sizeOf(lt.k === 'ptr' ? lt.to : (lt as Extract<Type, { k: 'array' }>).of);
      if (size > 1) {
        const k = log2(size);
        if (k > 0) this.ins('SAR', this.top(), String(k));
        else {
          this.ins('MOV', this.push(), String(size));
          this.runtimeCall('__divs');
        }
      }
      return;
    }
    this.gen(e.l);
    this.applyOp(e.op, e.r, e.ty!);
  }

  /** top = top <op> rhs, for integer (or bool bitwise) operations of type t. */
  applyOp(op: string, rhs: Expr, t: Type): void {
    op = faultOp(op);
    const r = this.top();
    const k = this.constOf(rhs);
    const unsigned = isUnsigned(t);
    const simple: Record<string, string> = { '+': 'ADD', '-': 'SUB', '&': 'AND', '|': 'OR', '^': 'XOR', '<<': 'SHL', '>>': unsigned ? 'SHR' : 'SAR', '>>>': 'SHR' };
    if (simple[op]) {
      if (k !== undefined) {
        if (k === 0 && (op === '+' || op === '-' || op === '|' || op === '^' || op.startsWith('<') || op.startsWith('>')) && this.fold) return;
        this.ins(simple[op], r, op.startsWith('<') || op.startsWith('>') ? String(k & 15) : imm(k));
        return;
      }
      this.gen(rhs);
      this.ins(simple[op], this.second(), this.top());
      this.pop();
      return;
    }
    if (op === '*') {
      if (k !== undefined && this.fold) return this.mulConst(r, k);
      if (k !== undefined) {
        this.ins('MUL', r, imm(k));
        return;
      }
      this.gen(rhs);
      this.ins('MUL', this.second(), this.top());
      this.pop();
      return;
    }
    if (op === '/' || op === '%') {
      if (k !== undefined && this.fold) {
        const sk = unsigned ? k : s16(k);
        const p = log2(Math.abs(sk));
        if (op === '/' && sk === 1) return;
        if (op === '/' && sk === -1 && !unsigned) {
          this.ins('NEG', r);
          return;
        }
        if (p > 0 && sk > 0) {
          if (unsigned) {
            this.ins(op === '/' ? 'SHR' : 'AND', r, op === '/' ? String(p) : imm(sk - 1));
            return;
          }
          // signed: round toward zero by adding (2^p - 1) to negative values first
          const t2 = this.push();
          this.ins('MOV', t2, r);
          this.ins('SAR', t2, '15');
          this.ins('SHR', t2, String(16 - p));
          if (op === '/') {
            this.ins('ADD', r, t2);
            this.ins('SAR', r, String(p));
          } else {
            this.ins('ADD', t2, r);
            this.ins('AND', t2, imm(~(sk - 1) & 0xffff));
            this.ins('SUB', r, t2);
          }
          this.pop();
          return;
        }
      }
      this.gen(rhs);
      this.runtimeCall(op === '/' ? (unsigned ? '__divu' : '__divs') : unsigned ? '__modu' : '__mods');
      return;
    }
    throw new InternalError(`operator ${op}`);
  }

  /** Call a runtime routine with the two top temporaries as arguments; result replaces them. */
  private runtimeCall(label: string): void {
    const pl = this.depth - 2;
    const rl = regOf(pl);
    const rr = regOf(pl + 1);
    const saved: string[] = [];
    for (let q = Math.max(0, this.depth - 6); q < pl; q++) saved.push(regOf(q));
    for (const s of saved) this.ins('PUSH', s);
    this.ins('PUSH', rr);
    this.ins('PUSH', rl);
    this.ins('CALL', label);
    this.ins('ADD', 'SP', '2');
    if (rl !== 'R0') this.ins('MOV', rl, 'R0');
    for (const s of [...saved].reverse()) this.ins('POP', s);
    this.pop();
  }

  genCall(e: Extract<Expr, { k: 'call' }>, want: boolean): void {
    const sym = e.callee.k === 'name' ? e.callee.sym : undefined;
    if (sym?.kind === 'fn' && sym.builtin) return this.genBuiltin(sym.builtin, e, want);
    const res = want ? this.push() : null; // may spill the oldest temporary
    const live = want ? this.depth - 1 : this.depth;
    const saved: string[] = [];
    for (let q = Math.max(0, live - (want ? 5 : 6)); q < live; q++) saved.push(regOf(q));
    for (const s of saved) this.ins('PUSH', s);
    const outer = this.depth;
    this.depth = 0;
    for (let i = e.args.length - 1; i >= 0; i--) {
      const a = e.args[i];
      this.gen(a);
      this.ins('PUSH', this.top());
      this.pop();
    }
    if (sym?.kind === 'fn') this.ins('CALL', sym.label);
    else {
      this.gen(e.callee);
      this.ins('CALL', this.top());
      this.pop();
    }
    if (e.args.length) this.ins('ADD', 'SP', String(e.args.length));
    this.depth = outer;
    if (res && res !== 'R0') this.ins('MOV', res, 'R0');
    for (const s of [...saved].reverse()) this.ins('POP', s);
  }

  private genBuiltin(name: string, e: Extract<Expr, { k: 'call' }>, want: boolean): void {
    const a = e.args;
    const noArg: Record<string, string> = { __halt: 'HALT', __wait: 'WAIT', __ei: 'EI', __di: 'DI', __brk: 'BRK', __nop: 'NOP' };
    if (noArg[name]) {
      this.ins(noArg[name]);
      if (want) this.ins('MOV', this.push(), '0');
      return;
    }
    switch (name) {
      case '__in': {
        const r = this.push();
        this.ins('IN', r, String(a[0].cv));
        if (!want) this.pop();
        return;
      }
      case '__out':
        this.gen(a[1]);
        this.ins('OUT', String(a[0].cv), this.top());
        this.pop();
        if (want) this.ins('MOV', this.push(), '0');
        return;
      case '__mfsr': {
        const r = this.push();
        this.ins('MFSR', r, SR_NAME[a[0].cv!]);
        if (!want) this.pop();
        return;
      }
      case '__mtsr':
        this.gen(a[1]);
        this.ins('MTSR', SR_NAME[a[0].cv!], this.top());
        this.pop();
        if (want) this.ins('MOV', this.push(), '0');
        return;
      case '__sp': {
        const r = this.push();
        this.ins('MOV', r, 'SP');
        if (!want) this.pop();
        return;
      }
      case '__sys': {
        const res = want ? this.push() : null;
        const live = want ? this.depth - 1 : this.depth;
        const saved: string[] = [];
        for (let q = Math.max(0, live - (want ? 5 : 6)); q < live; q++) saved.push(regOf(q));
        for (const s of saved) this.ins('PUSH', s);
        const outer = this.depth;
        this.depth = 0;
        for (let i = 3; i >= 0; i--) {
          this.gen(a[i]);
          this.ins('PUSH', this.top());
          this.pop();
        }
        this.ins('POP', 'R0');
        this.ins('POP', 'R1');
        this.ins('POP', 'R2');
        this.ins('POP', 'R3');
        this.ins('SYS');
        this.depth = outer;
        if (res && res !== 'R0') this.ins('MOV', res, 'R0');
        for (const s of [...saved].reverse()) this.ins('POP', s);
        return;
      }
    }
    throw new InternalError(`builtin ${name}`);
  }
}

// ─────────────────────────── peephole optimizer ───────────────────────────

const UNCOND = new Set(['JMP', 'RET', 'IRET', 'HALT']);
function isJump(op: string): boolean {
  return op.startsWith('J');
}

export function peephole(lines: Line[]): Line[] {
  let changed = true;
  let out = lines;
  let guard = 0;
  while (changed && guard++ < 20) {
    changed = false;
    const res: Line[] = [];
    // Map label → first instruction after it (for jump threading).
    const labelTarget = new Map<string, Line | undefined>();
    for (let i = 0; i < out.length; i++) {
      const l = out[i];
      if (l.k === 'label') {
        let j = i + 1;
        while (j < out.length && (out[j].k === 'loc' || out[j].k === 'cmt' || out[j].k === 'label')) j++;
        labelTarget.set(l.name, out[j]);
      }
    }
    const used = new Set<string>();
    for (const l of out) if (l.k === 'ins' && isJump(l.op)) used.add(l.a[0]);
    for (const l of out) if (l.k === 'raw') for (const m of l.text.matchAll(/@[A-Za-z0-9_]+/g)) used.add(m[0]);

    for (let i = 0; i < out.length; i++) {
      const l = out[i];
      if (l.k === 'ins') {
        // MOV Rn, Rn
        if (l.op === 'MOV' && l.a[0] === l.a[1]) {
          changed = true;
          continue;
        }
        // jump threading: J?? L where L: JMP M
        if (isJump(l.op) && l.a[0].startsWith('@')) {
          const t = labelTarget.get(l.a[0]);
          if (t && t.k === 'ins' && t.op === 'JMP' && t.a[0] !== l.a[0] && t.a[0].startsWith('@')) {
            res.push({ ...l, a: [t.a[0]] });
            changed = true;
            continue;
          }
        }
        // JMP to the immediately following label
        if (isJump(l.op)) {
          let j = i + 1;
          let hit = false;
          while (j < out.length && (out[j].k === 'label' || out[j].k === 'loc' || out[j].k === 'cmt')) {
            const x = out[j];
            if (x.k === 'label' && x.name === l.a[0]) hit = true;
            j++;
          }
          if (hit) {
            changed = true;
            continue;
          }
        }
        // ST [X], Rn ; LD Rm, [X]
        const prev = res[res.length - 1];
        if (l.op === 'LD' && prev && prev.k === 'ins' && prev.op === 'ST' && prev.a[0] === l.a[1]) {
          changed = true;
          if (prev.a[1] !== l.a[0]) res.push({ k: 'ins', op: 'MOV', a: [l.a[0], prev.a[1]] });
          continue;
        }
        // PUSH Rn ; POP Rn
        if (l.op === 'POP' && prev && prev.k === 'ins' && prev.op === 'PUSH') {
          res.pop();
          if (prev.a[0] !== l.a[0]) res.push({ k: 'ins', op: 'MOV', a: [l.a[0], prev.a[0]] });
          changed = true;
          continue;
        }
        res.push(l);
        // drop unreachable instructions after an unconditional transfer
        if (UNCOND.has(l.op)) {
          let j = i + 1;
          while (j < out.length && out[j].k !== 'label' && out[j].k !== 'raw') {
            if (out[j].k === 'ins') changed = true;
            else res.push(out[j]);
            j++;
          }
          i = j - 1;
        }
        continue;
      }
      if (l.k === 'label' && l.name.startsWith('@') && l.name !== '@ret' && !used.has(l.name)) {
        changed = true;
        continue;
      }
      res.push(l);
    }
    out = res;
  }
  // Drop a @ret label nobody jumps to.
  const used = new Set<string>();
  for (const l of out) if (l.k === 'ins' && isJump(l.op)) used.add(l.a[0]);
  return out.filter((l) => !(l.k === 'label' && l.name === '@ret' && !used.has('@ret')));
}

// ─────────────────────────── program output ───────────────────────────

function escapeStr(codes: number[]): string | null {
  let s = '';
  for (const c of codes) {
    if (c === 10) s += '\\n';
    else if (c === 9) s += '\\t';
    else if (c === 13) s += '\\r';
    else if (c === 34) s += '\\"';
    else if (c === 92) s += '\\\\';
    else if (c === 27) s += '\\e';
    else if (c >= 32 && c < 127) s += String.fromCharCode(c);
    else if (c < 256) s += `\\x${c.toString(16).padStart(2, '0')}`;
    else return null;
  }
  return s;
}

export function renderLines(lines: Line[]): string {
  const out: string[] = [];
  for (const l of lines) {
    switch (l.k) {
      case 'ins':
        out.push(`    ${l.op.padEnd(5)}${l.a.length ? ' ' + l.a.join(', ') : ''}${l.c ? `   ; ${l.c}` : ''}`);
        break;
      case 'label':
        out.push(`${l.name}:`);
        break;
      case 'loc':
        out.push(`.loc "${l.file}" ${l.line}`);
        break;
      case 'raw':
        out.push(`    ${l.text}`);
        break;
      case 'cmt':
        out.push(`; ${l.text}`);
        break;
    }
  }
  return out.join('\n');
}

export interface GenOutput {
  text: string;
  bssSize: number;
  functions: { name: string; lines: number; frame: number; maxDepth: number }[];
  /** Functions left out because nothing reachable from main uses them. */
  removed: string[];
}

const IDENT = /[A-Za-z_][A-Za-z0-9_]*/g;

/** Names a piece of generated code refers to (labels of functions and data). */
function refsOf(lines: Line[]): Set<string> {
  const out = new Set<string>();
  for (const l of lines) {
    if (l.k === 'ins') {
      for (const a of l.a) for (const m of a.matchAll(IDENT)) out.add(m[0]);
    } else if (l.k === 'raw') {
      const code = l.text.replace(/;.*$/, '');
      for (const m of code.matchAll(IDENT)) out.add(m[0]);
    }
  }
  return out;
}

function refsOfText(text: string): Set<string> {
  const out = new Set<string>();
  for (const line of text.split('\n')) for (const m of line.replace(/;.*$/, '').matchAll(IDENT)) out.add(m[0]);
  return out;
}

export function generate(c: Checked, opts: CodegenOptions = {}): GenOutput {
  const fold = opts.fold ?? true;
  const optimize = opts.optimize ?? true;
  // Give string literal nodes their labels.
  const strLabel = new Map<string, string>();
  for (const s of c.strings) strLabel.set(s.codes.join(','), s.label);
  const visit = (x: unknown): void => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) {
      x.forEach(visit);
      return;
    }
    const o = x as Record<string, unknown>;
    if (o.k === 'str' && Array.isArray(o.codes)) o.label = strLabel.get((o.codes as number[]).join(','));
    for (const [key, v] of Object.entries(o)) if (key !== 'sym' && key !== 'ty' && typeof v === 'object') visit(v);
  };
  c.programs.forEach((p) => visit(p.decls));

  const parts: string[] = [];
  const functions: GenOutput['functions'] = [];
  const generated = c.functions.map((f) => {
    const g = new FnGen(f, fold);
    let lines = g.genFunction();
    if (optimize) lines = peephole(lines);
    return { f, g, lines, refs: refsOf(lines) };
  });

  // Dead-code elimination: keep only what main, the interrupt handlers and
  // the asm blocks can reach (directly or through other kept code and data).
  const prune = opts.prune ?? true;
  const live = new Set<string>();
  const fnByLabel = new Map(generated.map((x) => [x.f.sym.label, x]));
  const dataRefs = new Map<string, Set<string>>();
  for (const g of c.globalVars) dataRefs.set(g.sym.label, refsOfText((g.words ?? []).join(' ')));
  for (const st of c.strings) dataRefs.set(st.label, new Set());
  const work: string[] = ['main'];
  for (const x of generated) if (x.f.decl.interrupt) work.push(x.f.sym.label);
  for (const b of c.asmBlocks) work.push(...refsOfText(b.text));
  while (work.length) {
    const name = work.pop()!;
    if (live.has(name)) continue;
    const fn = fnByLabel.get(name);
    const dr = dataRefs.get(name);
    if (!fn && !dr) continue;
    live.add(name);
    for (const r of fn ? fn.refs : dr!) if (!live.has(r)) work.push(r);
  }
  const keep = (label: string) => !prune || live.has(label);
  const removed: string[] = [];
  for (const { f, g, lines } of generated) {
    if (!keep(f.sym.label)) {
      removed.push(f.sym.name);
      continue;
    }
    parts.push(renderLines(lines));
    functions.push({ name: f.sym.name, lines: lines.filter((l) => l.k === 'ins' || l.k === 'raw').length, frame: f.frameSize, maxDepth: g.maxDepth });
  }
  for (const b of c.asmBlocks) {
    parts.push(`.loc "${b.file}" ${b.line}\n${b.text}`);
  }
  // data
  const data: string[] = ['.noloc', '; ── 전역 변수 ──'];
  const bss: string[] = [];
  let bssSize = 0;
  for (const g of c.globalVars) {
    if (!keep(g.sym.label)) continue;
    const words = g.words ?? new Array(sizeOf(g.sym.type)).fill('0');
    const allZero = words.every((w) => w === '0');
    if (allZero && words.length >= 8) {
      // Large zero-filled variables live in the BSS area after the program
      // image: they take no space in the executable file.
      bss.push(`${g.sym.label} = __end + ${bssSize}   ; ${g.sym.name}: ${typeStr(g.sym.type)} (${words.length}워드, BSS)`);
      bssSize += words.length;
      continue;
    }
    data.push(`; ${g.sym.name}: ${typeStr(g.sym.type)}`);
    if (allZero && words.length > 1) data.push(`${g.sym.label}: .space ${words.length}`);
    else {
      // trailing zeros as .space
      let end = words.length;
      while (end > 1 && words[end - 1] === '0') end--;
      const chunks: string[] = [];
      for (let i = 0; i < end; i += 16) chunks.push(words.slice(i, Math.min(end, i + 16)).join(', '));
      data.push(`${g.sym.label}: .word ${chunks[0]}`);
      for (const ch of chunks.slice(1)) data.push(`    .word ${ch}`);
      if (end < words.length) data.push(`    .space ${words.length - end}`);
    }
  }
  const strings = c.strings.filter((st) => keep(st.label));
  if (strings.length) data.push('; ── 문자열 ──');
  for (const s of strings) {
    const esc = escapeStr(s.codes);
    data.push(esc !== null ? `${s.label}: .str "${esc}"` : `${s.label}: .word ${[...s.codes, 0].join(', ')}`);
  }
  data.push('; ── BSS: 0으로 시작하는 큰 변수 (실행 파일에는 들어가지 않음) ──');
  data.push(...bss);
  data.push(`__bss_size = ${bssSize}`);
  data.push(`__bss_end = __end + ${bssSize}`);
  parts.push(data.join('\n'));
  if (removed.length) parts.unshift(`; 쓰이지 않아 빠진 함수 ${removed.length}개: ${removed.join(', ')}`);
  return { text: parts.join('\n\n'), functions, bssSize, removed };
}

export { InternalError };
