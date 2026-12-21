/**
 * SEED compiler tests: every program here is compiled to ZASM, assembled to
 * Z16 machine code and executed on the emulated CPU. Results are read back
 * from the serial port (where `print` also writes).
 */
import { describe, expect, test } from 'vitest';
import { lex } from '../src/core/seed/lexer';
import { parse } from '../src/core/seed/parser';
import { compile } from '../src/core/seed/compiler';
import { diffMachines } from './helpers';
import { buildOrThrow, compileErrors, loadBuild, runSeed } from './seed-helpers';
import { FastCPU } from '../src/core/cpu/fast';
import { MicroCPU } from '../src/core/cpu/micro';
import { gateAlu } from './helpers';

const s16 = (v: number) => ((v & 0xffff) ^ 0x8000) - 0x8000;
const u16 = (v: number) => v & 0xffff;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s;
  };
}

describe('lexer and parser', () => {
  test('tokens carry kinds, values and positions', () => {
    const t = lex("let x = 0x1F + 'A'; // c\n\"hi\\n\"");
    expect(t.map((x) => x.kind)).toEqual(['kw', 'ident', 'op', 'num', 'op', 'char', 'op', 'str', 'eof']);
    expect(t[3].value).toBe(31);
    expect(t[5].value).toBe(65);
    expect(t[7].str).toEqual([104, 105, 10]);
    expect(t[7].line).toBe(2);
  });

  test('precedence: bitwise binds tighter than comparison, and/or loosest', () => {
    const p = parse(lex('fn main() { let b = x & 1 == 0 or y < 2 and not z; }'), 't.sd');
    const fn = p.decls[0] as Extract<(typeof p.decls)[0], { k: 'fn' }>;
    const init = (fn.body[0] as { init: any }).init;
    expect(init.k).toBe('logic');
    expect(init.op).toBe('or');
    expect(init.l.k).toBe('binary');
    expect(init.l.op).toBe('==');
    expect(init.l.l.op).toBe('&');
    expect(init.r.op).toBe('and');
    expect(init.r.r.op).toBe('not');
  });

  test('syntax errors point at the right place with Korean messages', () => {
    const cases: [string, number, RegExp][] = [
      ['fn main() {\n  let x = 1\n  let y = 2;\n}', 2, /';'가 필요합니다/],
      ['fn main() {\n  x++;\n}', 2, /\+\+ 연산자가 없습니다/],
      ['fn main() {\n  if x > 1 { }\n  else { }\n  else { }\n}', 4, /'else' 앞에 'if'가 없습니다/],
      ['fn main() {\n  let s = "abc\n}', 2, /문자열이 줄바꿈 전에 닫히지 않았습니다/],
      ['fn main() {\n  return 1 < 2 < 3;\n}', 2, /비교 연산자는 이어 쓸 수 없습니다/],
      ['x = 5;', 1, /fn main\(\)/],
      ['fn main() { let let = 1; }', 1, /예약어/],
      ['fn main() {\n  let x = 99999;\n}', 2, /16비트/],
    ];
    for (const [src, line, re] of cases) {
      const errs = compileErrors(src);
      expect(errs.length, src).toBeGreaterThan(0);
      expect(errs[0].message, src).toMatch(re);
      expect(errs[0].line, src).toBe(line);
    }
  });
});

