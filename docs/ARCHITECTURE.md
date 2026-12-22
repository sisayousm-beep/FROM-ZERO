# Architecture

FROM ZERO is one computer described in nine layers, from the single bit to
the games. Every layer is code that runs on the layer below it. Each layer can
also be checked on its own.

```
 L8  apps and games       src/sys/bin/*.sd             SEED programs
 L7  boot and OS          src/sys/boot, src/sys/kernel boot ROM (ZASM), DAWN kernel (SEED)
 L6  language, compiler   src/core/seed                SEED → ZASM
 L5  ISA, assembler       src/core/isa, src/core/asm   ZASM → 16-bit machine words
 L4  CPU                  src/core/cpu, src/core/machine  microcode, two executors, devices
 L3  memory, sequential   src/core/logic/chips.ts      latches, flip-flops, registers, RAM8
 L2  combinational, ALU   src/core/logic/chips.ts, alu.ts  adders, shifter, 16-bit ALU
 L1  gates                src/core/logic/netlist.ts, sim.ts  the 2-input NAND, simulator
 L0  bits                 nets of one bit; 16-bit words
```

## Layer by layer

| Layer | What it is | Built from | Checked by |
|---|---|---|---|
| L0–L1 | A net carries one bit. The only active element is the 2-input NAND gate (`Netlist.nand`). The simulator is event-driven with unit delay: each NAND takes one time step, only gates whose inputs changed are evaluated again, and a feedback loop that never settles is stopped by a step limit and reported. | — | `tests/logic.test.ts`: NAND, every gate and chip against its truth table |
| L2 | NOT, AND, OR, XOR, NOR, XNOR, MUX, DMUX, decoder, encoder, comparator, half/full adder, ripple adder, incrementer, barrel shifter and the 16-bit ALU (1,714 NAND gates). `aluRef` is the same ALU written as arithmetic. | NAND gates only | `logic.test.ts`: every operation of the gate ALU equals `aluRef` (all inputs at 4 and 8 bits, boundary and random values at 16) |
| L3 | SR latch, D latch, D flip-flop, register, counter (PC), RAM8 | NAND gates only | `logic.test.ts`, `lab.test.ts` (latches in the Circuit Lab) |
| L4 | The Z16 CPU. `microcode.ts` lists the micro-operations of every instruction, cycle by cycle. `MicroCPU` executes them one clock at a time and does every ALU operation on the NAND-gate ALU. `FastCPU` executes a whole instruction at a time with `aluRef`; it charges the same number of cycles, taken from the microcode tables. Both operate on one `Machine` object (registers, 64K-word memory, devices). | L2 ALU, microcode tables | `cpu.test.ts`, `differential.test.ts`: the two executors agree on registers, memory, flags, faults and cycle counts |
| L5 | `isa.ts` is the one definition of the instruction set: encodings, conditions, ports, memory map and vectors. The assembler (ZASM) and the disassembler are built from it. | L4's instruction format | `asm.test.ts`: 2,569 canonical words disassemble and reassemble to themselves |
| L6 | SEED: lexer → parser → semantic analysis (types, scopes) → code generator (ZASM text with source-line markers) → peephole optimizer → the assembler | L5 | `compiler.test.ts`, `examples.test.ts`: compiled programs run on the CPU and produce the expected values |
| L7 | The boot ROM (hand-written ZASM) tests the machine and loads the kernel from disk. The kernel (SEED) installs interrupt handlers, drives the devices, implements the file system and 38 system calls, and runs programs in user mode. | L5, L6 | `os.test.ts`: boots the real disk image and drives it through the keyboard |
| L8 | Shell, editor, calculator, number programs and two games, all SEED programs in `/bin` | L6, L7 system calls | `os.test.ts`: runs each one by typing commands |

The levels are linked by the code itself, not by drawings:

- The precise CPU calls the gate ALU for every ALU micro-operation, so a fault
  in a single NAND gate changes what programs compute
  (`tests/mutation.test.ts`, see [TESTING.md](TESTING.md)).
- The fast CPU is a faster implementation of the same machine. It is trusted
  only because the differential tests compare it with the precise CPU.
- Nothing above L5 is hand-encoded. The boot ROM goes through the assembler.
  The kernel and the programs go through the compiler and then the assembler.
  Machine code reaches memory only through the disk image, the boot ROM's
  loader and the kernel's program loader.

## How the system is built

`src/sys/build.ts` builds the whole system from source each time it is
needed. It assembles the boot ROM, compiles the kernel (with the `kernel`
target and its `console` and `fs` libraries) and each program in
`src/sys/bin` (with the `dawn` target), then writes them onto a freshly
formatted DawnFS disk image: the kernel into blocks 1–63, the programs into
`/bin`, and the sources into `/src`. The browser runs this at start-up and so
do the tests. No machine code is stored in the repository.

