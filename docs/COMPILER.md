# The SEED compiler

`src/core/seed` turns SEED source (`docs/LANGUAGE.md`) into Z16 machine code.
It runs in the browser: the IDE, the 13 + 7 trace, the Journey grader and the
build of the whole system (`src/sys/build.ts`) all call it. No external
compiler, parser generator or `eval` is involved.

```
source text
  │  lexer.ts      characters → tokens                          (stage 1)
  │  parser.ts     tokens → syntax tree                         (stage 2)
  │  sema.ts       names, types, constants, stack frames        (stage 3)
  │  codegen.ts    checked tree → ZASM assembly text            (stage 4)
  │                  peephole optimiser, dead-code removal
  │  runtime.ts    + start-up code (crt0) and division routines
  ▼  assembler     ZASM → machine words, symbols, source map    (stage 5)
```

`compiler.ts` drives the stages and returns every intermediate result —
tokens, tree, symbol tables and frames, assembly, listing, machine code — so
that the IDE can show each one, and so can the trace page for `let result =
13 + 7;`.

## Stage 1 — lexical analysis

Tokens are numbers (`42`, `0x2A`, `0b101`, with `_` separators), characters,
strings (escapes `\n \t \0 \\ \" \xNN`), identifiers, keywords and
operators. Every token keeps its line, column and source offset; all later
error messages point at a token.

## Stage 2 — syntax analysis

A hand-written recursive-descent parser with precedence climbing for
expressions builds the tree defined in `ast.ts`. A syntax error stops the
compilation with a message in Korean that says what was expected and what was
found, e.g. a missing `;` is reported at the end of the previous token.

## Stage 3 — semantic analysis

`sema.ts` takes the main file and every imported module and:

- resolves names through nested scopes (with a "did you mean" guess for typos);
- checks types — integer vs `bool`, pointer arithmetic, struct fields, array
  indexes known at compile time against the array size, argument counts, the
  constant arguments of the built-ins (`__in` port 0–63, …);
- checks control flow — `break`/`continue` outside a loop, and a function
  with a return type whose end can be reached without `return`;
- folds constant expressions (option `fold`, on by default; the trace page
  turns it off so that `13 + 7` reaches the ALU);
- lays out stack frames: argument offsets `[FP+2+i]`, local offsets
  `[FP−1]…`;
- warns about unused variables and about locals that hide a function.

## Stage 4 — code generation

`codegen.ts` walks the checked tree. Expression temporaries use `R0`–`R5` as
a stack; a seventh live temporary spills the oldest with `PUSH` and brings it
back with `POP`, and the spill state depends only on the stack depth, so both
arms of a conditional meet with the same register layout. Calls follow the
convention in `docs/LANGUAGE.md`. Comparisons compile to `CMP` plus the
signed or unsigned conditional jump; `and`/`or` short-circuit. `/` and `%`
call `__divs`/`__divu`/`__mods`/`__modu` from the runtime. The generator emits
`.loc` lines so that the assembler can map every machine word back to its
source line — the debugger's breakpoints and the trace use that map.

Optional passes (both on by default):

- **peephole** (`optimize`): removes `MOV Rn, Rn`; threads a jump whose target
  is another `JMP`; drops a `JMP` to the next line; turns `ST [X], Rn` followed
  by `LD Rm, [X]` into `MOV Rm, Rn`; removes `PUSH Rn; POP Rn` (or turns it
  into a `MOV`).
- **dead-code removal** (`prune`): keeps only the functions and data reachable
  from `main` and the interrupt handlers.

`tests/compiler.test.ts` checks that the program output is the same with
folding and optimisation on and off.

## Stage 5 — assembly

The output is assembled by the same two-pass assembler as hand-written ZASM
(`docs/ISA.md`), together with the start-up code of the target and the
runtime. The result carries the machine words, the symbol table, a listing
and the address → source-line map.

## What the tests check

`tests/compiler.test.ts` compiles and runs programs for every language
feature and compares their output with known results; it checks that wrong
programs are rejected with the expected message and position; and it runs a
compiled program on both CPUs and requires identical machines.
`tests/examples.test.ts` runs the IDE's examples and checks their output,
`tests/os.test.ts` boots the kernel the compiler built and runs every program
in `/bin` (the shell, hello, fib, fact, primes, calc, the editor and both
games), and the fault-injection tests (`docs/TESTING.md`) check that a
compiler emitting a wrong operator is caught.