describe('type checking', () => {
  const bad: [string, RegExp][] = [
    ['fn main() { let x: int = true; }', /int 자리에 bool/],
    ['fn main() { let b: bool = 1; }', /bool 자리에 int/],
    ['fn main() { if 1 { } }', /if의 조건은 bool/],
    ['fn main() { let x = y; }', /'y'이\(가\) 정의되지 않았습니다/],
    ['fn main() { let count = 1; let z = cuont; }', /혹시 'count'/],
    ['fn f(a: int) -> int { return a; }\nfn main() { f(1, 2); }', /인자가 1개 필요합니다/],
    ['fn f() -> int { }\nfn main() { }', /값을 반환하지 않고 끝날 수 있습니다/],
    ['fn f() { return 3; }\nfn main() { }', /반환 타입이 없는 함수/],
    ['fn main() { break; }', /반복문/],
    ['fn main() { let a: [int; 3]; a[5] = 1; }', /범위\(0\.\.2\)를 벗어납니다/],
    ['fn main() { let x = 1 / 0; }', /0으로 나눌 수 없습니다/],
    ['const N = 3; fn main() { N = 4; }', /상수 'N'에는 값을 대입할 수 없습니다/],
    ['fn main() { 1 + 2; }', /결과가 사용되지 않습니다/],
    ['fn main() { let x = 1; x == 2; }', /'='를 쓰세요/],
    ['struct P { x: int } fn main() { let p: P; p.z = 1; }', /필드 'z'가 없습니다/],
    ['fn main() { let p: *int = 5; }', /\*int 자리에 int/],
    ['fn main() { let x = 3; let y = *x; }', /포인터에만/],
    ['fn main() { let x: foo = 1; }', /알 수 없는 타입 'foo'/],
    ['fn main() { let a: [int; 2]; let b: [int; 2]; a = b; }', /배열은 통째로/],
    ['fn g() {} fn g() {} fn main() {}', /이미 정의되어 있습니다/],
    ['fn main() { let s: [char; 3] = "abcd"; }', /배열 크기 3보다 깁니다/],
    ['fn main() { __out(99, 1); }', /포트 번호는 0–63/],
    ['fn helper() { }', /시작 함수 'fn main\(\)'이 없습니다/],
    ['import nosuch; fn main() { }', /모듈 'nosuch'을\(를\) 찾을 수 없습니다/],
  ];
  test.each(bad)('rejects %s', (src, re) => {
    const errs = compileErrors(src);
    expect(errs.length).toBeGreaterThan(0);
    expect(errs.map((e) => e.message).join('\n')).toMatch(re);
  });

  test('several errors are reported at once', () => {
    const errs = compileErrors('fn main() {\n let a: int = true;\n let b = nope;\n if 3 { }\n}');
    expect(errs.map((e) => e.line)).toEqual([2, 3, 4]);
  });

  test('unused variable warning', () => {
    const c = compile('fn main() { let unused = 3; }');
    expect(c.ok).toBe(true);
    expect(c.warnings.some((w) => /unused/.test(w.message))).toBe(true);
  });
});

