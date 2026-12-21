# Z16 — the instruction set

Z16 is the CPU of this computer: a 16-bit machine with 8 registers, word
addressing (65,536 words of 16 bits) and 13 groups of instructions. The single
source of truth is `src/core/isa/isa.ts`; the assembler, the disassembler and
both CPUs read their tables from it. The tables on this page marked
"generated" are produced from that code by `tests/docs.test.ts`, which fails if
they no longer match.

## Registers

| Register | Use |
|---|---|
| `R0`–`R5` | general purpose (`R0` carries return values and system-call numbers) |
| `FP` (`R6`) | frame pointer by convention (the SEED compiler uses it) |
| `SP` (`R7`) | stack pointer; the stack grows down. There are two: USP in user mode and KSP in kernel mode, swapped on traps |
| `PC` | program counter (not directly addressable) |
| `FLAGS` | `Z`=1 `C`=2 `N`=4 `V`=8 condition flags, `IE`=16 interrupts enabled, `U`=32 user mode |
| `CAUSE`, `FADDR` | set by a trap: vector number and faulting address |

## Instruction word

```
 15 ... 12 | 11 .. 9 | 8 .. 6 | 5 ......... 0
   major   |   rd    |   rs   |    minor
```

`major` picks the instruction group, `rd` and `rs` are register numbers, and
`minor` is the ALU function, the address mode, the branch condition (bit 4 =
"target in a register"), the port number or the special register. An
instruction that needs a 16-bit constant — an immediate, an address, a jump
target — is followed by one extra word.

`major`: 0 SYS · 1 ALU · 2 ALU-immediate · 3 LD · 4 ST · 5 STACK · 6 JMP ·
7 CALL · 8 RET · 9 IN · A OUT · B MFSR · C MTSR. Codes D–F are illegal and
trap.

## Instructions (generated)

Clock cycles include the three fetch/decode cycles every instruction starts
with. They come from the microcode (`src/core/cpu/microcode.ts`): the precise
CPU executes exactly these cycles, and the fast CPU charges the same number, so
both report the same time.

<!-- gen:isa-forms -->
| Form | Example | Machine code | Words | Clock cycles | Kernel only | Effect |
|---|---|---|---|---|---|---|
| `NOP` | `NOP` | 0000 | 1 | 4 |  | nothing |
| `HALT` | `HALT` | 0001 | 1 | 4 | yes | stop the CPU |
| `WAIT` | `WAIT` | 0002 | 1 | 4 | yes | idle (counting cycles) until an enabled interrupt is pending |
| `EI · DI` | `EI` | 0003 | 1 | 4 | yes | set / clear the interrupt-enable flag IE |
| `SYS` | `SYS` | 0005 | 1 | 15 |  | system call: trap through vector 5 |
| `IRET` | `IRET` | 0006 | 1 | 10 | yes | return from a trap: pop PC and FLAGS (mode and IE come back with FLAGS) |
| `BRK` | `BRK` | 0007 | 1 | 15 |  | breakpoint trap through vector 6 |
| `op Rd, Rs` | `ADD R0, R1` | 1041 | 1 | 4 |  | Rd ← Rd op Rs — op: MOV ADD ADC SUB SBC AND OR XOR SHL SHR SAR CMP TEST |
| `op Rd, imm` | `ADD R0, 7` | 2001 0007 | 2 | 6 |  | Rd ← Rd op imm (the immediate is the second word) |
| `NOT Rd · NEG Rd` | `NOT R2` | 140D | 1 | 4 |  | Rd ← ~Rd · Rd ← 0 − Rd |
| `MUL Rd, Rs` | `MUL R0, R2` | 108F | 1 | 55 |  | Rd ← low 16 bits of Rd × Rs (16 shift-and-add rounds in microcode) |
| `MUL Rd, imm` | `MUL R0, 3` | 200F 0003 | 2 | 57 |  | Rd ← low 16 bits of Rd × imm |
| `LD Rd, [Rs]` | `LD R2, [R1]` | 3440 | 1 | 6 |  | Rd ← M[Rs] |
| `LD Rd, [Rs ± off]` | `LD R2, [FP - 1]` | 3581 FFFF | 2 | 8 |  | Rd ← M[Rs + off] |
| `LD Rd, [addr]` | `LD R2, [0x2000]` | 3402 2000 | 2 | 8 |  | Rd ← M[addr] |
| `ST [Rs], Rd` | `ST [R1], R2` | 4440 | 1 | 6 |  | M[Rs] ← Rd |
| `ST [Rs ± off], Rd` | `ST [FP - 1], R2` | 4581 FFFF | 2 | 8 |  | M[Rs + off] ← Rd |
| `ST [addr], Rd` | `ST [0x2000], R2` | 4402 2000 | 2 | 8 |  | M[addr] ← Rd |
| `PUSH Rd` | `PUSH R3` | 5600 | 1 | 7 |  | SP ← SP − 1; M[SP] ← Rd |
| `POP Rd` | `POP R4` | 5801 | 1 | 7 |  | Rd ← M[SP]; SP ← SP + 1 |
| `Jcc target` | `JZ 0x1234` | 6001 1234 | 2 | 6 |  | if the condition holds: PC ← target (JMP = always) |
| `Jcc Rd` | `JMP R3` | 6610 | 1 | 4 |  | if the condition holds: PC ← Rd |
| `CALL target` | `CALL 0x1234` | 7000 1234 | 2 | 11 |  | push the return address; PC ← target |
| `CALL Rd` | `CALL R3` | 7610 | 1 | 9 |  | push the return address; PC ← Rd |
| `RET` | `RET` | 8000 | 1 | 7 |  | pop PC |
| `IN Rd, port` | `IN R1, 0x10` | 9210 | 1 | 5 | yes | Rd ← port (0–63) |
| `OUT port, Rd` | `OUT 0x00, R1` | A200 | 1 | 5 | yes | port ← Rd |
| `MFSR Rd, sr` | `MFSR R0, FLAGS` | B000 | 1 | 4 | except FLAGS | Rd ← special register (FLAGS USP KSP CAUSE FADDR) |
| `MTSR sr, Rd` | `MTSR FLAGS, R0` | C000 | 1 | 4 | yes | special register ← Rd |
<!-- /gen:isa-forms -->

