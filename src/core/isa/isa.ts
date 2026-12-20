/**
 * Z16 instruction set architecture — the single source of truth shared by
 * the assembler, disassembler, both CPU executors and the documentation.
 *
 * Word size 16 bits, word-addressed memory (65 536 words).
 *
 *   15..12  major opcode
 *   11..9   rd   (destination / single register operand)
 *    8..6   rs   (source register)
 *    5..0   minor (ALU function, address mode, condition, port, special reg)
 *
 * Instructions that need a 16-bit constant (immediate, address or jump
 * target) are followed by one extra word.
 */
import { ALUOP } from '../logic/chips';

export const MAJOR = {
  SYS: 0x0,
  ALU: 0x1,
  ALUI: 0x2,
  LD: 0x3,
  ST: 0x4,
  STACK: 0x5,
  JMP: 0x6,
  CALL: 0x7,
  RET: 0x8,
  IN: 0x9,
  OUT: 0xa,
  MFSR: 0xb,
  MTSR: 0xc,
} as const;

/** Minor codes of the SYS group. */
export const SYSOP = { NOP: 0, HALT: 1, WAIT: 2, EI: 3, DI: 4, SYS: 5, IRET: 6, BRK: 7 } as const;
export const SYSOP_NAMES = ['NOP', 'HALT', 'WAIT', 'EI', 'DI', 'SYS', 'IRET', 'BRK'];

/** ALU instruction functions (minor of ALU / ALUI). */
export const FN = {
  MOV: 0,
  ADD: 1,
  ADC: 2,
  SUB: 3,
  SBC: 4,
  AND: 5,
  OR: 6,
  XOR: 7,
  SHL: 8,
  SHR: 9,
  SAR: 10,
  CMP: 11,
  TEST: 12,
  NOT: 13,
  NEG: 14,
  MUL: 15,
} as const;
export const FN_NAMES = ['MOV', 'ADD', 'ADC', 'SUB', 'SBC', 'AND', 'OR', 'XOR', 'SHL', 'SHR', 'SAR', 'CMP', 'TEST', 'NOT', 'NEG', 'MUL'];

/** ALU function code used by each instruction function. */
export const FN_ALU: number[] = [
  ALUOP.PASSB, ALUOP.ADD, ALUOP.ADC, ALUOP.SUB, ALUOP.SBC, ALUOP.AND, ALUOP.OR, ALUOP.XOR,
  ALUOP.SHL, ALUOP.SHR, ALUOP.SAR, ALUOP.SUB, ALUOP.AND, ALUOP.NOT, ALUOP.SUB, ALUOP.PASSA,
];
/** Functions that write their result to rd. */
export const FN_WRITES = FN_NAMES.map((_, f) => f !== FN.CMP && f !== FN.TEST);
/** Functions that update the condition flags. */
export const FN_FLAGS = FN_NAMES.map((_, f) => f !== FN.MOV);

/** Load/store address modes (minor). */
export const AMODE = { REG: 0, REGOFF: 1, ABS: 2 } as const;

export const STACKOP = { PUSH: 0, POP: 1 } as const;

/** Branch conditions (minor bits 3..0). Bit 4 set = target in register rd. */
export const COND = {
  AL: 0, EQ: 1, NE: 2, CS: 3, CC: 4, MI: 5, PL: 6, VS: 7, VC: 8, LT: 9, GE: 10, LE: 11, GT: 12, BE: 13, A: 14,
} as const;
export const COND_JUMP_NAMES = ['JMP', 'JZ', 'JNZ', 'JC', 'JNC', 'JN', 'JNN', 'JV', 'JNV', 'JLT', 'JGE', 'JLE', 'JGT', 'JBE', 'JA'];
/** Accepted aliases → condition code. */
export const JUMP_ALIASES: Record<string, number> = {
  JMP: 0, JAL: 0,
  JZ: 1, JEQ: 1, JE: 1,
  JNZ: 2, JNE: 2,
  JC: 3, JCS: 3, JB: 3, JLO: 3,
  JNC: 4, JCC: 4, JAE: 4, JHS: 4,
  JN: 5, JMI: 5,
  JNN: 6, JPL: 6,
  JV: 7, JVS: 7,
  JNV: 8, JVC: 8,
  JLT: 9, JGE: 10, JLE: 11, JGT: 12,
  JBE: 13, JLS: 13,
  JA: 14, JHI: 14,
};

/** Condition flags in the FLAGS register. */
export const F = { Z: 1, C: 2, N: 4, V: 8, IE: 16, U: 32 } as const;

