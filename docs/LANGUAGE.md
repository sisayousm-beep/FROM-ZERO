# SEED — the language of this computer

SEED is a small, statically typed language made for the Z16. The kernel, the
shell, every program in `/bin` and both games are written in it, and they are
compiled by the compiler in `src/core/seed` (described in `docs/COMPILER.md`).

```
const SIZE = 10;

struct Point {
    x: int,
    y: int,
}

fn sum_to(n: int) -> int {
    let s = 0;
    for i in 1..=n {
        s += i;
    }
    return s;
}

fn main() -> int {
    let p: Point;
    p.x = 3;
    p.y = sum_to(SIZE);       // 55
    print("p.y = ");
    print_int(p.y);
    newline();
    return p.y;
}
```

## Values and types

Every value is made of 16-bit words.

| Type | Meaning |
|---|---|
| `int` | signed 16-bit integer, −32,768 … 32,767 (arithmetic wraps) |
| `uint` | unsigned 16-bit integer, 0 … 65,535 (division, `>>` and comparisons are unsigned) |
| `char` | one character, one word (strings are one character per word, zero-terminated) |
| `bool` | `true` or `false`; not an integer — `if x` needs `x != 0` |
| `*T` | pointer: a word address; `*void` must be cast before use |
| `[T; n]` | array of n elements, laid out in consecutive words |
| `struct` | named record of fields in consecutive words |
| `fn(T, …) -> R` | function pointer (the kernel's system-call table is an array of them) |

Literals: `42`, `0x2A`, `0b101010` (underscores allowed: `1_000`), `'A'` and
escapes such as `'\n'`, `"text"` (a pointer to a zero-terminated string),
`true`, `false`, `null`.

Conversions are written with `as` and work between any one-word types
(`x as uint`, `addr as *int`, `flag as int`). Nothing converts silently between
`bool` and the integers: `let n: int = flag;` is an error. `sizeof(T)` is the
size of a type in words.

## Declarations

- `let name: T = value;` — a variable (the type may be left out when the value
  gives it). At the top level of a file it is a global, inside a function a
  local on the stack.
- `const NAME = expr;` — a compile-time constant (integer, `char` or `bool`).
- `fn name(a: T, …) -> R { … }` — a function. Arrays are passed as pointers;
  structs are passed and returned through pointers.
- `struct Name { field: T, … }`.
- `interrupt fn name() { … }` — an interrupt handler: it saves `R0`–`R5` and
  `FP` on entry, restores them and returns with `IRET`. It takes no arguments
  and cannot be called.
- `import name;` — use another module: `std` (strings, numbers, `malloc`,
  printing — imported automatically), `io` (console and keyboard, a different
  file for each target), `gfx` (pixels, lines, rectangles, text cells — DAWN
  programs), `fs` (the file system — the kernel).
- `asm { "LINE" … }` — assembly lines copied into the output, inside a
  function or at the top level; `{name}` in a line is replaced by the memory
  operand of the variable `name` (`[FP-2]` for a local, `[FP+3]` for an
  argument, `[label]` for a global).

## Statements

`if cond { … } else if … { … } else { … }`, `while cond { … }`,
`for i in a..b { … }` (b excluded) and `for i in a..=b { … }` (b included),
`break`, `continue`, `return expr;`, assignments `=` `+=` `-=` `*=` `/=`
`%=` `&=` `|=` `^=` `<<=` `>>=` `>>>=`, and expression statements (calls).
Conditions must be `bool`.

## Operators

Loosest first:

| Operators | Notes |
|---|---|
| `or` `\|\|` | short-circuit |
| `and` `&&` | short-circuit |
| `not` | |
| `==` `!=` `<` `<=` `>` `>=` | unsigned when either side is `uint` or `char` (a literal takes the other side's type) and for pointers |
| `\|` | |
| `^` | |
| `&` | |
| `<<` `>>` `>>>` | `>>` keeps the sign of `int`; `>>>` always shifts in zeros |
| `+` `-` | pointer ± integer counts in elements |
| `*` `/` `%` | `/` and `%` call a runtime routine (Z16 has no divide instruction) |
| `as` | conversion |
| `-` `~` `!` `&` `*` (prefix) | negate, invert bits, not, address of, dereference |
| `f(…)` `a[i]` `s.field` | call, index, field |

The bitwise operators bind tighter than the comparisons (unlike C):
`x & 1 == 0` means `(x & 1) == 0`.

## Keywords (generated)

<!-- gen:lang-keywords -->
`let` `const` `fn` `return` `if` `else` `while` `for` `in` `break` `continue` `struct` `true` `false` `null` `and` `or` `not` `as` `import` `asm` `sizeof` `interrupt`
<!-- /gen:lang-keywords -->

## Built-in functions

Each compiles to one instruction (or a few): `__in(port)`, `__out(port, v)`
(port must be a constant 0–63; kernel mode only), `__halt()`, `__wait()`,
`__ei()`, `__di()`, `__brk()`, `__nop()`, `__sys(n, a, b, c)` (system call:
R0 = n, R1–R3 = arguments, result in R0), `__mfsr(sr)`, `__mtsr(sr, v)`,
`__sp()`.

## The standard library

`std` (`src/sys/lib/std.sd`): `strlen streq strcmp strcpy strncpy strcat
starts_with index_of memset memcpy abs min max clamp isqrt is_digit is_alpha
is_space to_upper to_lower print println print_char newline print_uint
print_int print_hex print_bin itoa atoi read_line malloc free heap_stats`.

`io` is a different file for each target: `io_bare.sd` drives the devices
directly; `io_dawn.sd` asks the kernel through system calls (`docs/OS.md`).

## Targets (generated)

<!-- gen:lang-targets -->
| Target | Loaded at | Use |
|---|---|---|
| `bare` | 0410 | no operating system: the program owns the machine; output goes to the serial line and the text screen |
| `dawn` | 6000 | a DAWN program in /bin: runs in user mode and asks the kernel through system calls |
| `kernel` | 0410 | the DAWN kernel itself (kernel mode, interrupt handlers) |
| `none` | 0410 | no start-up code and no library (for tests of the compiler alone) |
<!-- /gen:lang-targets -->

## Calling convention

The caller pushes the arguments right to left, executes `CALL`, then removes
them (`ADD SP, n`). The result comes back in `R0`. The callee builds a frame:

```
PUSH FP            ; save the caller's frame pointer
MOV  FP, SP
SUB  SP, locals    ; room for local variables
…
MOV  SP, FP
POP  FP
RET
```

In the frame, `[FP + 2 + i]` is argument i, `[FP + 1]` the return address,
`[FP]` the caller's frame pointer and `[FP − 1]`, `[FP − 2]`, … the locals.
`R0`–`R5` are scratch registers; a caller that has live values in them saves
them around the call.

## What SEED does not have

No floating point, no 32-bit integers, no closures, no generics, no
exceptions, no garbage collection (`malloc`/`free` manage a simple heap), no
`switch`. Strings are arrays of words, one character each (ASCII on screen).