describe('programs run on the Z16 CPU', () => {
  test('the flagship line: let result = 13 + 7;', () => {
    const r = runSeed('fn main() -> int { let result = 13 + 7; print_int(result); return result; }');
    expect(r.out).toBe('20');
    expect(r.m.r[0]).toBe(20);
    expect(r.m.state).toBe('halted');
  });

  test('trace build keeps 13 + 7 as a real ADD on the CPU', () => {
    const r = runSeed('fn main() -> int { let result = 13 + 7; return result; }', { fold: false });
    expect(r.build.asm).toMatch(/MOV\s+R0, 13\n\s+ADD\s+R0, 7\n\s+ST\s+\[FP-1\], R0/);
    expect(r.m.r[0]).toBe(20);
    // With folding the constant is computed by the compiler instead.
    const f = runSeed('fn main() -> int { let result = 13 + 7; return result; }');
    expect(f.build.asm).toMatch(/MOV\s+R0, 20/);
  });

  test('source map links machine addresses back to SEED lines', () => {
    const b = buildOrThrow('fn main() {\n  let a = 1;\n  let result = a + 7;\n}', { fold: false });
    const lines = new Set([...b.asmResult!.srcLines.values()].filter((l) => l.file === 'main.sd').map((l) => l.line));
    expect(lines.has(2)).toBe(true);
    expect(lines.has(3)).toBe(true);
    const entries = [...b.asmResult!.srcLines.entries()].filter(([, l]) => l.file === 'main.sd' && l.line === 3);
    const words = entries.map(([a]) => b.asmResult!.memory.get(a)!);
    // line 3 compiles to LD, ADD (imm), ST
    expect(words.length).toBeGreaterThanOrEqual(3);
  });

  test('random arithmetic matches 16-bit reference semantics (int and uint)', () => {
    const r = rng(0xc0ffee);
    const edge = [0, 1, -1, 2, -2, 7, -7, 255, 256, 32767, -32768, 1000, -1000, 12345, -12345];
    const A: number[] = [];
    const B: number[] = [];
    for (const a of edge) for (const b of [1, -1, 3, -3, 16, 15]) {
      A.push(a);
      B.push(b);
    }
    while (A.length < 160) {
      A.push(s16(r()));
      B.push(r() % 4 === 0 ? s16(r() % 20) || 1 : s16(r()) || 1);
    }
    const iops = ['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>', '>>>'];
    const uops = ['+', '-', '*', '/', '%', '>>'];
    const cmps = ['<', '<=', '>', '>=', '==', '!='];
    let src = '';
    iops.forEach((op, i) => (src += `fn i${i}(a: int, b: int) -> int { return a ${op} b; }\n`));
    uops.forEach((op, i) => (src += `fn u${i}(a: uint, b: uint) -> uint { return a ${op} b; }\n`));
    cmps.forEach((op, i) => (src += `fn c${i}(a: int, b: int) -> bool { return a ${op} b; }\n`));
    cmps.forEach((op, i) => (src += `fn d${i}(a: uint, b: uint) -> bool { return a ${op} b; }\n`));
    src += `let A: [int; ${A.length}] = [${A.join(', ')}];\nlet B: [int; ${B.length}] = [${B.join(', ')}];\n`;
    src += `fn main() {\n  for k in 0..${A.length} {\n    let a = A[k];\n    let b = B[k];\n`;
    iops.forEach((_, i) => (src += `    print_int(i${i}(a, b)); putc(' ');\n`));
    uops.forEach((_, i) => (src += `    print_uint(u${i}(a as uint, b as uint)); putc(' ');\n`));
    cmps.forEach((_, i) => (src += `    print_int(c${i}(a, b) as int);\n`));
    cmps.forEach((_, i) => (src += `    print_int(d${i}(a as uint, b as uint) as int);\n`));
    src += `    newline();\n  }\n}\n`;
    const out = runSeed(src, { maxCycles: 200_000_000 }).out.trim().split('\n');
    expect(out.length).toBe(A.length);
    for (let k = 0; k < A.length; k++) {
      const a = A[k];
      const b = B[k];
      const ua = u16(a);
      const ub = u16(b);
      const sh = b & 15;
      const iexp = [
        s16(a + b), s16(a - b), s16(Math.imul(a, b)), s16(Math.trunc(a / b)), s16(a % b),
        s16(a & b), s16(a | b), s16(a ^ b), s16(ua << sh), s16(a >> sh), s16(ua >>> sh),
      ];
      const uexp = [u16(ua + ub), u16(ua - ub), u16(Math.imul(ua, ub)), u16(Math.trunc(ua / ub)), u16(ua % ub), ua >>> (ub & 15)];
      const cexp = [a < b, a <= b, a > b, a >= b, a === b, a !== b].map(Number).join('');
      const dexp = [ua < ub, ua <= ub, ua > ub, ua >= ub, ua === ub, ua !== ub].map(Number).join('');
      const expected = [...iexp, ...uexp].join(' ') + ' ' + cexp + dexp;
      expect(out[k], `a=${a} b=${b}`).toBe(expected);
    }
  }, 120_000);

  test('constant multiply/divide strength reduction is exact', () => {
    const mulK = [0, 1, 2, 3, 5, 6, 7, 9, 10, 12, 15, 16, 17, 24, 30, 31, 40, 60, 63, 80, 100, 127, 160, 255, 320, 1000, -1, -3, -16, 32767];
    const divK = [1, 2, 4, 8, 16, 256, 4096, 3, 10, 7, -1, -2, -4, -8, 100];
    const xs = [0, 1, -1, 5, -5, 7, -7, 100, -100, 1234, -1234, 32767, -32768, 15, -15, 16, -16, 17, -17];
    let src = '';
    mulK.forEach((k, i) => (src += `fn m${i}(x: int) -> int { return x * ${k < 0 ? `(${k})` : k}; }\n`));
    divK.forEach((k, i) => {
      const kk = k < 0 ? `(${k})` : `${k}`;
      src += `fn q${i}(x: int) -> int { return x / ${kk}; }\nfn r${i}(x: int) -> int { return x % ${kk}; }\n`;
      if (k > 0) src += `fn uq${i}(x: uint) -> uint { return x / ${k}; }\nfn ur${i}(x: uint) -> uint { return x % ${k}; }\n`;
    });
    src += `let X: [int; ${xs.length}] = [${xs.join(', ')}];\nfn main() {\n for j in 0..${xs.length} {\n  let x = X[j];\n`;
    mulK.forEach((_, i) => (src += `  print_int(m${i}(x)); putc(' ');\n`));
    divK.forEach((k, i) => {
      src += `  print_int(q${i}(x)); putc(' '); print_int(r${i}(x)); putc(' ');\n`;
      if (k > 0) src += `  print_uint(uq${i}(x as uint)); putc(' '); print_uint(ur${i}(x as uint)); putc(' ');\n`;
    });
    src += `  newline();\n }\n}\n`;
    const out = runSeed(src, { maxCycles: 100_000_000 }).out.trim().split('\n');
    xs.forEach((x, j) => {
      const exp: number[] = [];
      mulK.forEach((k) => exp.push(s16(Math.imul(x, k))));
      divK.forEach((k) => {
        exp.push(s16(Math.trunc(x / k)), s16(x % k));
        if (k > 0) exp.push(u16(Math.trunc(u16(x) / k)), u16(x) % k);
      });
      expect(out[j].trim(), `x=${x}`).toBe(exp.join(' '));
    });
  }, 60_000);

  test('control flow: if/else chains, while with break/continue, for ranges', () => {
    const r = runSeed(`
fn grade(s: int) -> char {
    if s >= 90 { return 'A'; } else if s >= 80 { return 'B'; } else if s >= 70 { return 'C'; }
    return 'F';
}
fn main() {
    print_char(grade(95)); print_char(grade(85)); print_char(grade(75)); print_char(grade(10)); newline();
    let i = 0;
    let sum = 0;
    while true {
        i += 1;
        if i % 2 == 0 { continue; }
        if i > 15 { break; }
        sum += i;
    }
    print_int(sum); newline();
    let t = 0;
    for k in 1..=10 { t += k; }
    print_int(t); putc(' ');
    let n = 5;
    for k in 0..n { t -= k; }
    print_int(t); putc(' ');
    for k in 10..3 { t = 0; }
    print_int(t); newline();
    let count = 0;
    for a in 0..10 { for b in 0..10 { if a == b { continue; } if b > 7 { break; } count += 1; } }
    print_int(count); newline();
}`);
    expect(r.out).toBe('ABCF\n64\n55 45 45\n72\n');
  });

  test('functions: recursion, mutual recursion, many arguments', () => {
    const r = runSeed(`
fn fact(n: int) -> int { if n <= 1 { return 1; } return n * fact(n - 1); }
fn is_even(n: int) -> bool { if n == 0 { return true; } return is_odd(n - 1); }
fn is_odd(n: int) -> bool { if n == 0 { return false; } return is_even(n - 1); }
fn ack(m: int, n: int) -> int {
    if m == 0 { return n + 1; }
    if n == 0 { return ack(m - 1, 1); }
    return ack(m - 1, ack(m, n - 1));
}
fn eight(a: int, b: int, c: int, d: int, e: int, f: int, g: int, h: int) -> int {
    return a - b + c * d - e + f * g - h;
}
fn main() {
    print_int(fact(7)); putc(' ');
    print_int(is_even(10) as int); print_int(is_odd(7) as int); print_int(is_even(7) as int); putc(' ');
    print_int(ack(2, 3)); putc(' ');
    print_int(eight(1, 2, 3, 4, 5, 6, 7, 8)); putc(' ');
    print_int(eight(fact(3), 1, eight(1,1,1,1,1,1,1,1), 2, 3, 4, 5, fact(4)));
    newline();
}`);
    expect(r.out).toBe(`5040 110 9 ${1 - 2 + 12 - 5 + 42 - 8} ${6 - 1 + 0 * 2 - 3 + 4 * 5 - 24}\n`);
  });

  test('deep expressions spill registers correctly', () => {
    const r = runSeed(`
fn id(x: int) -> int { return x; }
fn main() {
    let a = 1; let b = 2; let c = 3; let d = 4; let e = 5; let f = 6; let g = 7; let h = 8;
    let v = a + (b * (c + (d * (e + (f * (g + (h * (a + (b * c)))))))));
    print_int(v); putc(' ');
    let w = id(a) + (id(b) * (id(c) + (id(d) * (id(e) + (id(f) * (id(g) + (id(h) * (id(a) + id(b) * id(c)))))))));
    print_int(w); putc(' ');
    let z = (a + b) * (c + d) - (e + f) * (g - h) + (a * b + c * d) * (e * f - g * h) - id((a - b) * (c - d));
    print_int(z); newline();
}`);
    const a = 1, b = 2, c = 3, d = 4, e = 5, f = 6, g = 7, h = 8;
    const v = s16(a + b * (c + d * (e + f * (g + h * (a + b * c)))));
    const z = (a + b) * (c + d) - (e + f) * (g - h) + (a * b + c * d) * (e * f - g * h) - (a - b) * (c - d);
    expect(r.out).toBe(`${v} ${v} ${z}\n`);
  });

  test('short-circuit evaluation skips the right side', () => {
    const r = runSeed(`
let calls: int = 0;
fn touch(v: bool) -> bool { calls += 1; return v; }
fn main() {
    let x = false and touch(true);
    let y = true or touch(true);
    let z = true and touch(false);
    let w = false or touch(true);
    if (calls == 2) and not x and y and not z and w { print("ok"); }
    print_int(calls);
}`);
    expect(r.out).toBe('ok2');
  });

  test('arrays: local, global, 2-D, passing to functions, pointer arithmetic', () => {
    const r = runSeed(`
let grid: [[int; 4]; 3];
fn sum(p: *int, n: int) -> int { let s = 0; for i in 0..n { s += p[i]; } return s; }
fn main() {
    let a: [int; 5] = [5, 4, 3, 2, 1];
    for i in 0..3 { for j in 0..4 { grid[i][j] = i * 10 + j; } }
    print_int(sum(a, 5)); putc(' ');
    print_int(grid[2][3] + grid[1][0]); putc(' ');
    let p = &a[1];
    print_int(*p + *(p + 2) + p[3]); putc(' ');
    let q = p + 2;
    print_int(q - p); putc(' ');
    let row = grid[1];
    print_int(sum(row, 4)); putc(' ');
    let partial: [int; 6] = [7, 8];
    print_int(partial[0] + partial[1] + partial[5]); putc(' ');
    let zero: [int; 40];
    let total = 0;
    for i in 0..40 { total += zero[i]; }
    print_int(total); newline();
}`);
    expect(r.out).toBe('15 33 7 2 46 15 0\n');
  });

  test('strings and the standard library', () => {
    const r = runSeed(`
fn main() {
    let buf: [char; 32];
    strcpy(buf, "Hello");
    strcat(buf, ", Z16!");
    println(buf);
    print_int(strlen(buf)); putc(' ');
    print_int(strcmp("abc", "abd")); putc(' ');
    print_int(streq("seed", "seed") as int); putc(' ');
    let num: [char; 8];
    print(itoa(-31415, num)); putc(' ');
    print_int(atoi("  -2718x")); putc(' ');
    print_hex(0x1F2E); putc(' ');
    print_bin(5, 4); putc(' ');
    print_int(isqrt(1000) as int); putc(' ');
    print_char(to_upper('q')); print_int(index_of("hello", 'l'));
    newline();
}`);
    expect(r.out).toBe('Hello, Z16!\n11 -1 1 -31415 -2718 1F2E 0101 31 Q2\n');
  });

  test('structs: fields, pointers, nested arrays, copies, linked list', () => {
    const r = runSeed(`
struct Point { x: int, y: int }
struct Node { value: int, next: *Node }
struct Shape { name: [char; 8], corners: [Point; 3], count: int }
let pool: [Node; 8];
fn move_by(p: *Point, dx: int, dy: int) { p.x += dx; p.y += dy; }
fn main() {
    let p: Point;
    p.x = 3; p.y = 4;
    move_by(&p, 10, 20);
    print_int(p.x); putc(','); print_int(p.y); putc(' ');
    let q: Point = p;
    q.x = 0;
    print_int(p.x + q.y); putc(' ');
    let s: Shape;
    strcpy(s.name, "tri");
    for i in 0..3 { s.corners[i].x = i; s.corners[i].y = i * i; }
    s.count = 3;
    let t = 0;
    for i in 0..s.count { t += s.corners[i].x + s.corners[i].y; }
    print(s.name); print_int(t); putc(' ');
    // linked list built from a global pool
    let head: *Node = null;
    for i in 0..5 { pool[i].value = i * i; pool[i].next = head; head = &pool[i]; }
    let total = 0;
    let n = head;
    while n != null { total += n.value; n = n.next; }
    print_int(total); putc(' ');
    print_int(sizeof(Shape)); newline();
}`);
    expect(r.out).toBe('13,24 37 tri8 30 15\n');
  });

  test('function pointers and globals with initializers', () => {
    const r = runSeed(`
fn add(a: int, b: int) -> int { return a + b; }
fn mul(a: int, b: int) -> int { return a * b; }
let ops: [fn(int, int) -> int; 2] = [add, mul];
let greeting: *char = "hi";
let table: [int; 4] = [10, 20, 30];
const SIZE = 4 * 2;
fn apply(f: fn(int, int) -> int, a: int, b: int) -> int { return f(a, b); }
fn main() {
    print_int(apply(add, 6, 7)); putc(' ');
    print_int(apply(mul, 6, 7)); putc(' ');
    let f = ops[1];
    print_int(f(3, 3) + ops[0](1, 1)); putc(' ');
    print(greeting); print_int(table[2] + table[3] + SIZE); newline();
}`);
    expect(r.out).toBe('13 42 11 hi38\n');
  });

  test('integer types: char arithmetic, casts, bool conversion', () => {
    const r = runSeed(`
fn main() {
    let c: char = 'a';
    c = c + 2;
    print_char(c);
    let big: uint = 65535;
    print_uint(big); putc(' ');
    print_int(big as int); putc(' ');
    let b = 5 as bool;
    let z = 0 as bool;
    print_int(b as int); print_int(z as int); putc(' ');
    let neg = -7;
    print_int(neg >> 1); putc(' ');
    print_uint((neg as uint) >> 1); putc(' ');
    print_int(neg >>> 12); newline();
}`);
    expect(r.out).toBe(`c65535 -1 10 -4 ${0xfff9 >>> 1} 15\n`);
  });

  test('reading keyboard input with read_line', () => {
    const r = runSeed(
      `fn main() { let buf: [char; 20]; print("name? "); read_line(buf, 20); print("hi "); println(buf); }`,
      { input: 'Zed\n' },
    );
    expect(r.out).toBe('name? Zed\nhi Zed\n');
    // The text screen holds the same characters (cell = attribute | char).
    const row0 = Array.from(r.m.mem.slice(0xf000, 0xf000 + 9)).map((w) => String.fromCharCode(w & 0xff)).join('');
    expect(row0).toBe('name? Zed');
  });

  test('interrupt functions and inline asm', () => {
    const r = runSeed(`
let ticks_seen: int = 0;
interrupt fn on_timer() {
    ticks_seen += 1;
    __out(0x39, 256);        // acknowledge the timer interrupt (bit 8 = vector 8)
}
fn main() {
    let vec = 0x0408 as *int;  // IVT entry 8 = timer
    *vec = on_timer as int;
    __out(0x3A, 256);          // interrupt mask: timer (bit 8)
    __out(0x09, 100);          // period: 100 × 16 cycles
    __out(0x08, 3);            // run + raise IRQ
    __ei();
    while ticks_seen < 5 { __wait(); }
    __di();
    let x = 40;
    asm "LD R0, {x}\\n ADD R0, 2\\n ST {x}, R0";
    print_int(ticks_seen); putc(' '); print_int(x);
}`);
    expect(r.out).toBe('5 42');
  });

  test('runtime division by zero is reported', () => {
    const r = runSeed('fn d(a: int, b: int) -> int { return a / b; } fn main() { print_int(d(1, 0)); }');
    expect(r.out).toContain('division by zero');
    expect(r.m.state).toBe('halted');
  });

  test('folding off and peephole off give identical program behaviour', () => {
    const src = `
fn mix(a: int, b: int) -> int { return (a * 3 + b / 4) % 1000 - (a ^ b) + (a << 2) - (b >> 1) + a * 40 - b * 7; }
fn main() {
    let acc = 0;
    for i in 0..60 { acc = acc + mix(i * 37 - 500, 1000 - i * 13); }
    print_int(acc);
    let s = 2 * 3 + 4 * 5 - 100 / 7;
    print_char(' '); print_int(s);
}`;
    const base = runSeed(src).out;
    expect(runSeed(src, { fold: false }).out).toBe(base);
    expect(runSeed(src, { optimize: false }).out).toBe(base);
    expect(runSeed(src, { fold: false, optimize: false }).out).toBe(base);
  });

  test('precise (microcoded, gate-level ALU) and fast CPU agree on a compiled program', () => {
    const b = buildOrThrow(`
fn fib(n: int) -> int { if n < 2 { return n; } return fib(n - 1) + fib(n - 2); }
fn main() -> int { let s = 0; for i in 0..9 { s += fib(i) * (i - 3) / 2; } print_int(s); return s; }`);
    const m1 = loadBuild(b);
    const m2 = loadBuild(b);
    new FastCPU(m1).run(10_000_000);
    expect(m1.state).toBe('halted');
    const u = new MicroCPU(m2, gateAlu());
    u.recording = false;
    while (m2.state === 'running' && m2.cycles <= m1.cycles) u.step(); // 같은 클록 수에서 멈춰야 한다
    expect(diffMachines(m1, m2)).toEqual([]);
    expect(String.fromCharCode(...m1.dev.serialOut)).toBe(String(s16(m1.r[0])));
  }, 60_000);
});