Flags: every ALU function except `MOV` writes `Z`, `N`, `C` and `V`.
`ADD`/`ADC`/`SUB`/`SBC`/`CMP`/`NEG` produce a real carry and overflow; shifts
put the last bit shifted out in `C`; the logic functions clear `C` and `V`.
After `SUB` and `CMP`, `C` means borrow (unsigned "below"). Shift counts are
taken from the low 4 bits of the second operand. `CMP` and `TEST`
compute `SUB` and `AND` without writing `Rd`. There is no divide instruction:
SEED's `/` and `%` call a shift-and-subtract routine (`src/core/seed/runtime.ts`).

## Branch conditions (generated)

<!-- gen:isa-conds -->
| Code | Mnemonic | Also accepted | Jumps when | Meaning after CMP a, b |
|---|---|---|---|---|
| 0 | `JMP` | JAL | always |  |
| 1 | `JZ` | JEQ JE | Z | equal / zero |
| 2 | `JNZ` | JNE | !Z | not equal |
| 3 | `JC` | JCS JB JLO | C | unsigned below (borrow) |
| 4 | `JNC` | JCC JAE JHS | !C | unsigned above or equal |
| 5 | `JN` | JMI | N | negative |
| 6 | `JNN` | JPL | !N | not negative |
| 7 | `JV` | JVS | V | signed overflow |
| 8 | `JNV` | JVC | !V | no signed overflow |
| 9 | `JLT` |  | N ≠ V | signed less |
| 10 | `JGE` |  | N = V | signed greater or equal |
| 11 | `JLE` |  | Z or N ≠ V | signed less or equal |
| 12 | `JGT` |  | !Z and N = V | signed greater |
| 13 | `JBE` | JLS | C or Z | unsigned below or equal |
| 14 | `JA` | JHI | !C and !Z | unsigned above |
<!-- /gen:isa-conds -->

## Memory map (generated)

Addresses are word addresses. In user mode (`U` set) any access below `6000`
is a protection fault, and writes to the ROM always fault.

<!-- gen:isa-memory -->
| Words | Contents | Accessible in |
|---|---|---|
| 0000–03FF | boot ROM (writes fault) | kernel |
| 0400–040F | interrupt vector table (16 handler addresses) | kernel |
| 0410–5FFF | kernel code and data; kernel stack grows down from 6000 | kernel |
| 6000–DFFF | user programs; user stack grows down from E000 | user and kernel |
| E000–EF9F | picture memory: 160 × 100 pixels, 4 bits each, 40 words per row | user and kernel |
| F000–F7CF | text screen: 80 × 25 cells, one word each (bg << 12 | fg << 8 | char) | user and kernel |
<!-- /gen:isa-memory -->

## I/O ports (generated)

`IN` and `OUT` reach 64 ports; both are kernel-only.

