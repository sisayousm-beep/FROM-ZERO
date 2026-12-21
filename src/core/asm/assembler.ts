/**
 * ZASM — the Z16 assembler.
 *
 *   ; comment                      // comment
 *   label:          @local:        (local labels belong to the last global label)
 *   NAME .equ 42    NAME = 42      .equ NAME, 42
 *   .org 0x6000     .word 1, 2, 3  .str "text"   .ascii "no NUL"   .space 16
 *   .entry main     .loc "file.sd" 12             .file "name.asm"
 *
 *   MOV R1, 10      ADD R1, R2     LD R0, [FP - 2]   ST [buf + 3], R1 (error: reg first)
 *
 * Two passes: pass 1 parses and assigns addresses (instruction sizes never
 * depend on operand values), pass 2 evaluates expressions and encodes.
 */
import {
  AMODE, enc, FN, JUMP_ALIASES, MAJOR, REG_ALIASES, SR, STACKOP, SYSOP,
} from '../isa/isa';

export interface AsmSource {
  name: string;
  text: string;
}

export interface AsmError {
  file: string;
  line: number;
  message: string;
}

export interface ListingLine {
  file: string;
  line: number;
  addr: number;
  words: number[];
  text: string;
}

export interface SourceLoc {
  file: string;
  line: number;
}

export interface AsmResult {
  ok: boolean;
  errors: AsmError[];
  /** Assembled words keyed by address. */
  memory: Map<number, number>;
  /** Contiguous image from `origin` (lowest address used) to the highest. */
  origin: number;
  image: Uint16Array;
  symbols: Map<string, number>;
  /** Names defined as labels (the rest of `symbols` are .equ constants). */
  labels: Set<string>;
  listing: ListingLine[];
  /** Address → assembly source line (first word of each instruction). */
  asmLines: Map<number, SourceLoc>;
  /** Address → high-level source line (from .loc directives). */
  srcLines: Map<number, SourceLoc>;
  entry: number | null;
  size: number;
}

/** Fault injection for the assembler (mutation testing). */
export const ASMFAULT = { swapRegFields: false };

type Operand =
  | { kind: 'reg'; reg: number }
  | { kind: 'imm'; expr: string }
  | { kind: 'mem'; base: number | null; expr: string | null; neg: boolean }
  | { kind: 'sr'; sr: number };

interface Stmt {
  file: string;
  line: number;
  text: string;
  addr: number;
  size: number;
  kind: 'instr' | 'word' | 'str' | 'space';
  mnemonic?: string;
  ops?: Operand[];
  exprs?: string[];
  str?: number[];
  scope: string;
  loc: SourceLoc | null;
}

const SR_ALIASES: Record<string, number> = { FLAGS: SR.FLAGS, USP: SR.USP, KSP: SR.KSP, CAUSE: SR.CAUSE, FADDR: SR.FADDR };

const NOOPS: Record<string, number> = {
  NOP: enc(MAJOR.SYS, 0, 0, SYSOP.NOP),
  HALT: enc(MAJOR.SYS, 0, 0, SYSOP.HALT),
  WAIT: enc(MAJOR.SYS, 0, 0, SYSOP.WAIT),
  EI: enc(MAJOR.SYS, 0, 0, SYSOP.EI),
  DI: enc(MAJOR.SYS, 0, 0, SYSOP.DI),
  SYS: enc(MAJOR.SYS, 0, 0, SYSOP.SYS),
  IRET: enc(MAJOR.SYS, 0, 0, SYSOP.IRET),
  BRK: enc(MAJOR.SYS, 0, 0, SYSOP.BRK),
  RET: enc(MAJOR.RET, 0, 0, 0),
};

const ALU2: Record<string, number> = {
  MOV: FN.MOV, ADD: FN.ADD, ADC: FN.ADC, SUB: FN.SUB, SBC: FN.SBC, AND: FN.AND, OR: FN.OR, XOR: FN.XOR,
  SHL: FN.SHL, SHR: FN.SHR, SAR: FN.SAR, CMP: FN.CMP, TEST: FN.TEST, MUL: FN.MUL,
};

export const MNEMONICS = [
  ...Object.keys(NOOPS), ...Object.keys(ALU2), 'NOT', 'NEG', 'LD', 'ST', 'PUSH', 'POP', 'CALL', 'IN', 'OUT', 'MFSR', 'MTSR',
  ...Object.keys(JUMP_ALIASES),
];

