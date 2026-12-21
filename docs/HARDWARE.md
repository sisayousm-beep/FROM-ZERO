# Hardware — from one NAND gate to the machine

The hardware layers (L0–L4) live in `src/core/logic`, `src/core/cpu` and
`src/core/machine`. This page describes what each layer is, how it is
simulated, and — just as important — which parts are gates and which are not.

## L0–L1: nets and the NAND gate

`src/core/logic/netlist.ts` builds circuits. A *net* carries one bit; net 0 is
constant 0 and net 1 is constant 1. The only active element is the 2-input
NAND gate. Every other gate and every chip is a function that wires NAND gates
together, so a chip is never a black box: its gates can be counted, drawn and
broken one at a time.

`src/core/logic/sim.ts` simulates a compiled netlist **event by event with a
unit delay**: every NAND reacts one time step after its inputs change, and only
gates whose inputs changed are evaluated again. All gates of one step see the
values of the previous step, so a ripple-carry adder really takes longer for
a long carry chain (the ALU bench in the app shows the carry moving bit by
bit). Feedback is allowed — latches are built from it — and a loop that never
settles (an odd ring of inverters) is reported as unstable when a step limit is
reached instead of hanging. Power-on (`reset`) sets every net to 0 and then
relaxes the circuit gate by gate in a fixed order, so the state at power-on is
deterministic.

The simulator has fault hooks (stuck-at nets, inverted NAND outputs) used only
by the fault-injection tests (`docs/TESTING.md`).

## L1–L3: the chip library (generated)

All of these are in `src/core/logic/chips.ts`, each built only from the gates
above it. The counts are measured by building each chip into an empty netlist.

<!-- gen:hw-chips -->
| Chip | Layer | NAND gates |
|---|---|---|
| NOT | L1 | 1 |
| AND | L1 | 2 |
| OR | L1 | 3 |
| NOR | L1 | 4 |
| XOR | L1 | 4 |
| XNOR | L1 | 5 |
| MUX (2 → 1) | L1 | 4 |
| DMUX (1 → 2) | L1 | 5 |
| DECODER (3 → 8) | L2 | 35 |
| ENCODER (8 → 3) | L2 | 48 |
| HALF ADDER | L2 | 6 |
| FULL ADDER | L2 | 15 |
| ADDER (16-bit ripple carry) | L2 | 240 |
| INCREMENTER (16-bit) | L2 | 96 |
| COMPARATOR (16-bit: =, <, >) | L2 | 307 |
| SHIFTER left (16-bit barrel) | L2 | 272 |
| SHIFTER right (16-bit barrel) | L2 | 272 |
| ALU (16-bit, 13 operations, Z C N V) | L2 | 1,714 |
| SR latch | L3 | 2 |
| D latch | L3 | 5 |
| D flip-flop (edge-triggered) | L3 | 10 |
| 1-bit register | L3 | 14 |
| 16-bit register | L3 | 224 |
| 16-bit counter (PC) | L3 | 512 |
| RAM 8 words × 4 bits | L3 | 611 |
<!-- /gen:hw-chips -->

The truth table of every gate and combinational chip is tested exhaustively or
against an arithmetic model in `tests/logic.test.ts`; the latches, flip-flop,
register, counter and RAM are tested with clocked sequences in the same file.

## L2: the ALU

The 16-bit ALU (`chips.ALU`, wrapped by `GateALU` in `src/core/logic/alu.ts`)
has an arithmetic unit (a ripple-carry adder whose B input passes through XOR
gates, so subtraction is "add the inverted B plus 1"), a logic unit, barrel
shifters and a 4-input multiplexer per output bit that selects the result by
the 4-bit operation code. The flags come out of gates too: Z from an OR tree,
N from bit 15, C from the adder's carry out (inverted for subtraction, so C
means borrow), V from the carry into and out of the top bit.

`aluRef` in the same file computes the same thing with JavaScript arithmetic.
`tests/logic.test.ts` compares the two for every operation: exhaustively for
4-bit and 8-bit ALUs built by the same function (every operation × every
input pair × carry, 2.1 million cases at 8 bits), and at 16 bits on boundary
values plus 30,000 random cases; `tests/aluBench.test.ts` adds 2,000 more.
The CPU never uses `aluRef` in precise mode: every ALU operation the precise
CPU performs is the NAND network settling.

## L3: memory — what is gates and what is not

The gate-level sequential chips (SR latch, D latch, edge-triggered D
flip-flop, register, counter, 8 × 4-bit RAM) exist and are tested, and the
Circuit Lab and the Journey chapters let you build and clock them.

**The CPU's registers and its 64K-word memory are not simulated as gates.**
They are arrays (`Uint16Array`) in `src/core/machine/machine.ts`. Built the
way the 8 × 4-bit RAM chip above is built, 64K words of 16 bits would take
about 20 million NAND gates, which could not run a program at a usable speed
in a browser. The precise CPU
therefore uses gates for the ALU and the microcode sequence for everything
else; `docs/LIMITATIONS.md` lists this.

## L4: the CPU — two executors, one machine

Both executors share one architectural state (`Machine`: registers, FLAGS,
memory, devices, cycle and instruction counters).

**Precise CPU** (`src/core/cpu/micro.ts`): executes the microcode
(`src/core/cpu/microcode.ts`) one clock cycle at a time. In each cycle one
micro-operation drives the X and Y buses from registers, lets the gate ALU
compute, and latches the result into destination registers; memory is reached
through MAR and MDR. Every instruction starts with 3 fetch/decode cycles; a
trap takes 12 cycles; `MUL` is 16 shift-and-add rounds. Each cycle can be
recorded (stage, register transfer, ALU inputs and outputs) — the CPU
observatory and the 13 + 7 trace display these records.

**Fast CPU** (`src/core/cpu/fast.ts`): executes whole instructions with
JavaScript arithmetic, using precomputed decode tables. It charges each
instruction the number of cycles its microcode takes, and it advances devices
at the same instruction boundaries, so both executors agree on time.

`tests/differential.test.ts` runs 1,200 random programs (ALU, memory, stack,
branches, I/O, faults, interrupts) on both executors and requires identical
registers, flags, PC, memory, I/O, cycle counts and instruction counts; it
also switches executors in the middle of a run. The virtual computer can be
switched between the two while it runs.

## Devices

`src/core/machine/devices.ts`, reached through `IN`/`OUT` (port table in
`docs/ISA.md`):

- **Serial line** — words out and in; the bare-metal programs and the tests
  read their output here.
- **Timer** — a tick every *period × 16* cycles, optionally an interrupt on
  vector 8. DAWN sets the period to 8,333, which is 60 ticks per second of
  machine time at the nominal 8 MHz.
- **Keyboard** — a character buffer (interrupt on vector 9) and a bit set of
  keys currently held down (for games).
- **Disk** — 2,048 blocks of 256 words (512K words), read and written a block
  at a time through a 256-word buffer. In the browser the disk is saved in
  IndexedDB.
- **Display** — text mode (80 × 25 cells at `F000`), picture mode (160 × 100
  pixels, 16 colours, at `E000`) or text over picture; a 16-entry palette of
  12-bit colours; border colour; cursor.
- **Sound** — a tone of a given frequency and duration (played with Web Audio
  in the browser).
- **Random numbers** — a 16-bit xorshift generator.
- **Interrupt controller** — pending bits, mask, acknowledge.
- **Power** — power off or reset from software.

Device time only advances at instruction boundaries and during `WAIT`, using
the cycle count at the start of the instruction. That rule is what makes the
two CPUs give identical results for programs that use interrupts.