```
bootrom.asm ──ZASM──────────────────────────────► ROM 0000–03FF
kernel.sd + console.sd + fs.sd + std.sd ──SEED──► disk blocks 1–63 (loaded to 0410)
bin/*.sd + std.sd + io_dawn.sd (+ gfx.sd) ──SEED► /bin/* executables (loaded to 6000)
all sources ────────────────────────────────────► /src/*  (text files on the disk)
```

## The browser application

The application is a React single-page app (Vite, TypeScript) with a hash
router. There is no server: everything runs in the browser.

- **The virtual computer** (`src/app/worker/vm.worker.ts`) runs in a Web
  Worker. It builds the system, restores the disk from IndexedDB, runs the
  machine at a target clock (8 MHz by default; slower, or as fast as
  possible) with the fast executor, or switches to the precise executor
  without copying state. About 60 times a second it posts the video memory,
  the registers and measured statistics. It writes changed disks back to
  IndexedDB when the CPU waits, so no file-system update is saved half done.
  Only one tab keeps the stored disk (a Web Lock); a second tab runs a copy
  in memory. The page side (`src/app/lib/vm.ts`) keeps one machine per page,
  so it keeps running while the user visits other screens.
- **The monitor** (`src/app/lib/screen.ts`) only turns memory words into
  pixels: text memory at `F000` (80 × 25 cells) and picture memory at `E000`
  (160 × 100, 16 colours). Everything on it was written there by Z16
  programs.
- **The keyboard** (`src/app/lib/keyboard.ts`) turns browser key events into
  the two things the keyboard device knows: character codes for its buffer
  and the bit set of held keys.

Screens and the engine each one runs:

| Screen | Route | Engine |
|---|---|---|
| Layers (home) | `#/` | one live demonstration per layer, each on that layer's engine; a self-check that compares the engines in the browser |
| Journey | `#/journey/0…8` | chapters with exercises graded by running the learner's circuit or program on the engines (`src/app/journey/grade.ts`) |
| Circuit Lab | `#/lab` | parts placed by the user are built into a NAND netlist from the same chip functions as the CPU and run on the simulator |
| ALU | `#/alu` | the 1,714-gate ALU, stepped one gate delay at a time; the result is compared with the fast CPU's ALU function |
| CPU | `#/cpu` | the microcoded CPU, one clock at a time, with the control signals and buses of each micro-operation |
| Memory | `#/memory` | snapshots of the running virtual computer's memory, divided into regions with the symbol tables from the build |
| IDE | `#/ide` | the SEED compiler and assembler in the browser, every stage shown; a debugger on a bench machine; install into the virtual computer |
| Computer | `#/computer` | the virtual computer (worker), screen, keyboard and speaker |
| 13 + 7 | `#/trace` | `let result = 13 + 7;` compiled without constant folding and executed clock by clock, every record taken from the run |
| Sources | `#/sources` | the boot ROM, kernel, libraries and programs, with the addresses and sizes from the build's symbol tables |

What the browser stores, only on this computer:

- the virtual disk, in IndexedDB;
- Journey progress, in `localStorage` (`fz.journey.v1`);
- IDE edits, in `localStorage`.

## Where the model stops being gates

The ALU that the precise CPU uses is NAND gates. The registers, the memory,
the control unit's sequencing and the devices are not: they are JavaScript
variables and arrays that follow the behaviour of the gate-built versions
(which exist in the chip library and in the Circuit Lab, and are tested
there). A full 64K-word memory built from NAND latches would be tens of
millions of gates. [LIMITATIONS.md](LIMITATIONS.md) states this boundary in
detail, and [HARDWARE.md](HARDWARE.md) gives the gate counts.

## Source layout

```
src/core/logic     L0–L3  netlist.ts sim.ts chips.ts alu.ts
src/core/isa       L5     isa.ts — the instruction set, the single source of truth
src/core/cpu       L4     microcode.ts micro.ts (precise) fast.ts (fast)
src/core/machine   L4     machine.ts (state, memory, traps) devices.ts
src/core/asm       L5     assembler.ts disassembler.ts
src/core/seed      L6     lexer parser sema types codegen runtime compiler
src/core/faults.ts        the fault-injection catalogue (tests only)
src/sys            L7–L8  boot ROM, kernel, libraries, programs, fs.ts, build.ts, headless.ts
src/app                   the web application (screens, Journey, worker)
tests                     unit, integration, differential and fault-injection tests
e2e                       browser tests (Playwright against the production build)
perf                      performance measurements
scripts/mutation.mjs      runs the whole test suite once per injected fault
scripts/soak.mjs          load time, game frame rate, memory and a long run in the browser
```