class AsmFail extends Error {}

function parseReg(s: string): number | null {
  const r = REG_ALIASES[s.trim().toUpperCase()];
  return r === undefined ? null : r;
}

/** Split an operand list on commas that are not inside quotes, brackets or parentheses. */
function splitOperands(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  let quote = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      cur += ch;
      if (ch === '\\') {
        cur += s[++i] ?? '';
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '[' || ch === '(') depth++;
    if (ch === ']' || ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim() !== '') out.push(cur.trim());
  return out;
}

/** Remove a trailing comment that is not inside quotes. */
function stripComment(line: string): string {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ';') return line.slice(0, i);
    else if (ch === '/' && line[i + 1] === '/') return line.slice(0, i);
  }
  return line;
}

export function parseStringLiteral(s: string): number[] {
  const t = s.trim();
  if (t.length < 2 || t[0] !== '"' || t[t.length - 1] !== '"') throw new AsmFail(`문자열은 큰따옴표로 감싸야 합니다: ${s}`);
  return unescape(t.slice(1, -1));
}

function unescape(body: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < body.length; i++) {
    let ch = body[i];
    if (ch === '\\') {
      const e = body[++i];
      switch (e) {
        case 'n': out.push(10); continue;
        case 't': out.push(9); continue;
        case 'r': out.push(13); continue;
        case '0': out.push(0); continue;
        case '\\': out.push(92); continue;
        case '"': out.push(34); continue;
        case "'": out.push(39); continue;
        case 'e': out.push(27); continue;
        case 'x': {
          const h = body.slice(i + 1, i + 3);
          if (!/^[0-9a-fA-F]{2}$/.test(h)) throw new AsmFail(`잘못된 \\x 이스케이프: \\x${h}`);
          out.push(parseInt(h, 16));
          i += 2;
          continue;
        }
        default:
          throw new AsmFail(`알 수 없는 이스케이프 문자: \\${e}`);
      }
    }
    ch = body[i];
    out.push(ch.codePointAt(0)! & 0xffff);
  }
  return out;
}

// ─────────────────────────── expression evaluator ───────────────────────────

type Lookup = (name: string) => number;

