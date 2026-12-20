/**
 * SEED parser — recursive descent with precedence climbing (Compiler stage 2:
 * syntax analysis). Produces the AST defined in ast.ts.
 *
 * Operator precedence, loosest first:
 *   or ||   and &&   not   == != < <= > >=   |   ^   &   << >> >>>   + -   * / %   as   unary(- ~ ! & *)   postfix(() [] .)
 * Bitwise operators bind tighter than comparisons (unlike C), so
 * `x & 1 == 0` means `(x & 1) == 0`.
 */
import type { Decl, Expr, Param, Program, Span, Stmt, TypeNode } from './ast';
import { CompileError, type Token } from './lexer';

const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=', '>>>=']);
const CMP_OPS = new Set(['==', '!=', '<', '<=', '>', '>=']);

export function parse(tokens: Token[], file: string): Program {
  let i = 0;
  const peek = (o = 0) => tokens[Math.min(i + o, tokens.length - 1)];
  const next = () => tokens[i++ < tokens.length - 1 ? i - 1 : tokens.length - 1];
  const fail = (msg: string, t: Token = peek()): never => {
    throw new CompileError(msg, t.line, t.col, file);
  };
  const is = (text: string, o = 0) => {
    const t = peek(o);
    return (t.kind === 'op' || t.kind === 'kw') && t.text === text;
  };
  const accept = (text: string) => {
    if (is(text)) {
      i++;
      return true;
    }
    return false;
  };
  const describe = (t: Token) => (t.kind === 'eof' ? '파일의 끝' : `'${t.text}'`);
  const expect = (text: string, what?: string): Token => {
    if (is(text)) return next();
    const t = peek();
    if (text === ';') {
      // Point at the end of the previous token: that is where the ';' is missing.
      const prev = tokens[i - 1];
      if (prev) throw new CompileError(`';'가 필요합니다 (문장 끝에 세미콜론을 붙이세요)`, prev.line, prev.col + prev.text.length, file);
    }
    return fail(`${what ?? `'${text}'`}이(가) 필요하지만 ${describe(t)}이(가) 있습니다`, t);
  };
  const ident = (what: string): Token => {
    const t = peek();
    if (t.kind === 'ident') return next();
    if (t.kind === 'kw') fail(`'${t.text}'은(는) 예약어라서 ${what}(으)로 쓸 수 없습니다`, t);
    return fail(`${what}이(가) 필요하지만 ${describe(t)}이(가) 있습니다`, t);
  };
  const span = (t: Token): Span => ({ file, line: t.line, col: t.col, pos: t.pos, end: t.end });
  const close = <T extends Span>(node: T): T => {
    node.end = tokens[i - 1]?.end ?? node.end;
    return node;
  };

  // ── types ──
  function type(): TypeNode {
    const t = peek();
    if (accept('*')) return close({ k: 'tptr', to: type(), ...span(t) });
    if (accept('[')) {
      const of = type();
      expect(';', "배열 타입의 ';' (예: [int; 10])");
      const size = expr();
      expect(']');
      return close({ k: 'tarray', of, size, ...span(t) });
    }
    if (accept('fn')) {
      expect('(');
      const params: TypeNode[] = [];
      if (!is(')')) {
        do params.push(type());
        while (accept(','));
      }
      expect(')');
      const ret = accept('->') ? type() : null;
      return close({ k: 'tfn', params, ret, ...span(t) });
    }
    if (t.kind === 'ident') {
      next();
      return close({ k: 'tname', name: t.text, ...span(t) });
    }
    return fail(`타입이 필요하지만 ${describe(t)}이(가) 있습니다 (예: int, bool, char, *int, [int; 8])`, t);
  }

  // ── expressions ──
  function expr(): Expr {
    return orExpr();
  }
  function orExpr(): Expr {
    let l = andExpr();
    while (is('or') || is('||')) {
      const t = next();
      const r = andExpr();
      l = close({ k: 'logic', op: 'or', l, r, ...span(t), pos: l.pos, line: l.line, col: l.col });
    }
    return l;
  }
  function andExpr(): Expr {
    let l = notExpr();
    while (is('and') || is('&&')) {
      const t = next();
      const r = notExpr();
      l = close({ k: 'logic', op: 'and', l, r, ...span(t), pos: l.pos, line: l.line, col: l.col });
    }
    return l;
  }
  function notExpr(): Expr {
    const t = peek();
    if (accept('not')) return close({ k: 'unary', op: 'not', e: notExpr(), ...span(t) });
    return cmpExpr();
  }
  function cmpExpr(): Expr {
    const l = binary(0);
    if (peek().kind === 'op' && CMP_OPS.has(peek().text)) {
      const t = next();
      const r = binary(0);
      const node = close({ k: 'binary', op: t.text, l, r, ...span(t), pos: l.pos, line: l.line, col: l.col } as Expr);
      if (peek().kind === 'op' && CMP_OPS.has(peek().text))
        fail(`비교 연산자는 이어 쓸 수 없습니다 (a < b < c 대신 a < b and b < c)`);
      return node;
    }
    return l;
  }
  const LEVELS = [['|'], ['^'], ['&'], ['<<', '>>', '>>>'], ['+', '-'], ['*', '/', '%']];
  function binary(level: number): Expr {
    if (level >= LEVELS.length) return castExpr();
    let l = binary(level + 1);
    for (;;) {
      const t = peek();
      if (t.kind !== 'op' || !LEVELS[level].includes(t.text)) return l;
      next();
      const r = binary(level + 1);
      l = close({ k: 'binary', op: t.text, l, r, ...span(t), pos: l.pos, line: l.line, col: l.col } as Expr);
    }
  }
  function castExpr(): Expr {
    let e = unary();
    while (is('as')) {
      next();
      const to = type();
      e = close({ k: 'cast', e, to, file, line: e.line, col: e.col, pos: e.pos, end: e.end });
    }
    return e;
  }
  function unary(): Expr {
    const t = peek();
    if (t.kind === 'op') {
      if (t.text === '++' || t.text === '--')
        fail(`SEED에는 ${t.text} 연산자가 없습니다. 대신 x ${t.text[0]}= 1; 을 쓰세요`);
      if (t.text === '-' || t.text === '~' || t.text === '!' || t.text === '&' || t.text === '*') {
        next();
        const e = unary();
        return close({ k: 'unary', op: t.text as '-', e, ...span(t) });
      }
    }
    return postfix(primary());
  }
  function postfix(e: Expr): Expr {
    for (;;) {
      const t = peek();
      if (accept('(')) {
        const args: Expr[] = [];
        if (!is(')')) {
          do args.push(expr());
          while (accept(','));
        }
        expect(')', "함수 호출을 닫는 ')'");
        e = close({ k: 'call', callee: e, args, file, line: e.line, col: e.col, pos: e.pos, end: e.end });
      } else if (accept('[')) {
        const index = expr();
        expect(']', "배열 인덱스를 닫는 ']'");
        e = close({ k: 'index', e, index, file, line: e.line, col: e.col, pos: e.pos, end: e.end });
      } else if (is('.') || is('->')) {
        next();
        const name = ident('필드 이름');
        e = close({ k: 'field', e, name: name.text, file, line: e.line, col: e.col, pos: e.pos, end: e.end });
      } else if (is('++') || is('--')) {
        return fail(`SEED에는 ${t.text} 연산자가 없습니다. 대신 x ${t.text[0]}= 1; 을 쓰세요`);
      } else return e;
    }
  }
  function primary(): Expr {
    const t = peek();
    switch (t.kind) {
      case 'num':
        next();
        return close({ k: 'num', value: t.value!, ...span(t) });
      case 'char':
        next();
        return close({ k: 'char', value: t.value!, ...span(t) });
      case 'str':
        next();
        return close({ k: 'str', codes: t.str!, ...span(t) });
      case 'ident':
        next();
        return close({ k: 'name', name: t.text, ...span(t) });
      case 'kw':
        if (t.text === 'true' || t.text === 'false') {
          next();
          return close({ k: 'bool', value: t.text === 'true', ...span(t) });
        }
        if (t.text === 'null') {
          next();
          return close({ k: 'null', ...span(t) });
        }
        if (t.text === 'sizeof') {
          next();
          expect('(');
          const ty = type();
          expect(')');
          return close({ k: 'sizeof', t: ty, ...span(t) });
        }
        break;
      case 'op':
        if (t.text === '(') {
          next();
          const e = expr();
          expect(')', "닫는 괄호 ')'");
          return e;
        }
        if (t.text === '[') return fail('배열 리터럴 [ … ]은 let 선언의 초기값으로만 쓸 수 있습니다');
        break;
    }
    return fail(`식(값)이 필요하지만 ${describe(t)}이(가) 있습니다`, t);
  }
  /** Initializer: an expression, or an array literal (possibly nested). */
  function init(): Expr {
    const t = peek();
    if (accept('[')) {
      const items: Expr[] = [];
      if (!is(']')) {
        do {
          if (is(']')) break; // trailing comma
          items.push(init());
        } while (accept(','));
      }
      expect(']', "배열 리터럴을 닫는 ']'");
      return close({ k: 'arraylit', items, ...span(t) });
    }
    return expr();
  }

  // ── statements ──
  function block(): Stmt[] {
    expect('{', "'{' (블록은 중괄호로 감싸야 합니다)");
    const body: Stmt[] = [];
    while (!is('}')) {
      if (peek().kind === 'eof') fail("블록을 닫는 '}'가 없습니다");
      body.push(stmt());
    }
    expect('}');
    return body;
  }
  function letStmt(t: Token): Stmt {
    const name = ident('변수 이름');
    const ty = accept(':') ? type() : null;
    const value = accept('=') ? init() : null;
    if (!ty && !value) fail(`변수 '${name.text}'에는 타입이나 초기값이 필요합니다 (예: let ${name.text}: int; 또는 let ${name.text} = 0;)`, name);
    expect(';');
    return close({ k: 'let', name: name.text, type: ty, init: value, ...span(t) });
  }
  function stmt(): Stmt {
    const t = peek();
    if (t.kind === 'kw') {
      switch (t.text) {
        case 'let':
          next();
          return letStmt(t);
        case 'const': {
          next();
          const name = ident('상수 이름');
          const ty = accept(':') ? type() : null;
          expect('=', "상수의 값 '='");
          const value = expr();
          expect(';');
          return close({ k: 'const', name: name.text, type: ty, value, ...span(t) });
        }
        case 'if':
          next();
          return ifStmt(t);
        case 'while': {
          next();
          const cond = expr();
          const body = block();
          return close({ k: 'while', cond, body, ...span(t) });
        }
        case 'for': {
          next();
          const name = ident('반복 변수 이름');
          expect('in', "'in' (예: for i in 0..10)");
          const from = expr();
          let inclusive = false;
          if (accept('..=')) inclusive = true;
          else expect('..', "범위 연산자 '..' (예: 0..10)");
          const to = expr();
          const body = block();
          return close({ k: 'for', name: name.text, from, to, inclusive, body, ...span(t) });
        }
        case 'return': {
          next();
          const e = is(';') ? null : expr();
          expect(';');
          return close({ k: 'return', e, ...span(t) });
        }
        case 'break':
        case 'continue':
          next();
          expect(';');
          return close({ k: t.text as 'break', ...span(t) });
        case 'asm': {
          next();
          const text = asmText();
          accept(';');
          return close({ k: 'asm', text, ...span(t) });
        }
        case 'fn':
          return fail('함수 안에 함수를 정의할 수 없습니다');
        case 'else':
          return fail("'else' 앞에 'if'가 없습니다");
      }
    }
    if (is('{')) {
      const body = block();
      return close({ k: 'block', body, ...span(t) });
    }
    const e = expr();
    const op = peek();
    if (op.kind === 'op' && ASSIGN_OPS.has(op.text)) {
      next();
      const value = expr();
      expect(';');
      return close({ k: 'assign', op: op.text, target: e, value, ...span(t) });
    }
    expect(';');
    return close({ k: 'expr', e, ...span(t) });
  }
  function ifStmt(t: Token): Stmt {
    const cond = expr();
    const then = block();
    let els: Stmt[] | null = null;
    if (accept('else')) {
      const et = peek();
      if (accept('if')) els = [ifStmt(et)];
      else els = block();
    }
    return close({ k: 'if', cond, then, else: els, ...span(t) });
  }
  function asmText(): string {
    // asm "..." | asm { "..." "..." }
    if (accept('{')) {
      const parts: string[] = [];
      while (!is('}')) {
        const s = peek();
        if (s.kind !== 'str') fail('asm { } 안에는 문자열만 쓸 수 있습니다');
        next();
        parts.push(String.fromCharCode(...s.str!));
      }
      expect('}');
      return parts.join('\n');
    }
    const s = peek();
    if (s.kind !== 'str') fail('asm 뒤에는 어셈블리 문자열이 와야 합니다 (예: asm "NOP";)');
    next();
    return String.fromCharCode(...s.str!);
  }

  // ── declarations ──
  function params(): Param[] {
    const out: Param[] = [];
    expect('(');
    if (!is(')')) {
      do {
        const n = ident('매개변수 이름');
        expect(':', `매개변수 '${n.text}'의 타입 (예: ${n.text}: int)`);
        const ty = type();
        out.push({ name: n.text, type: ty, span: { ...span(n), end: ty.end } });
      } while (accept(','));
    }
    expect(')', "매개변수 목록을 닫는 ')'");
    return out;
  }
  function decl(): Decl {
    const t = peek();
    if (t.kind === 'kw') {
      switch (t.text) {
        case 'import': {
          next();
          const p = peek();
          let path: string;
          if (p.kind === 'str') path = String.fromCharCode(...p.str!);
          else if (p.kind === 'ident') path = p.text;
          else return fail('import 뒤에는 모듈 이름이 와야 합니다 (예: import std;)');
          next();
          expect(';');
          return close({ k: 'import', path, ...span(t) });
        }
        case 'const': {
          next();
          const name = ident('상수 이름');
          const ty = accept(':') ? type() : null;
          expect('=', "상수의 값 '='");
          const value = expr();
          expect(';');
          return close({ k: 'const', name: name.text, type: ty, value, ...span(t) });
        }
        case 'let': {
          next();
          const s = letStmt(t) as Extract<Stmt, { k: 'let' }>;
          return { k: 'global', name: s.name, type: s.type, init: s.init, file, line: s.line, col: s.col, pos: s.pos, end: s.end };
        }
        case 'struct': {
          next();
          const name = ident('구조체 이름');
          expect('{');
          const fields: Param[] = [];
          while (!is('}')) {
            const f = ident('필드 이름');
            expect(':', `필드 '${f.text}'의 타입`);
            const ty = type();
            fields.push({ name: f.text, type: ty, span: { ...span(f), end: ty.end } });
            if (!accept(',') && !accept(';') && !is('}')) expect(',', "필드 사이의 ','");
          }
          expect('}');
          return close({ k: 'struct', name: name.text, fields, ...span(t) });
        }
        case 'interrupt':
        case 'fn': {
          next();
          const interrupt = t.text === 'interrupt';
          if (interrupt) expect('fn', "'interrupt' 뒤에 'fn'");
          const name = ident('함수 이름');
          const ps = params();
          const ret = accept('->') ? type() : null;
          const body = block();
          const last = tokens[i - 1];
          return close({ k: 'fn', name: name.text, params: ps, ret, body, interrupt, endLine: last.line, ...span(t) });
        }
        case 'asm': {
          next();
          const text = asmText();
          accept(';');
          return close({ k: 'asm', text, ...span(t) });
        }
      }
    }
    if (t.kind === 'ident' && (is('(', 1) || is('=', 1)))
      return fail(`최상위에는 선언(fn, let, const, struct, import)만 올 수 있습니다. 실행할 코드는 fn main() { … } 안에 넣으세요`, t);
    return fail(`선언(fn, let, const, struct, import)이 필요하지만 ${describe(t)}이(가) 있습니다`, t);
  }

  const decls: Decl[] = [];
  while (peek().kind !== 'eof') decls.push(decl());
  return { file, decls };
}
