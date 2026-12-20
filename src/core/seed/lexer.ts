/**
 * SEED lexer — turns source text into tokens (Compiler stage 1: lexical analysis).
 */
export type TokKind = 'num' | 'char' | 'str' | 'ident' | 'kw' | 'op' | 'eof';

export interface Token {
  kind: TokKind;
  text: string;
  value?: number;
  /** Decoded string literal (UTF-16 code units). */
  str?: number[];
  line: number;
  col: number;
  pos: number;
  end: number;
}

export class CompileError extends Error {
  constructor(
    message: string,
    public line: number,
    public col: number,
    public file = '',
  ) {
    super(message);
  }
}

export const KEYWORDS = new Set([
  'let', 'const', 'fn', 'return', 'if', 'else', 'while', 'for', 'in', 'break', 'continue', 'struct',
  'true', 'false', 'null', 'and', 'or', 'not', 'as', 'import', 'asm', 'sizeof', 'interrupt',
]);

const OPS = [
  '>>>=', '<<=', '>>=', '>>>', '..=', '...',
  '++', '--', '==', '!=', '<=', '>=', '&&', '||', '<<', '>>', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '->', '..',
  '+', '-', '*', '/', '%', '&', '|', '^', '~', '!', '<', '>', '=', '(', ')', '[', ']', '{', '}', ',', ';', ':', '.',
];

function decodeEscape(src: string, i: number, line: number, col: number): [number, number] {
  const e = src[i];
  switch (e) {
    case 'n': return [10, i + 1];
    case 't': return [9, i + 1];
    case 'r': return [13, i + 1];
    case '0': return [0, i + 1];
    case 'e': return [27, i + 1];
    case 'b': return [8, i + 1];
    case '\\': return [92, i + 1];
    case "'": return [39, i + 1];
    case '"': return [34, i + 1];
    case 'x': {
      const h = src.slice(i + 1, i + 3);
      if (!/^[0-9a-fA-F]{2}$/.test(h)) throw new CompileError(`잘못된 \\x 이스케이프입니다`, line, col);
      return [parseInt(h, 16), i + 3];
    }
    default:
      throw new CompileError(`알 수 없는 이스케이프 문자 '\\${e ?? ''}'`, line, col);
  }
}

export function lex(src: string, file = ''): Token[] {
  const toks: Token[] = [];
  let i = 0;
  let line = 1;
  let lineStart = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === '\n') {
      i++;
      line++;
      lineStart = i;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const startLine = line;
      const startCol = i - lineStart + 1;
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') {
          line++;
          lineStart = i + 1;
        }
        i++;
      }
      if (i >= n) throw new CompileError('닫히지 않은 주석 /* … */ 입니다', startLine, startCol, file);
      i += 2;
      continue;
    }
    const col = i - lineStart + 1;
    const start = i;
    // numbers
    if (/[0-9]/.test(ch)) {
      const m = /^(0x[0-9a-fA-F_]+|0b[01_]+|[0-9][0-9_]*)/.exec(src.slice(i))!;
      const text = m[0];
      const clean = text.replace(/_/g, '');
      let value: number;
      if (/^0x/i.test(clean)) value = parseInt(clean.slice(2), 16);
      else if (/^0b/i.test(clean)) value = parseInt(clean.slice(2), 2);
      else value = parseInt(clean, 10);
      if (/[A-Za-z_]/.test(src[i + text.length] ?? '')) throw new CompileError(`잘못된 숫자 표기 '${text}${src[i + text.length]}'`, line, col, file);
      if (value > 65535) throw new CompileError(`숫자 ${value}는 16비트(최대 65535)를 넘습니다`, line, col, file);
      i += text.length;
      toks.push({ kind: 'num', text, value, line, col, pos: start, end: i });
      continue;
    }
    // identifiers / keywords
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(src[j])) j++;
      const text = src.slice(i, j);
      i = j;
      toks.push({ kind: KEYWORDS.has(text) ? 'kw' : 'ident', text, line, col, pos: start, end: i });
      continue;
    }
    // char literal
    if (ch === "'") {
      let j = i + 1;
      let value: number;
      if (src[j] === '\\') [value, j] = decodeEscape(src, j + 1, line, col);
      else {
        if (src[j] === "'" || src[j] === '\n' || j >= n) throw new CompileError('빈 문자 리터럴입니다', line, col, file);
        value = src.codePointAt(j)! & 0xffff;
        j++;
      }
      if (src[j] !== "'") throw new CompileError("문자 리터럴은 작은따옴표 하나로 닫아야 합니다 (예: 'A')", line, col, file);
      j++;
      toks.push({ kind: 'char', text: src.slice(i, j), value, line, col, pos: start, end: j });
      i = j;
      continue;
    }
    // string literal
    if (ch === '"') {
      let j = i + 1;
      const codes: number[] = [];
      while (j < n && src[j] !== '"') {
        if (src[j] === '\n') throw new CompileError('문자열이 줄바꿈 전에 닫히지 않았습니다', line, col, file);
        if (src[j] === '\\') {
          let v: number;
          [v, j] = decodeEscape(src, j + 1, line, col);
          codes.push(v);
        } else {
          codes.push(src.charCodeAt(j));
          j++;
        }
      }
      if (j >= n) throw new CompileError('닫히지 않은 문자열입니다', line, col, file);
      j++;
      toks.push({ kind: 'str', text: src.slice(i, j), str: codes, line, col, pos: start, end: j });
      i = j;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new CompileError(`알 수 없는 문자 '${ch}'`, line, col, file);
    i += op.length;
    toks.push({ kind: 'op', text: op, line, col, pos: start, end: i });
  }
  toks.push({ kind: 'eof', text: '<끝>', line, col: i - lineStart + 1, pos: i, end: i });
  return toks;
}