function evalExpr(src: string, lookup: Lookup, here: number): number {
  let i = 0;
  const s = src;
  const peek = () => {
    while (s[i] === ' ' || s[i] === '\t') i++;
    return s[i];
  };
  const fail = (msg: string): never => {
    throw new AsmFail(`${msg} (식: "${src.trim()}")`);
  };
  function primary(): number {
    const ch = peek();
    if (ch === undefined) fail('식이 비어 있습니다');
    if (ch === '(') {
      i++;
      const v = expr();
      if (peek() !== ')') fail("')'가 필요합니다");
      i++;
      return v;
    }
    if (ch === '-') { i++; return -primary(); }
    if (ch === '+') { i++; return primary(); }
    if (ch === '~') { i++; return ~primary(); }
    if (ch === '$') { i++; return here; }
    if (ch === "'") {
      const end = s.indexOf("'", i + 2 + (s[i + 1] === '\\' ? 1 : 0));
      if (end < 0) fail('문자 리터럴이 닫히지 않았습니다');
      const codes = unescape(s.slice(i + 1, end));
      if (codes.length !== 1) fail('문자 리터럴에는 한 글자만 쓸 수 있습니다');
      i = end + 1;
      return codes[0];
    }
    const m = /^(0x[0-9a-fA-F_]+|0b[01_]+|[0-9][0-9_]*|[A-Za-z_@.][A-Za-z0-9_@.]*)/.exec(s.slice(i));
    if (!m) fail(`예상하지 못한 문자 '${ch}'`);
    i += m![0].length;
    const tok = /^[0-9]/.test(m![0]) ? m![0].replace(/_/g, '') : m![0];
    if (/^0x/i.test(tok)) return parseInt(tok.slice(2), 16);
    if (/^0b/i.test(tok)) return parseInt(tok.slice(2), 2);
    if (/^[0-9]/.test(tok)) return parseInt(tok, 10);
    return lookup(m![0]);
  }
  function binary(level: number): number {
    const ops: string[][] = [['|'], ['^'], ['&'], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
    if (level >= ops.length) return primary();
    let v = binary(level + 1);
    for (;;) {
      peek();
      const op = ops[level].find((o) => s.startsWith(o, i));
      if (!op) return v;
      i += op.length;
      const r = binary(level + 1);
      switch (op) {
        case '|': v |= r; break;
        case '^': v ^= r; break;
        case '&': v &= r; break;
        case '<<': v <<= r; break;
        case '>>': v >>= r; break;
        case '+': v += r; break;
        case '-': v -= r; break;
        case '*': v = Math.imul(v, r); break;
        case '/': if (r === 0) fail('0으로 나눌 수 없습니다'); v = Math.trunc(v / r); break;
        case '%': if (r === 0) fail('0으로 나눌 수 없습니다'); v %= r; break;
      }
    }
  }
  function expr(): number {
    return binary(0);
  }
  const v = expr();
  if (peek() !== undefined) fail(`식 뒤에 알 수 없는 내용: "${s.slice(i)}"`);
  return v;
}

// ─────────────────────────────── assembler ───────────────────────────────

export function assemble(input: string | AsmSource[], opts: { origin?: number } = {}): AsmResult {
  const sources: AsmSource[] = typeof input === 'string' ? [{ name: 'main.asm', text: input }] : input;
  const errors: AsmError[] = [];
  const stmts: Stmt[] = [];
  const symbols = new Map<string, number>();
  const labels = new Set<string>();
  const equs = new Map<string, { expr: string; scope: string; file: string; line: number }>();
  let pc = opts.origin ?? 0;
  let scope = '';
  let entryExpr: { expr: string; file: string; line: number; scope: string } | null = null;
  let loc: SourceLoc | null = null;

  const qualify = (name: string, sc: string) => (name.startsWith('@') ? `${sc}${name}` : name);

  // ── pass 1 ──
  for (const src of sources) {
    let file = src.name;
    const lines = src.text.split(/\r?\n/);
    for (let ln = 0; ln < lines.length; ln++) {
      const lineNo = ln + 1;
      const raw = lines[ln];
      try {
        let text = stripComment(raw).trim();
        if (!text) continue;
        // label(s)
        for (;;) {
          const lm = /^([A-Za-z_@.][A-Za-z0-9_@.]*)\s*:(?!=)/.exec(text);
          if (!lm) break;
          const name = lm[1];
          if (!name.startsWith('@')) scope = name;
          const full = qualify(name, scope);
          if (symbols.has(full) || equs.has(full)) throw new AsmFail(`레이블 '${name}'이(가) 이미 정의되어 있습니다`);
          symbols.set(full, pc);
          labels.add(full);
          text = text.slice(lm[0].length).trim();
        }
        if (!text) continue;
        // NAME = expr  /  NAME .equ expr
        let m = /^([A-Za-z_][A-Za-z0-9_]*)\s*(?:=|\.equ\b|\bequ\b)\s*(.+)$/i.exec(text);
        if (m) {
          if (symbols.has(m[1]) || equs.has(m[1])) throw new AsmFail(`상수 '${m[1]}'이(가) 이미 정의되어 있습니다`);
          equs.set(m[1], { expr: m[2], scope, file, line: lineNo });
          continue;
        }
        const firstSpace = text.search(/\s/);
        const head = (firstSpace < 0 ? text : text.slice(0, firstSpace)).toUpperCase();
        const rest = firstSpace < 0 ? '' : text.slice(firstSpace + 1).trim();
        if (head.startsWith('.')) {
          switch (head) {
            case '.EQU': {
              const parts = splitOperands(rest);
              if (parts.length !== 2) throw new AsmFail('.equ 형식: .equ 이름, 값');
              if (symbols.has(parts[0]) || equs.has(parts[0])) throw new AsmFail(`상수 '${parts[0]}'이(가) 이미 정의되어 있습니다`);
              equs.set(parts[0], { expr: parts[1], scope, file, line: lineNo });
              break;
            }
            case '.ORG': {
              pc = evalNow(rest) & 0xffff;
              break;
            }
            case '.WORD':
            case '.DW': {
              const exprs = splitOperands(rest);
              if (!exprs.length) throw new AsmFail('.word 뒤에 값이 필요합니다');
              stmts.push({ file, line: lineNo, text: raw, addr: pc, size: exprs.length, kind: 'word', exprs, scope, loc });
              pc += exprs.length;
              break;
            }
            case '.STR':
            case '.STRING':
            case '.ASCIZ':
            case '.ASCII': {
              const codes = parseStringLiteral(rest);
              if (head !== '.ASCII') codes.push(0);
              stmts.push({ file, line: lineNo, text: raw, addr: pc, size: codes.length, kind: 'str', str: codes, scope, loc });
              pc += codes.length;
              break;
            }
            case '.SPACE':
            case '.ZERO':
            case '.RES': {
              const parts = splitOperands(rest);
              const n = evalNow(parts[0]);
              if (n < 0 || n > 65536) throw new AsmFail(`.space 크기가 잘못되었습니다: ${n}`);
              stmts.push({ file, line: lineNo, text: raw, addr: pc, size: n, kind: 'space', exprs: parts.slice(1), scope, loc });
              pc += n;
              break;
            }
            case '.ENTRY':
              entryExpr = { expr: rest, file, line: lineNo, scope };
              break;
            case '.LOC': {
              const lm2 = /^"([^"]*)"\s+(\d+)$/.exec(rest);
              if (!lm2) throw new AsmFail('.loc 형식: .loc "파일" 줄번호');
              loc = { file: lm2[1], line: parseInt(lm2[2], 10) };
              break;
            }
            case '.NOLOC':
              loc = null;
              break;
            case '.FILE':
              file = rest.replace(/^"|"$/g, '');
              break;
            default:
              throw new AsmFail(`알 수 없는 지시어 '${head.toLowerCase()}'`);
          }
          continue;
        }
        // instruction
        const ops = splitOperands(rest).map((o) => parseOperand(o));
        const size = instrSize(head, ops);
        stmts.push({ file, line: lineNo, text: raw, addr: pc, size, kind: 'instr', mnemonic: head, ops, scope, loc });
        pc += size;
      } catch (e) {
        if (e instanceof AsmFail) errors.push({ file, line: lineNo, message: e.message });
        else throw e;
      }
      if (pc > 0x10000) {
        errors.push({ file, line: lineNo, message: '프로그램이 메모리(65,536 워드)를 넘었습니다' });
        pc &= 0xffff;
      }
    }
  }

  function evalNow(expr: string): number {
    return evalExpr(expr, (name) => lookupSym(name, scope, new Set()), pc);
  }

  function lookupSym(name: string, sc: string, seen: Set<string>): number {
    const full = qualify(name, sc);
    if (symbols.has(full)) return symbols.get(full)!;
    const eq = equs.get(full) ?? equs.get(name);
    if (eq) {
      if (seen.has(name)) throw new AsmFail(`상수 '${name}'의 정의가 자기 자신을 참조합니다`);
      seen.add(name);
      const v = evalExpr(eq.expr, (n) => lookupSym(n, eq.scope, seen), 0);
      seen.delete(name);
      return v;
    }
    const upper = name.toUpperCase();
    if (REG_ALIASES[upper] !== undefined) throw new AsmFail(`이 자리에는 레지스터 '${name}'을(를) 쓸 수 없습니다`);
    throw new AsmFail(`정의되지 않은 이름 '${name}'`);
  }

  function parseOperand(o: string): Operand {
    const t = o.trim();
    if (!t) throw new AsmFail('빈 피연산자가 있습니다');
    const reg = parseReg(t);
    if (reg !== null) return { kind: 'reg', reg };
    const sr = SR_ALIASES[t.toUpperCase()];
    if (sr !== undefined) return { kind: 'sr', sr };
    if (t.startsWith('[')) {
      if (!t.endsWith(']')) throw new AsmFail(`']'가 없습니다: ${t}`);
      const inner = t.slice(1, -1).trim();
      const mm = /^([A-Za-z][A-Za-z0-9]*)\s*([+-])\s*(.+)$/.exec(inner);
      if (mm && parseReg(mm[1]) !== null) return { kind: 'mem', base: parseReg(mm[1]), expr: mm[3], neg: mm[2] === '-' };
      const r2 = parseReg(inner);
      if (r2 !== null) return { kind: 'mem', base: r2, expr: null, neg: false };
      return { kind: 'mem', base: null, expr: inner, neg: false };
    }
    return { kind: 'imm', expr: t.startsWith('#') ? t.slice(1) : t };
  }

  function instrSize(mn: string, ops: Operand[]): number {
    if (mn in NOOPS) return 1;
    if (mn in ALU2) return ops[1]?.kind === 'imm' ? 2 : 1;
    if (mn === 'NOT' || mn === 'NEG' || mn === 'PUSH' || mn === 'POP' || mn === 'IN' || mn === 'OUT' || mn === 'MFSR' || mn === 'MTSR') return 1;
    if (mn === 'LD') return ops[1]?.kind === 'mem' && ops[1].expr === null ? 1 : 2;
    if (mn === 'ST') return ops[0]?.kind === 'mem' && ops[0].expr === null ? 1 : 2;
    if (mn === 'CALL' || JUMP_ALIASES[mn] !== undefined) return ops[0]?.kind === 'reg' ? 1 : 2;
    const guess = MNEMONICS.find((x) => levenshtein(x, mn) <= 1);
    throw new AsmFail(`알 수 없는 명령어 '${mn}'${guess ? ` (혹시 '${guess}'?)` : ''}`);
  }

  // ── pass 2 ──
  const memory = new Map<number, number>();
  const listing: ListingLine[] = [];
  const asmLines = new Map<number, SourceLoc>();
  const srcLines = new Map<number, SourceLoc>();
  for (const st of stmts) {
    try {
      const ev = (e: string, here = st.addr) => evalExpr(e, (n) => lookupSym(n, st.scope, new Set()), here);
      let words: number[] = [];
      if (st.kind === 'word') words = st.exprs!.map((e, k) => ev(e, st.addr + k) & 0xffff);
      else if (st.kind === 'str') words = st.str!.slice();
      else if (st.kind === 'space') {
        const fill = st.exprs && st.exprs.length ? ev(st.exprs[0]) & 0xffff : 0;
        words = new Array(st.size).fill(fill);
      } else words = encodeInstr(st, ev);
      if (words.length !== st.size) throw new AsmFail('내부 오류: 명령어 크기 불일치');
      words.forEach((w, k) => {
        const a = (st.addr + k) & 0xffff;
        if (memory.has(a)) throw new AsmFail(`주소 0x${a.toString(16)}에 두 번 쓰려고 합니다 (.org가 겹침)`);
        memory.set(a, w & 0xffff);
      });
      listing.push({ file: st.file, line: st.line, addr: st.addr, words, text: st.text });
      if (st.kind === 'instr') {
        asmLines.set(st.addr, { file: st.file, line: st.line });
        if (st.loc) srcLines.set(st.addr, st.loc);
      }
    } catch (e) {
      if (e instanceof AsmFail) errors.push({ file: st.file, line: st.line, message: e.message });
      else throw e;
    }
  }

  let entry: number | null = null;
  if (entryExpr) {
    try {
      entry = evalExpr(entryExpr.expr, (n) => lookupSym(n, entryExpr!.scope, new Set()), 0) & 0xffff;
    } catch (e) {
      if (e instanceof AsmFail) errors.push({ file: entryExpr.file, line: entryExpr.line, message: e.message });
      else throw e;
    }
  }

  let lo = 0x10000;
  let hi = -1;
  for (const a of memory.keys()) {
    if (a < lo) lo = a;
    if (a > hi) hi = a;
  }
  if (hi < 0) lo = hi = opts.origin ?? 0;
  const image = new Uint16Array(hi >= lo && memory.size ? hi - lo + 1 : 0);
  for (const [a, w] of memory) image[a - lo] = w;

  // Resolve equ constants into the symbol table for display.
  for (const [k] of equs) {
    try {
      symbols.set(k, lookupSym(k, '', new Set()));
    } catch {
      /* reported where used */
    }
  }
  return {
    ok: errors.length === 0,
    errors,
    memory,
    origin: memory.size ? lo : opts.origin ?? 0,
    image,
    symbols,
    labels,
    listing,
    asmLines,
    srcLines,
    entry,
    size: memory.size,
  };

  function encodeInstr(st: Stmt, ev: (e: string) => number): number[] {
    const mn = st.mnemonic!;
    const ops = st.ops!;
    const need = (n: number) => {
      if (ops.length !== n) throw new AsmFail(`${mn}에는 피연산자가 ${n}개 필요합니다 (현재 ${ops.length}개)`);
    };
    const asReg = (o: Operand, what: string): number => {
      if (o.kind !== 'reg') throw new AsmFail(`${mn}의 ${what}에는 레지스터(R0–R7, SP, FP)가 와야 합니다`);
      return o.reg;
    };
    const imm16 = (e: string): number => {
      const v = ev(e);
      if (v < -32768 || v > 65535) throw new AsmFail(`값 ${v}은(는) 16비트 범위(-32768…65535)를 벗어납니다`);
      return v & 0xffff;
    };
    const E = (major: number, rd: number, rs: number, minor: number) =>
      ASMFAULT.swapRegFields ? enc(major, rs, rd, minor) : enc(major, rd, rs, minor);

    if (mn in NOOPS) {
      need(0);
      return [NOOPS[mn]];
    }
    if (mn in ALU2) {
      need(2);
      const rd = asReg(ops[0], '첫 번째 피연산자');
      const fn = ALU2[mn];
      if (ops[1].kind === 'reg') return [E(MAJOR.ALU, rd, ops[1].reg, fn)];
      if (ops[1].kind === 'imm') return [E(MAJOR.ALUI, rd, 0, fn), imm16(ops[1].expr)];
      throw new AsmFail(`${mn}의 두 번째 피연산자는 레지스터나 값이어야 합니다 (메모리는 LD로 읽으세요)`);
    }
    if (mn === 'NOT' || mn === 'NEG') {
      need(1);
      return [E(MAJOR.ALU, asReg(ops[0], '피연산자'), 0, mn === 'NOT' ? FN.NOT : FN.NEG)];
    }
    if (mn === 'LD' || mn === 'ST') {
      need(2);
      const [regOp, memOp] = mn === 'LD' ? [ops[0], ops[1]] : [ops[1], ops[0]];
      const r = asReg(regOp, mn === 'LD' ? '대상' : '저장할 값');
      if (memOp.kind !== 'mem') throw new AsmFail(`${mn}의 메모리 피연산자는 [주소] 형태여야 합니다`);
      const major = mn === 'LD' ? MAJOR.LD : MAJOR.ST;
      if (memOp.base !== null && memOp.expr === null) return [E(major, r, memOp.base, AMODE.REG)];
      if (memOp.base !== null) {
        const off = ev(memOp.expr!);
        return [E(major, r, memOp.base, AMODE.REGOFF), (memOp.neg ? -off : off) & 0xffff];
      }
      return [E(major, r, 0, AMODE.ABS), imm16(memOp.expr!)];
    }
    if (mn === 'PUSH' || mn === 'POP') {
      need(1);
      return [E(MAJOR.STACK, asReg(ops[0], '피연산자'), 0, mn === 'PUSH' ? STACKOP.PUSH : STACKOP.POP)];
    }
    if (mn === 'CALL' || JUMP_ALIASES[mn] !== undefined) {
      need(1);
      const isCall = mn === 'CALL';
      const cond = isCall ? 0 : JUMP_ALIASES[mn];
      const major = isCall ? MAJOR.CALL : MAJOR.JMP;
      if (ops[0].kind === 'reg') return [E(major, ops[0].reg, 0, 16 | cond)];
      if (ops[0].kind === 'imm') return [E(major, 0, 0, cond), imm16(ops[0].expr)];
      throw new AsmFail(`${mn}의 목적지는 레이블, 주소 또는 레지스터여야 합니다`);
    }
    if (mn === 'IN' || mn === 'OUT') {
      need(2);
      const [regOp, portOp] = mn === 'IN' ? [ops[0], ops[1]] : [ops[1], ops[0]];
      const r = asReg(regOp, '레지스터');
      if (portOp.kind !== 'imm') throw new AsmFail(`${mn}의 포트 번호는 상수여야 합니다`);
      const port = ev(portOp.expr);
      if (port < 0 || port > 63) throw new AsmFail(`포트 번호 ${port}은(는) 0–63 범위여야 합니다`);
      return [E(mn === 'IN' ? MAJOR.IN : MAJOR.OUT, r, 0, port)];
    }
    if (mn === 'MFSR' || mn === 'MTSR') {
      need(2);
      const [regOp, srOp] = mn === 'MFSR' ? [ops[0], ops[1]] : [ops[1], ops[0]];
      const r = asReg(regOp, '레지스터');
      if (srOp.kind !== 'sr') throw new AsmFail(`${mn}에는 특수 레지스터(FLAGS, USP, KSP, CAUSE, FADDR)가 필요합니다`);
      return [E(mn === 'MFSR' ? MAJOR.MFSR : MAJOR.MTSR, r, 0, srOp.sr)];
    }
    throw new AsmFail(`알 수 없는 명령어 '${mn}'`);
  }
}

function levenshtein(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
