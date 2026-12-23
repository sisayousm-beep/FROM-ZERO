# Testing

Every layer is tested on its own, then together with the layers below it. The
tests check behaviour: what a circuit outputs, what a program computes, what
appears on the machine's screen. No test compares against a stored picture of
a result.

```bash
npm test                 # unit, integration, differential and fault-injection tests (vitest)
```

```bash
npm run test:e2e         # builds the app, then drives it in headless Chromium (Playwright)
```

```bash
npm run test:mutation    # the whole test suite once per injected fault (about 5 minutes)
```

```bash
npm run perf             # performance measurements (see PERFORMANCE.md)
```

```bash
npm run soak -- 60       # load time, game frame rate, memory and a run of 60 minutes
```

```bash
npm run typecheck        # TypeScript, strict
```

The browser tests need Playwright and its Chromium
(`npm i -D playwright && npx playwright install chromium`); they are not in
`package.json` because the rest of the project does not need them.

## The unit and integration suites

The last full run passed 310 tests in 18 files.

| File | Tests | Layer | What it checks |
|---|---|---|---|
| `logic.test.ts` | 27 | L1–L3 | every gate made only of NAND against its truth table, with its gate count; MUX, DMUX, decoder, encoder, comparator (exhaustive at 4 bits); adders (8-bit ripple adder exhaustive, 65,536 × 2 cases); the carry really ripples (higher bits settle later); the gate ALU against the arithmetic ALU: every operation × every input × carry at 4 and 8 bits (2.1 million cases), boundary values and 30,000 random cases at 16 bits; the SR latch; a latch released from its forbidden state and a ring oscillator are detected instead of hanging; the D flip-flop takes D only on the rising edge; the 16-bit register, the program counter and RAM8 against register-transfer models |
| `lab.test.ts` | 8 | L1–L3 | the Circuit Lab: every example builds; truth tables; a 4-bit adder for every pair; latch and flip-flop behaviour; an oscillating loop is detected within a bounded number of steps; floating inputs and two drivers on one input are reported; save format round trip |
| `aluBench.test.ts` | 5 | L2 | the ALU screen's gate-by-gate recording: 13 + 7, FFFF + 1 (the carry ripples bit by bit), every operation, 2,000 random cases |
| `cpu.test.ts` | 28 | L4 | every ALU instruction in register and immediate form with flags, on both CPUs, against the reference ALU; every branch condition for every combination of Z C N V; signed and unsigned comparisons; CALL/RET and recursion; every address mode; the stack; serial port, CPUID, RNG, keyboard buffer, disk |
| `cpuRoom.test.ts` | 4 | L4 | the CPU screen's programs run to the same state in both modes; a clock step records the datapath activity of that cycle; MUL takes 16 shift-and-add rounds |
| `differential.test.ts` | 3 | L4 | 1,200 random programs (ALU, memory, stack, branches, I/O, faults, interrupts) end in the same state on the precise and the fast CPU; switching modes in the middle of a run changes nothing; keyboard input arriving at the same instruction boundary gives the same execution |
| `asm.test.ts` | 7 | L5 | every instruction form encodes as specified; labels, local labels, constants, expressions; error messages with line numbers; source maps; strings; 2,569 canonical instruction words disassemble and reassemble to themselves |
| `compiler.test.ts` | 48 | L6 | tokens and positions; precedence; syntax, type and import errors (several at once, in Korean); warnings; programs that run on the CPU: the flagship line, random arithmetic against 16-bit reference semantics for `int` and `uint`, strength reduction, control flow, functions and (mutual) recursion, register spilling, short-circuit evaluation, arrays, pointers, structs, strings and the standard library, function pointers, globals, casts, keyboard input, interrupt functions and inline assembly, division by zero; the same behaviour with constant folding and the peephole optimizer switched off; the precise and fast CPUs agree on a compiled program |
| `examples.test.ts` | 8 | L6 | the IDE's example programs compile and print or compute what they should |
| `bench.test.ts` | 4 | L5–L7 | the debugger: breakpoints in a recursive function, the call stack, watches, step over and step out, an assembly program, booting the whole system with an edited kernel |
| `os.test.ts` | 17 | L7–L8 | boots the real disk image and types into its keyboard (see [OS.md](OS.md#how-dawn-is-tested)): boot, file system, programs, protection, Ctrl+C, the timer and `uptime` past the wrap of its 16-bit counter, both games, and the precise and fast CPUs agreeing after running the shell |
| `trace.test.ts` | 5 | L6→L0 | the `13 + 7` trace: tokens, tree, generated code, every instruction recorded clock by clock, the gate ALU adds 13 and 7 with the right carries, the 15 NANDs of a full adder, the result 20 in its stack slot |
| `memMap.test.ts` | 4 | L7 | the Memory screen's map of the running system covers all 65,536 words without gaps or overlaps; live boundaries come from the machine |
| `sources.test.ts` | 6 | L5–L8 | every symbol of every image is defined in a listed source; code + data add up to each image; addresses and sizes agree with the assembler |
| `journey.test.ts` | 103 | education | every Journey exercise: its reference solution passes the grader, which runs it on the real engines, and the empty starting state does not; typical wrong answers fail with cases that say what went wrong; the RAM of chapter 3 is the 611-NAND circuit; circuits a learner built really replace the reference chips in later exercises |
| `journeyScreens.test.ts` | 9 | education | every glossary term is introduced in its chapter or an earlier one; every link resolves; visited and completed are counted separately; exported progress imports again and other files are refused; merging with the autosave file keeps both sides and does not undo a reset; time estimates add up |
| `docs.test.ts` | 12 | docs | the tables in these documents (instruction forms and cycle counts, conditions, ports, memory map, vectors, NAND counts per chip, system calls, shell commands, programs, keywords, targets) are generated from the code and must match it |
| `mutation.test.ts` | 12 | all | fault injection in process (below) |

## Differential testing

The fast CPU (one instruction at a time, arithmetic in JavaScript) exists to
make the machine usable. It is trusted only because it is checked against the
precise CPU (one clock at a time, microcode, NAND-gate ALU):

- `differential.test.ts` runs 1,200 random programs on both and compares,
  after each: the registers, PC and flags, the trap cause and address, the
  whole 64K memory, the serial output, pending interrupts, timer ticks, and
  the cycle and instruction counts.
- `os.test.ts` runs the shell on both and compares the full machine state.
- In the browser, the Home screen's self-check repeats the ALU comparison
  (with a new random seed each time) and the CPU comparison, and the CPU
  screen compares the two modes on its programs at the press of a button.

## Fault injection (mutation testing)

`src/core/faults.ts` holds ten faults, each a defect a real machine or tool
could have. They act through hooks that are switched off in normal use.

| Fault | Layer | What is broken |
|---|---|---|
| `nand-invert` | L1 gates | every NAND gate outputs the inverse (it becomes an AND) |
| `nand-single` | L1 gates | the first NAND gate of every circuit outputs the inverse |
| `carry-stuck` | L2 ALU | gate-level ALU: carry out of full adder 3 stuck at 0 |
| `alu-op` | L2/L4 ALU | fast CPU: the AND operation returns its result with bit 0 flipped |
| `branch` | L4 CPU | both CPUs: the EQ / Z condition (JZ, JEQ) is inverted |
| `mem-write` | L3 memory | every memory write flips bit 8 of the stored word |
| `mem-read` | L3 memory | every memory read flips bit 2 of the word read |
| `asm-encoding` | L5 assembler | the Rd and Rs fields are swapped when encoding |
| `compiler-sub` | L6 compiler | `-` is compiled as an addition |
| `compiler-cmp` | L6 compiler | `<` is compiled as `<=` |

Two ways of using them:

1. **In process** (`tests/mutation.test.ts`, part of `npm test`). For each
   fault: switch it on, run seven detectors, require that at least one fails
   and that the detector of the broken layer is among them, switch the fault
   off, and require every detector to pass again. The detectors are ordinary
   checks: chip truth tables, the gate ALU against the arithmetic ALU, two
   programs with known results on each CPU, known machine code, compiled
   programs (`13 + 7`, a subtraction, a `<` loop), and booting DAWN and running
   `fib 20`.
2. **The whole suite under each fault** (`npm run test:mutation`,
   `scripts/mutation.mjs`). Every test file is run with `FZ_FAULT=<id>` (except
   the in-process fault test itself), then once more with no fault. The script
   fails unless the clean run passes and every fault makes tests fail. The
   result, with the number of failing tests per file for every fault, is in
   [results/mutation.md](results/mutation.md).

## The browser tests

`e2e/app.e2e.ts` serves the production build and drives it in headless
Chromium:

- every screen opens with its title and without errors in the console;
- the Computer boots DAWN; a command typed on the virtual computer's keyboard
  (`fib 10`) runs and prints `F(10) = 55`; `ls /bin` lists the programs;
- with the Computer open in two tabs, only the first keeps the stored disk:
  the second says that its changes are not saved, a file made there is gone
  after the first tab closes and the second reloads, and a file made in the
  first is there;
- the IDE compiles and runs an example and shows its output;
- the Circuit Lab builds a truth table from a placed circuit, toggling inputs
  lights the output, and an oscillating ring is reported;
- the trace screen shows `13 + 7 = 20`, and an edited line
  (`30000 + 30000`) is compiled and run again, showing the 16-bit overflow
  (`-5536`);
- a Journey exercise fails, then passes, and the attempt count, the result
  and the learner's answer survive a reload; the chapter shows as visited;
- Journey progress is exported to a file, cleared, and imported again;
- progress is written to a chosen file by itself and restored from it after
  the browser's copy is cleared (the system file dialogs are replaced by a file
  in the browser's private storage, so the dialogs and permission prompts
  themselves are not tested);
- at a width of 760 pixels the main screens do not scroll sideways.

`e2e/speed.e2e.ts` runs the self-check in the page, checks that the 8 MHz
setting holds 8 MHz (±5 %) while a program computes, and records the
browser measurements in
[results/performance-browser.md](results/performance-browser.md).

`e2e/demo.e2e.ts` performs the twelve demonstration steps of the
specification, one test per step, the way a person would (the steps and how
to do them by hand are in [DEMO.md](DEMO.md)). It writes new programs into
the IDE and checks their output against values computed in the test (the
letters A–Z from an assembly loop, 1² + … + 10² = 385 from SEED), saves a file
with DAWN's editor and reads it back after reloading the page, plays the
game with the arrow keys and follows the snake's head on the screen and in
text-screen memory, and checks that every full adder in the trace of
`100 + 55` shows the bits of this addition. When all twelve pass it writes
what each step observed to [results/demo.md](results/demo.md).

`e2e/journey.e2e.ts` goes through the whole course like one learner: chapters
0 to 8 in order at the deepest level, all 45 sections, all 44 exercises. Each
exercise is first checked untouched, which must fail and show a reason; then
the five hints are opened one at a time; then the exercise is done and must
pass. Seven exercises are done by hand (clicking bits, dots and memory
switches, wiring a gate, typing words, code and shell commands), the others
with the button that inserts the answer. It writes
[results/journey.md](results/journey.md).

The last run of all four files passed 24 tests (10 + 1 + 12 + 1).

`npm run soak -- 60` (`scripts/soak.mjs`) is not part of the test run. It
measures load time, game frame rate and memory, and keeps one virtual
computer busy for the given number of minutes; every round checks 100!, a
file written and read back, and both games. The last result is in
[results/soak.md](results/soak.md).

## What is not tested

- **No test with real beginners.** The Journey was not tried by learners;
  whether its explanations work for a beginner is not known (see
  [LIMITATIONS.md](LIMITATIONS.md)).
- The browser tests use Chromium only. Firefox and Safari were not tested.
- Touch input and phones were not tested; the narrowest width tested is
  760 pixels.
- The games are tested for behaviour (they move, react to keys, end
  correctly), not for whether they are fun to play.
- The appearance was reviewed by looking at screenshots during development,
  not by automated visual comparison.
- Keeping the virtual disk in IndexedDB is tested across a reload of the page
  (step 9 of `e2e/demo.e2e.ts`) and with two tabs (`e2e/app.e2e.ts`).
  Clearing the browser's storage and running out of storage quota were not
  tested.