/** Evaluate a branch condition against FLAGS. */
export function condHolds(cond: number, flags: number): boolean {
  const z = flags & F.Z ? 1 : 0;
  const c = flags & F.C ? 1 : 0;
  const n = flags & F.N ? 1 : 0;
  const v = flags & F.V ? 1 : 0;
  switch (cond) {
    case 0: return true;
    case 1: return z === 1;
    case 2: return z === 0;
    case 3: return c === 1;
    case 4: return c === 0;
    case 5: return n === 1;
    case 6: return n === 0;
    case 7: return v === 1;
    case 8: return v === 0;
    case 9: return n !== v;
    case 10: return n === v;
    case 11: return z === 1 || n !== v;
    case 12: return z === 0 && n === v;
    case 13: return c === 1 || z === 1;
    case 14: return c === 0 && z === 0;
    default: return false;
  }
}

/** Precomputed table cond×flags(4 bits) → 0/1. Patchable by the fault-injection suite. */
export const COND_TABLE = new Uint8Array(16 * 16);
export function rebuildCondTable(): void {
  for (let c = 0; c < 16; c++) for (let f = 0; f < 16; f++) COND_TABLE[c * 16 + f] = condHolds(c, f) ? 1 : 0;
}
rebuildCondTable();

/** Special registers for MFSR / MTSR. */
export const SR = { FLAGS: 0, USP: 1, KSP: 2, CAUSE: 3, FADDR: 4 } as const;
export const SR_NAMES = ['FLAGS', 'USP', 'KSP', 'CAUSE', 'FADDR'];

/** Interrupt / trap vector numbers. The vector table lives at IVT_BASE. */
export const VEC = { ILLEGAL: 1, PRIV: 2, PROT: 3, BUS: 4, SYSCALL: 5, BREAK: 6, TIMER: 8, KEYBOARD: 9 } as const;
export const VEC_NAMES: Record<number, string> = {
  1: 'ILLEGAL', 2: 'PRIV', 3: 'PROT', 4: 'BUS', 5: 'SYSCALL', 6: 'BREAK', 8: 'TIMER', 9: 'KEYBOARD',
};

/** Memory map (word addresses). */
export const MEM = {
  ROM_START: 0x0000,
  ROM_END: 0x0400, // exclusive
  IVT_BASE: 0x0400,
  KERNEL_START: 0x0410,
  USER_START: 0x6000, // user mode may only touch addresses >= USER_START
  USER_STACK_TOP: 0xe000, // initial user SP (stack grows down)
  FB_START: 0xe000, // framebuffer: 160×100 pixels, 4 bits each, 40 words per row
  FB_WORDS: 4000,
  TEXT_START: 0xf000, // text buffer: 80×25 cells, one word per cell
  TEXT_WORDS: 2000,
  KERNEL_STACK_TOP: 0x6000,
  SIZE: 0x10000,
} as const;

export const SCREEN = { W: 160, H: 100, COLS: 80, ROWS: 25 } as const;

/** I/O port numbers. */
export const PORT = {
  SERIAL_DATA: 0x00,
  SERIAL_STATUS: 0x01,
  TIMER_CTRL: 0x08,
  TIMER_PERIOD: 0x09,
  TIMER_TICKS: 0x0a,
  TIMER_CYC_LO: 0x0b,
  TIMER_CYC_HI: 0x0c,
  KBD_STATUS: 0x10,
  KBD_DATA: 0x11,
  KBD_KEYS: 0x12,
  KBD_CTRL: 0x13,
  DISK_BLOCK: 0x18,
  DISK_CMD: 0x19,
  DISK_DATA: 0x1a,
  DISK_STATUS: 0x1b,
  DISK_INDEX: 0x1c,
  DISK_SIZE: 0x1d,
  DISP_MODE: 0x20,
  DISP_CURSOR: 0x21,
  DISP_BORDER: 0x22,
  PAL_INDEX: 0x24,
  PAL_DATA: 0x25,
  SND_FREQ: 0x28,
  SND_DUR: 0x29,
  RNG: 0x30,
  INT_PENDING: 0x38,
  INT_ACK: 0x39,
  INT_MASK: 0x3a,
  CPUID: 0x3c,
  MEMSIZE: 0x3d,
  POWER: 0x3f,
} as const;
export const PORT_NAMES: Record<number, string> = Object.fromEntries(Object.entries(PORT).map(([k, v]) => [v, k]));

export const CPUID_VALUE = 0x5a16;