<!-- gen:isa-ports -->
| Port | Name | Use |
|---|---|---|
| 0x00 | SERIAL_DATA | out: send a word on the serial line · in: next received word |
| 0x01 | SERIAL_STATUS | in: 1 when a received word is waiting |
| 0x08 | TIMER_CTRL | bit 0: timer runs (one tick every period × 16 cycles) · bit 1: each tick raises vector 8 |
| 0x09 | TIMER_PERIOD | timer period in units of 16 clock cycles |
| 0x0A | TIMER_TICKS | number of timer interrupts so far (writable) |
| 0x0B | TIMER_CYC_LO | in: low word of the cycle counter (latches the high word) |
| 0x0C | TIMER_CYC_HI | in: high word latched by the last TIMER_CYC_LO read |
| 0x10 | KBD_STATUS | in: number of characters in the keyboard buffer |
| 0x11 | KBD_DATA | in: next character from the keyboard buffer (0 if empty) |
| 0x12 | KBD_KEYS | in: bit set of keys held down now (arrows, space, enter, W A S D, …) |
| 0x13 | KBD_CTRL | bit 0: keyboard interrupts on vector 9 |
| 0x18 | DISK_BLOCK | block number for the next command |
| 0x19 | DISK_CMD | out 1: read the block into the buffer · out 2: write the buffer to the block |
| 0x1A | DISK_DATA | next word of the 256-word block buffer (index advances) |
| 0x1B | DISK_STATUS | in: bit 0 ready, bit 1 error |
| 0x1C | DISK_INDEX | position in the block buffer |
| 0x1D | DISK_SIZE | in: number of blocks on the disk |
| 0x20 | DISP_MODE | 1 text · 2 picture · 3 text over picture |
| 0x21 | DISP_CURSOR | text cursor position (row × 80 + column) |
| 0x22 | DISP_BORDER | border colour (0–15) |
| 0x24 | PAL_INDEX | palette entry to read or write (0–15) |
| 0x25 | PAL_DATA | colour of that entry, 12-bit 0xRGB |
| 0x28 | SND_FREQ | tone frequency in Hz |
| 0x29 | SND_DUR | out: play the tone for this many milliseconds |
| 0x30 | RNG | in: next pseudo-random word (xorshift) · out: seed |
| 0x38 | INT_PENDING | in: pending interrupt bits (bit n = vector n) |
| 0x39 | INT_ACK | out: clear these pending bits |
| 0x3A | INT_MASK | enabled interrupt bits |
| 0x3C | CPUID | in: 0x5A16 |
| 0x3D | MEMSIZE | in: memory size in K words (64) |
| 0x3F | POWER | out 1: power off · out 2: reset |
<!-- /gen:isa-ports -->

## Traps and interrupts (generated)

A trap — an interrupt, a fault, `SYS` or `BRK` — runs 12 microcode cycles:
save FLAGS, enter kernel mode with interrupts off, switch to the kernel stack,
push FLAGS and PC, record `CAUSE` (and `FADDR` for memory faults), load the
handler address from the vector table at `0400 + n` and jump. `IRET` undoes
it. A vector that holds 0 halts the machine with "unhandled trap".

Faults are precise: an instruction that faults has changed no register, so
the handler sees the machine exactly as it was before the instruction and
`IRET` can run it again.

<!-- gen:isa-vectors -->
| Vector | Cause |
|---|---|
| 1 | ILLEGAL |
| 2 | PRIV |
| 3 | PROT |
| 4 | BUS |
| 5 | SYSCALL |
| 6 | BREAK |
| 8 | TIMER |
| 9 | KEYBOARD |
<!-- /gen:isa-vectors -->

Interrupts are taken between instructions when `IE` is set and
`pending & mask` is not zero (bit n = vector n); the handler acknowledges with
`OUT INT_ACK`.

## Assembly language (ZASM)

The assembler (`src/core/asm/assembler.ts`) works in two passes: the first
assigns addresses to labels, the second encodes. It accepts:

- labels `name:`; local labels `@name:` belong to the last ordinary label;
- constants `NAME = expr` or `NAME .equ expr`;
- expressions with `+ - * / % & | ^ << >>`, unary `- ~`, parentheses,
  character literals `'A'`, `$` for the current address, and decimal, `0x`
  hexadecimal and `0b` binary numbers;
- directives `.org`, `.word`/`.dw`, `.string`/`.asciz` (zero-terminated, one
  character per word), `.ascii`, `.space`/`.zero`/`.res`, `.entry`, and
  `.loc`/`.noloc`/`.file` (source-line information emitted by the compiler);
- comments after `;` or `//`.

The disassembler (`src/core/asm/disassembler.ts`) turns words back into text.
`tests/asm.test.ts` walks all 65,536 words and checks that each of the 2,569
canonical encodings of a legal instruction disassembles to a line that the
assembler turns back into the same machine code.
