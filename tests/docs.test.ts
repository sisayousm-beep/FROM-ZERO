/**
 * The documentation must describe the code as it is. Tables in docs/*.md that
 * state facts of the machine (instruction encodings and clock counts, ports,
 * the memory map, NAND counts, system calls, shell commands, keywords) sit
 * between `<!-- gen:NAME -->` and `<!-- /gen:NAME -->` markers and are
 * generated here from the code itself. This test fails when a table and the
 * code disagree; `FZ_WRITE_DOCS=1 npx vitest run tests/docs.test.ts`
 * rewrites the tables.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assemble } from '../src/core/asm/assembler';
import { COST } from '../src/core/cpu/microcode';
import {
  classify,
  COND_JUMP_NAMES,
  isPrivileged,
  JUMP_ALIASES,
  MEM,
  PORT,
  VEC_NAMES,
} from '../src/core/isa/isa';
import * as chips from '../src/core/logic/chips';
import { LOW, Netlist } from '../src/core/logic/netlist';
import { KEYWORDS } from '../src/core/seed/lexer';
import { TARGETS } from '../src/core/seed/runtime';
import { PROGRAMS, SYSTEM_SOURCES } from '../src/sys/build';

const hex4 = (v: number) => v.toString(16).toUpperCase().padStart(4, '0');
const table = (head: string[], rows: (string | number)[][]) =>
  [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');

// ── ISA ─────────────────────────────────────────────────────────────

const FORMS: [string, string, string][] = [
  ['NOP', 'NOP', 'nothing'],
  ['HALT', 'HALT', 'stop the CPU'],
  ['WAIT', 'WAIT', 'idle (counting cycles) until an enabled interrupt is pending'],
  ['EI · DI', 'EI', 'set / clear the interrupt-enable flag IE'],
  ['SYS', 'SYS', 'system call: trap through vector 5'],
  ['IRET', 'IRET', 'return from a trap: pop PC and FLAGS (mode and IE come back with FLAGS)'],
  ['BRK', 'BRK', 'breakpoint trap through vector 6'],
  ['op Rd, Rs', 'ADD R0, R1', 'Rd ← Rd op Rs — op: MOV ADD ADC SUB SBC AND OR XOR SHL SHR SAR CMP TEST'],
  ['op Rd, imm', 'ADD R0, 7', 'Rd ← Rd op imm (the immediate is the second word)'],
  ['NOT Rd · NEG Rd', 'NOT R2', 'Rd ← ~Rd · Rd ← 0 − Rd'],
  ['MUL Rd, Rs', 'MUL R0, R2', 'Rd ← low 16 bits of Rd × Rs (16 shift-and-add rounds in microcode)'],
  ['MUL Rd, imm', 'MUL R0, 3', 'Rd ← low 16 bits of Rd × imm'],
  ['LD Rd, [Rs]', 'LD R2, [R1]', 'Rd ← M[Rs]'],
  ['LD Rd, [Rs ± off]', 'LD R2, [FP - 1]', 'Rd ← M[Rs + off]'],
  ['LD Rd, [addr]', 'LD R2, [0x2000]', 'Rd ← M[addr]'],
  ['ST [Rs], Rd', 'ST [R1], R2', 'M[Rs] ← Rd'],
  ['ST [Rs ± off], Rd', 'ST [FP - 1], R2', 'M[Rs + off] ← Rd'],
  ['ST [addr], Rd', 'ST [0x2000], R2', 'M[addr] ← Rd'],
  ['PUSH Rd', 'PUSH R3', 'SP ← SP − 1; M[SP] ← Rd'],
  ['POP Rd', 'POP R4', 'Rd ← M[SP]; SP ← SP + 1'],
  ['Jcc target', 'JZ 0x1234', 'if the condition holds: PC ← target (JMP = always)'],
  ['Jcc Rd', 'JMP R3', 'if the condition holds: PC ← Rd'],
  ['CALL target', 'CALL 0x1234', 'push the return address; PC ← target'],
  ['CALL Rd', 'CALL R3', 'push the return address; PC ← Rd'],
  ['RET', 'RET', 'pop PC'],
  ['IN Rd, port', 'IN R1, 0x10', 'Rd ← port (0–63)'],
  ['OUT port, Rd', 'OUT 0x00, R1', 'port ← Rd'],
  ['MFSR Rd, sr', 'MFSR R0, FLAGS', 'Rd ← special register (FLAGS USP KSP CAUSE FADDR)'],
  ['MTSR sr, Rd', 'MTSR FLAGS, R0', 'special register ← Rd'],
];

function isaForms(): string {
  const rows = FORMS.map(([form, example, effect]) => {
    const a = assemble(`.org 0x1000\n${example}\n`);
    if (!a.ok) throw new Error(`${example}: ${a.errors[0].message}`);
    const words = [...a.memory].sort((x, y) => x[0] - y[0]).map(([, w]) => w);
    const w = words[0];
    const mfsrNote = classify(w) === 'mfsr' ? 'other than FLAGS' : '';
    return [`\`${form}\``, `\`${example}\``, words.map(hex4).join(' '), words.length, COST[w], isPrivileged(w) ? 'yes' : mfsrNote ? 'except FLAGS' : '', effect];
  });
  return table(['Form', 'Example', 'Machine code', 'Words', 'Clock cycles', 'Kernel only', 'Effect'], rows);
}

const COND_TEXT = ['always', 'Z', '!Z', 'C', '!C', 'N', '!N', 'V', '!V', 'N ≠ V', 'N = V', 'Z or N ≠ V', '!Z and N = V', 'C or Z', '!C and !Z'];
const COND_MEANING = [
  '',
  'equal / zero',
  'not equal',
  'unsigned below (borrow)',
  'unsigned above or equal',
  'negative',
  'not negative',
  'signed overflow',
  'no signed overflow',
  'signed less',
  'signed greater or equal',
  'signed less or equal',
  'signed greater',
  'unsigned below or equal',
  'unsigned above',
];

function isaConds(): string {
  const rows = COND_JUMP_NAMES.map((name, c) => {
    const aliases = Object.entries(JUMP_ALIASES)
      .filter(([n, v]) => v === c && n !== name)
      .map(([n]) => n);
    return [c, `\`${name}\``, aliases.join(' '), COND_TEXT[c], COND_MEANING[c]];
  });
  return table(['Code', 'Mnemonic', 'Also accepted', 'Jumps when', 'Meaning after CMP a, b'], rows);
}

const PORT_TEXT: Record<string, string> = {
  SERIAL_DATA: 'out: send a word on the serial line · in: next received word',
  SERIAL_STATUS: 'in: 1 when a received word is waiting',
  TIMER_CTRL: 'bit 0: timer runs (one tick every period × 16 cycles) · bit 1: each tick raises vector 8',
  TIMER_PERIOD: 'timer period in units of 16 clock cycles',
  TIMER_TICKS: 'number of timer interrupts so far (writable)',
  TIMER_CYC_LO: 'in: low word of the cycle counter (latches the high word)',
  TIMER_CYC_HI: 'in: high word latched by the last TIMER_CYC_LO read',
  KBD_STATUS: 'in: number of characters in the keyboard buffer',
  KBD_DATA: 'in: next character from the keyboard buffer (0 if empty)',
  KBD_KEYS: 'in: bit set of keys held down now (arrows, space, enter, W A S D, …)',
  KBD_CTRL: 'bit 0: keyboard interrupts on vector 9',
  DISK_BLOCK: 'block number for the next command',
  DISK_CMD: 'out 1: read the block into the buffer · out 2: write the buffer to the block',
  DISK_DATA: 'next word of the 256-word block buffer (index advances)',
  DISK_STATUS: 'in: bit 0 ready, bit 1 error',
  DISK_INDEX: 'position in the block buffer',
  DISK_SIZE: 'in: number of blocks on the disk',
  DISP_MODE: '1 text · 2 picture · 3 text over picture',
  DISP_CURSOR: 'text cursor position (row × 80 + column)',
  DISP_BORDER: 'border colour (0–15)',
  PAL_INDEX: 'palette entry to read or write (0–15)',
  PAL_DATA: 'colour of that entry, 12-bit 0xRGB',
  SND_FREQ: 'tone frequency in Hz',
  SND_DUR: 'out: play the tone for this many milliseconds',
  RNG: 'in: next pseudo-random word (xorshift) · out: seed',
  INT_PENDING: 'in: pending interrupt bits (bit n = vector n)',
  INT_ACK: 'out: clear these pending bits',
  INT_MASK: 'enabled interrupt bits',
  CPUID: `in: 0x5A16`,
  MEMSIZE: 'in: memory size in K words (64)',
  POWER: 'out 1: power off · out 2: reset',
};

function isaPorts(): string {
  return table(
    ['Port', 'Name', 'Use'],
    Object.entries(PORT).map(([name, n]) => [`0x${n.toString(16).toUpperCase().padStart(2, '0')}`, name, PORT_TEXT[name] ?? '']),
  );
}

function isaMemory(): string {
  const rows: string[][] = [
    [`${hex4(MEM.ROM_START)}–${hex4(MEM.ROM_END - 1)}`, 'boot ROM (writes fault)', 'kernel'],
    [`${hex4(MEM.IVT_BASE)}–${hex4(MEM.KERNEL_START - 1)}`, 'interrupt vector table (16 handler addresses)', 'kernel'],
    [`${hex4(MEM.KERNEL_START)}–${hex4(MEM.KERNEL_STACK_TOP - 1)}`, `kernel code and data; kernel stack grows down from ${hex4(MEM.KERNEL_STACK_TOP)}`, 'kernel'],
    [`${hex4(MEM.USER_START)}–${hex4(MEM.USER_STACK_TOP - 1)}`, `user programs; user stack grows down from ${hex4(MEM.USER_STACK_TOP)}`, 'user and kernel'],
    [`${hex4(MEM.FB_START)}–${hex4(MEM.FB_START + MEM.FB_WORDS - 1)}`, 'picture memory: 160 × 100 pixels, 4 bits each, 40 words per row', 'user and kernel'],
    [`${hex4(MEM.TEXT_START)}–${hex4(MEM.TEXT_START + MEM.TEXT_WORDS - 1)}`, 'text screen: 80 × 25 cells, one word each (bg << 12 | fg << 8 | char)', 'user and kernel'],
  ];
  return table(['Words', 'Contents', 'Accessible in'], rows);
}

function isaVectors(): string {
  return table(
    ['Vector', 'Cause'],
    Object.entries(VEC_NAMES).map(([n, name]) => [n, name]),
  );
}

// ── hardware: NAND counts of the chip library ──────────────────────

function nandCount(build: (nl: Netlist) => void): number {
  const nl = new Netlist();
  build(nl);
  return nl.gateCount;
}

function hwChips(): string {
  const W = 16;
  const rows: [string, string, number][] = [
    ['NOT', 'L1', nandCount((nl) => chips.NOT(nl, nl.input()))],
    ['AND', 'L1', nandCount((nl) => chips.AND(nl, nl.input(), nl.input()))],
    ['OR', 'L1', nandCount((nl) => chips.OR(nl, nl.input(), nl.input()))],
    ['NOR', 'L1', nandCount((nl) => chips.NOR(nl, nl.input(), nl.input()))],
    ['XOR', 'L1', nandCount((nl) => chips.XOR(nl, nl.input(), nl.input()))],
    ['XNOR', 'L1', nandCount((nl) => chips.XNOR(nl, nl.input(), nl.input()))],
    ['MUX (2 → 1)', 'L1', nandCount((nl) => chips.MUX(nl, nl.input(), nl.input(), nl.input()))],
    ['DMUX (1 → 2)', 'L1', nandCount((nl) => chips.DMUX(nl, nl.input(), nl.input()))],
    ['DECODER (3 → 8)', 'L2', nandCount((nl) => chips.DECODER(nl, nl.inputs(3)))],
    ['ENCODER (8 → 3)', 'L2', nandCount((nl) => chips.ENCODER(nl, nl.inputs(8)))],
    ['HALF ADDER', 'L2', nandCount((nl) => chips.HALFADDER(nl, nl.input(), nl.input()))],
    ['FULL ADDER', 'L2', nandCount((nl) => chips.FULLADDER(nl, nl.input(), nl.input(), nl.input()))],
    ['ADDER (16-bit ripple carry)', 'L2', nandCount((nl) => chips.ADDER(nl, nl.inputs(W), nl.inputs(W), LOW))],
    ['INCREMENTER (16-bit)', 'L2', nandCount((nl) => chips.INCREMENTER(nl, nl.inputs(W)))],
    ['COMPARATOR (16-bit: =, <, >)', 'L2', nandCount((nl) => chips.COMPARATOR(nl, nl.inputs(W), nl.inputs(W)))],
    ['SHIFTER left (16-bit barrel)', 'L2', nandCount((nl) => chips.SHIFTER_LEFT(nl, nl.inputs(W), nl.inputs(4)))],
    ['SHIFTER right (16-bit barrel)', 'L2', nandCount((nl) => chips.SHIFTER_RIGHT(nl, nl.inputs(W), nl.inputs(4), nl.input()))],
    ['ALU (16-bit, 13 operations, Z C N V)', 'L2', nandCount((nl) => chips.ALU(nl, nl.inputs(W), nl.inputs(W), nl.inputs(4), nl.input()))],
    ['SR latch', 'L3', nandCount((nl) => chips.SRLATCH(nl, nl.input(), nl.input()))],
    ['D latch', 'L3', nandCount((nl) => chips.DLATCH(nl, nl.input(), nl.input()))],
    ['D flip-flop (edge-triggered)', 'L3', nandCount((nl) => chips.DFF(nl, nl.input(), nl.input()))],
    ['1-bit register', 'L3', nandCount((nl) => chips.BIT(nl, nl.input(), nl.input(), nl.input()))],
    ['16-bit register', 'L3', nandCount((nl) => chips.REGISTER(nl, nl.inputs(W), nl.input(), nl.input()))],
    ['16-bit counter (PC)', 'L3', nandCount((nl) => chips.COUNTER(nl, nl.inputs(W), nl.input(), nl.input(), nl.input(), nl.input()))],
    ['RAM 8 words × 4 bits', 'L3', nandCount((nl) => chips.RAM(nl, nl.inputs(4), nl.inputs(3), nl.input(), nl.input()))],
  ];
  return table(['Chip', 'Layer', 'NAND gates'], rows.map(([n, l, c]) => [n, l, c.toLocaleString('en')]));
}

// ── OS ──────────────────────────────────────────────────────────────

const SYS_TEXT: Record<string, string> = {
  EXIT: 'end the program with an exit code',
  PUTC: 'print one character',
  GETC: 'read one character (waits)',
  WRITE: 'print n characters from a buffer',
  POLL_KEY: 'next character, or −1 if none (does not wait)',
  KEYS: 'bit set of the keys held down',
  TICKS: 'timer ticks since boot (60 per second); R1 = 1 returns the upper 16 bits of the 32-bit count',
  OPEN: 'open a file (read / write / append)',
  CLOSE: 'close a file',
  READ: 'read words from a file',
  FWRITE: 'write words to a file',
  UNLINK: 'delete a file or an empty directory',
  MKDIR: 'make a directory',
  CHDIR: 'change the working directory',
  GETCWD: 'copy the working directory path',
  READDIR: 'the n-th entry of a directory',
  EXEC: 'run another program (the caller waits, up to 4 deep)',
  SYSINFO: 'machine and kernel counters',
  SBRK: 'grow the heap',
  DISPLAY: 'set the display mode (text / picture / both)',
  CLEAR: 'clear the text screen',
  COLOR: 'set text colours',
  GOTO: 'move the text cursor',
  RAND: 'a random number',
  SLEEP: 'wait n ticks',
  WAIT_TICK: 'wait for the next timer tick (frame pacing for games)',
  REBOOT: 'restart or power off',
  STAT: 'type, size and first block of a path',
  PALETTE: 'set a palette colour',
  BEEP: 'play a tone',
  GET_ARGS: 'copy the command-line arguments',
  RENAME: 'rename or move a file',
  LAST_EXIT: 'exit code of the last finished child program',
  KBHIT: 'number of characters waiting',
  HIST: 'shell command history kept by the kernel',
  GET_XY: 'text cursor position',
  CYCLES: 'machine clock cycles (low 16 bits)',
  SEEK: 'set the position in an open file',
};

const ioDawn = SYSTEM_SOURCES.find((s) => s.path === 'lib/io_dawn.sd')!.text;
const SYSCALLS = [...ioDawn.matchAll(/^const SYS_([A-Z_]+) = (\d+);/gm)].map((m) => ({ name: m[1], n: +m[2] }));

function osSyscalls(): string {
  return table(['No.', 'Name', 'Does'], SYSCALLS.map((s) => [s.n, `SYS_${s.name}`, SYS_TEXT[s.name] ?? '']));
}

const sh = SYSTEM_SOURCES.find((s) => s.path === 'bin/sh.sd')!.text;
function shellCommands(): string[][] {
  const out: string[][] = [];
  for (const line of sh.split('\n')) {
    const names = [...line.matchAll(/streq\(cmd, "([^"]+)"\)/g)].map((m) => m[1]);
    if (names.length && /if streq\(cmd/.test(line)) out.push(names);
  }
  return out;
}

function osShell(): string {
  return shellCommands()
    .map((names) => names.map((n) => `\`${n}\``).join(' / '))
    .join(' · ');
}

function osPrograms(): string {
  return table(
    ['Program', 'Kind', 'What it is', 'Source lines'],
    PROGRAMS.map((p) => [`/bin/${p.name}`, p.kind, p.title, p.source.split('\n').length]),
  );
}

// ── language ────────────────────────────────────────────────────────

function langKeywords(): string {
  return [...KEYWORDS].map((k) => `\`${k}\``).join(' ');
}

function langTargets(): string {
  const what: Record<string, string> = {
    bare: 'no operating system: the program owns the machine; output goes to the serial line and the text screen',
    dawn: 'a DAWN program in /bin: runs in user mode and asks the kernel through system calls',
    kernel: 'the DAWN kernel itself (kernel mode, interrupt handlers)',
    none: 'no start-up code and no library (for tests of the compiler alone)',
  };
  return table(['Target', 'Loaded at', 'Use'], Object.entries(TARGETS).map(([k, t]) => [`\`${k}\``, hex4(t.origin), what[k] ?? '']));
}

// ── the check ───────────────────────────────────────────────────────

const BLOCKS: Record<string, { file: string; make: () => string }> = {
  'isa-forms': { file: 'docs/ISA.md', make: isaForms },
  'isa-conds': { file: 'docs/ISA.md', make: isaConds },
  'isa-ports': { file: 'docs/ISA.md', make: isaPorts },
  'isa-memory': { file: 'docs/ISA.md', make: isaMemory },
  'isa-vectors': { file: 'docs/ISA.md', make: isaVectors },
  'hw-chips': { file: 'docs/HARDWARE.md', make: hwChips },
  'os-syscalls': { file: 'docs/OS.md', make: osSyscalls },
  'os-shell': { file: 'docs/OS.md', make: osShell },
  'os-programs': { file: 'docs/OS.md', make: osPrograms },
  'lang-keywords': { file: 'docs/LANGUAGE.md', make: langKeywords },
  'lang-targets': { file: 'docs/LANGUAGE.md', make: langTargets },
};

describe('documentation matches the code', () => {
  it('every port and every system call has a description', () => {
    expect(Object.keys(PORT).filter((p) => !PORT_TEXT[p])).toEqual([]);
    expect(SYSCALLS.length).toBeGreaterThan(30);
    expect(SYSCALLS.filter((s) => !SYS_TEXT[s.name]).map((s) => s.name)).toEqual([]);
    expect(shellCommands().flat()).toEqual(expect.arrayContaining(['help', 'clear', 'ls', 'cd', 'mkdir', 'cat', 'echo', 'rm', 'run', 'mem', 'sysinfo', 'reboot']));
  });

  for (const [name, b] of Object.entries(BLOCKS)) {
    it(`${b.file}: table "${name}"`, () => {
      const text = readFileSync(b.file, 'utf8');
      const open = `<!-- gen:${name} -->`;
      const close = `<!-- /gen:${name} -->`;
      const i = text.indexOf(open);
      const j = text.indexOf(close);
      expect(i, `${b.file} has no ${open} marker`).toBeGreaterThanOrEqual(0);
      expect(j).toBeGreaterThan(i);
      const want = `${open}\n${b.make()}\n${close}`;
      const have = text.slice(i, j + close.length);
      if (have !== want && process.env.FZ_WRITE_DOCS) {
        writeFileSync(b.file, text.slice(0, i) + want + text.slice(j + close.length));
        return;
      }
      expect(have, `${b.file} "${name}" is out of date — run FZ_WRITE_DOCS=1 npx vitest run tests/docs.test.ts`).toBe(want);
    });
  }
});