/** Encode helpers. */
export function enc(major: number, rd: number, rs: number, minor: number): number {
  return ((major & 15) << 12) | ((rd & 7) << 9) | ((rs & 7) << 6) | (minor & 63);
}
export function fieldMajor(w: number): number { return (w >>> 12) & 15; }
export function fieldRd(w: number): number { return (w >>> 9) & 7; }
export function fieldRs(w: number): number { return (w >>> 6) & 7; }
export function fieldMinor(w: number): number { return w & 63; }

export type InstrClass =
  | 'nop' | 'halt' | 'wait' | 'ei' | 'di' | 'sys' | 'iret' | 'brk'
  | 'alu' | 'alui' | 'mul' | 'muli'
  | 'ld' | 'st' | 'push' | 'pop'
  | 'jmp' | 'jmpr' | 'call' | 'callr' | 'ret'
  | 'in' | 'out' | 'mfsr' | 'mtsr' | 'illegal';

/** Static decode: classify an instruction word. */
export function classify(w: number): InstrClass {
  const major = fieldMajor(w);
  const minor = fieldMinor(w);
  switch (major) {
    case MAJOR.SYS:
      return (['nop', 'halt', 'wait', 'ei', 'di', 'sys', 'iret', 'brk'] as InstrClass[])[minor] ?? 'illegal';
    case MAJOR.ALU:
      if (minor > 15) return 'illegal';
      return minor === FN.MUL ? 'mul' : 'alu';
    case MAJOR.ALUI:
      if (minor > 15 || minor === FN.NOT || minor === FN.NEG) return 'illegal';
      return minor === FN.MUL ? 'muli' : 'alui';
    case MAJOR.LD:
      return minor <= 2 ? 'ld' : 'illegal';
    case MAJOR.ST:
      return minor <= 2 ? 'st' : 'illegal';
    case MAJOR.STACK:
      return minor === 0 ? 'push' : minor === 1 ? 'pop' : 'illegal';
    case MAJOR.JMP:
      if ((minor & 15) === 15 || minor > 31) return 'illegal';
      return minor & 16 ? 'jmpr' : 'jmp';
    case MAJOR.CALL:
      return minor === 0 ? 'call' : minor === 16 ? 'callr' : 'illegal';
    case MAJOR.RET:
      return minor === 0 ? 'ret' : 'illegal';
    case MAJOR.IN:
      return 'in';
    case MAJOR.OUT:
      return 'out';
    case MAJOR.MFSR:
      return minor <= 4 ? 'mfsr' : 'illegal';
    case MAJOR.MTSR:
      return minor <= 4 ? 'mtsr' : 'illegal';
    default:
      return 'illegal';
  }
}

/** Does this instruction carry a second (immediate) word? */
export function hasImm(w: number): boolean {
  const k = classify(w);
  if (k === 'alui' || k === 'muli' || k === 'jmp' || k === 'call') return true;
  if (k === 'ld' || k === 'st') return fieldMinor(w) !== AMODE.REG;
  return false;
}

export function instrLength(w: number): number {
  return hasImm(w) ? 2 : 1;
}

/** Privileged instructions trap with VEC.PRIV in user mode. */
export function isPrivileged(w: number): boolean {
  const k = classify(w);
  if (k === 'halt' || k === 'wait' || k === 'ei' || k === 'di' || k === 'iret' || k === 'in' || k === 'out' || k === 'mtsr') return true;
  if (k === 'mfsr') return fieldMinor(w) !== SR.FLAGS;
  return false;
}

export const REG_NAMES = ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'FP', 'SP'];
export const REG_ALIASES: Record<string, number> = {
  R0: 0, R1: 1, R2: 2, R3: 3, R4: 4, R5: 5, R6: 6, R7: 7, FP: 6, SP: 7,
};

/** Zero the fields an instruction does not use (its canonical encoding). */
export function canonicalize(w: number): number {
  const k = classify(w);
  const major = fieldMajor(w);
  const rd = fieldRd(w);
  const rs = fieldRs(w);
  const minor = fieldMinor(w);
  switch (k) {
    case 'nop': case 'halt': case 'wait': case 'ei': case 'di': case 'sys': case 'iret': case 'brk': case 'ret':
      return enc(major, 0, 0, minor);
    case 'alu':
    case 'mul':
      return minor === FN.NOT || minor === FN.NEG ? enc(major, rd, 0, minor) : w;
    case 'alui': case 'muli': case 'push': case 'pop': case 'jmpr': case 'callr': case 'in': case 'out': case 'mfsr': case 'mtsr':
      return enc(major, rd, 0, minor);
    case 'ld':
    case 'st':
      return minor === AMODE.ABS ? enc(major, rd, 0, minor) : w;
    case 'jmp':
    case 'call':
      return enc(major, 0, 0, minor);
    default:
      return w;
  }
}
