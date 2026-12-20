/**
 * Z16 microcode. Each instruction is executed as a sequence of clock cycles;
 * in every cycle the control unit drives one set of control signals
 * (a micro-operation). The precise CPU executes these lists literally, cycle
 * by cycle. The fast CPU uses the same lists only to know how many cycles
 * each instruction costs, so that virtual time agrees in both modes.
 *
 * Datapath: two ALU input buses (X, Y), one result bus (Z), memory through
 * MAR/MDR. Architectural registers are only written after every memory
 * access of an instruction succeeded, so memory faults are precise.
 */
import { ALUOP } from '../logic/chips';
import { AMODE, classify, FN, FN_ALU, FN_FLAGS, FN_NAMES, FN_WRITES, fieldMinor, type InstrClass } from '../isa/isa';

export type Stage = 'F' | 'D' | 'E' | 'M' | 'W' | 'T' | 'I';
export const STAGE_NAMES: Record<Stage, string> = {
  F: 'Fetch',
  D: 'Decode',
  E: 'Execute',
  M: 'Memory',
  W: 'Writeback',
  T: 'Trap',
  I: 'Interrupt',
};

export type XSrc = 'RD' | 'RS' | 'SP' | 'PC' | 'MDR' | 'MAR' | 'TMP' | 'T1' | 'T2' | 'ZERO' | 'FLAGS' | 'SR' | 'VEC' | 'IPC';
export type YSrc = 'RS' | 'RD' | 'MDR' | 'ONE' | 'ZERO' | 'TMP' | 'T1';
export type Dst = 'RD' | 'SP' | 'PC' | 'MAR' | 'MDR' | 'TMP' | 'T1' | 'T2' | 'IPC' | 'FLAGS' | 'SR';

export interface MicroOp {
  stage: Stage;
  rtl: string;
  /** ALU usage this cycle. op = 'FN' means "the instruction's ALU function". */
  alu?: { x?: XSrc; y?: YSrc; op: number | 'FN'; cin?: boolean };
  dst?: Dst[];
  flags?: boolean;
  mem?: 'READ' | 'WRITE' | 'FETCH' | 'OPERAND';
  io?: 'IN' | 'OUT';
  irLoad?: boolean;
  cond?: 'BRANCH' | 'MULBIT';
  action?: 'HALT' | 'WAIT' | 'EI' | 'DI' | 'KMODE' | 'CAUSE' | 'CHECKVEC' | 'NOP';
}

const P = ALUOP.PASSA;
const PB = ALUOP.PASSB;

export const FETCH: MicroOp[] = [
  { stage: 'F', rtl: 'MAR ← PC; IPC ← PC', alu: { x: 'PC', op: P }, dst: ['MAR', 'IPC'] },
  { stage: 'F', rtl: 'MDR ← M[MAR]; PC ← PC + 1', alu: { x: 'PC', y: 'ONE', op: ALUOP.ADD }, dst: ['PC'], mem: 'FETCH' },
  { stage: 'D', rtl: 'IR ← MDR; decode', irLoad: true },
];

const IMM: MicroOp[] = [
  { stage: 'F', rtl: 'MAR ← PC', alu: { x: 'PC', op: P }, dst: ['MAR'] },
  { stage: 'F', rtl: 'MDR ← M[MAR]; PC ← PC + 1   (operand word)', alu: { x: 'PC', y: 'ONE', op: ALUOP.ADD }, dst: ['PC'], mem: 'OPERAND' },
];

export const TRAP: MicroOp[] = [
  { stage: 'T', rtl: 'TMP ← FLAGS', alu: { x: 'FLAGS', op: P }, dst: ['TMP'] },
  { stage: 'T', rtl: 'enter kernel mode; IE ← 0', action: 'KMODE' },
  { stage: 'T', rtl: 'MAR ← SP − 1', alu: { x: 'SP', y: 'ONE', op: ALUOP.SUB }, dst: ['MAR'] },
  { stage: 'T', rtl: 'MDR ← TMP', alu: { x: 'TMP', op: P }, dst: ['MDR'] },
  { stage: 'T', rtl: 'M[MAR] ← MDR   (push old FLAGS)', mem: 'WRITE' },
  { stage: 'T', rtl: 'MAR ← MAR − 1', alu: { x: 'MAR', y: 'ONE', op: ALUOP.SUB }, dst: ['MAR'] },
  { stage: 'T', rtl: 'MDR ← PC', alu: { x: 'PC', op: P }, dst: ['MDR'] },
  { stage: 'T', rtl: 'M[MAR] ← MDR   (push return PC)', mem: 'WRITE' },
  { stage: 'T', rtl: 'SP ← MAR', alu: { x: 'MAR', op: P }, dst: ['SP'] },
  { stage: 'T', rtl: 'CAUSE ← n; MAR ← IVT + n', alu: { x: 'VEC', op: P }, dst: ['MAR'], action: 'CAUSE' },
  { stage: 'T', rtl: 'MDR ← M[MAR]   (read vector)', mem: 'READ' },
  { stage: 'T', rtl: 'PC ← MDR   (jump to handler)', alu: { y: 'MDR', op: PB }, dst: ['PC'], action: 'CHECKVEC' },
];

/** Prefix used when the trap is a fault: the return address is the faulting instruction. */
export const FAULT_PREFIX: MicroOp[] = [{ stage: 'T', rtl: 'PC ← IPC   (restart point)', alu: { x: 'IPC', op: P }, dst: ['PC'] }];

const one = (m: MicroOp): MicroOp[] => [m];

function aluSeq(fn: number, imm: boolean): MicroOp[] {
  const src = imm ? 'MDR' : 'Rs';
  const y: YSrc = imm ? 'MDR' : 'RS';
  const name = FN_NAMES[fn];
  const pre = imm ? IMM : [];
  if (fn === FN.MOV) {
    return [...pre, { stage: imm ? 'W' : 'E', rtl: `Rd ← ${src}`, alu: { y, op: PB }, dst: ['RD'] }];
  }
  if (fn === FN.NOT) return one({ stage: 'E', rtl: 'Rd ← NOT Rd', alu: { x: 'RD', op: ALUOP.NOT }, dst: ['RD'], flags: true });
  if (fn === FN.NEG) return one({ stage: 'E', rtl: 'Rd ← 0 − Rd', alu: { x: 'ZERO', y: 'RD', op: ALUOP.SUB }, dst: ['RD'], flags: true });
  if (fn === FN.MUL) {
    const seq: MicroOp[] = [
      ...pre,
      { stage: 'E', rtl: 'T1 ← Rd   (multiplicand)', alu: { x: 'RD', op: P }, dst: ['T1'] },
      { stage: 'E', rtl: `T2 ← ${src}   (multiplier)`, alu: { y, op: PB }, dst: ['T2'] },
      { stage: 'E', rtl: 'TMP ← 0   (product)', alu: { x: 'ZERO', op: P }, dst: ['TMP'] },
    ];
    for (let i = 0; i < 16; i++) {
      seq.push(
        { stage: 'E', rtl: `if T2[0]: TMP ← TMP + T1   (step ${i + 1}/16)`, alu: { x: 'TMP', y: 'T1', op: ALUOP.ADD }, dst: ['TMP'], cond: 'MULBIT' },
        { stage: 'E', rtl: 'T1 ← T1 << 1', alu: { x: 'T1', y: 'ONE', op: ALUOP.SHL }, dst: ['T1'] },
        { stage: 'E', rtl: 'T2 ← T2 >> 1', alu: { x: 'T2', y: 'ONE', op: ALUOP.SHR }, dst: ['T2'] },
      );
    }
    seq.push({ stage: 'W', rtl: 'Rd ← TMP; flags', alu: { x: 'TMP', op: P }, dst: ['RD'], flags: true });
    return seq;
  }
  const sym: Record<number, string> = {
    [FN.ADD]: '+', [FN.ADC]: '+ C +', [FN.SUB]: '−', [FN.SBC]: '− borrow −', [FN.AND]: 'AND', [FN.OR]: 'OR',
    [FN.XOR]: 'XOR', [FN.SHL]: '<<', [FN.SHR]: '>>', [FN.SAR]: '>>>', [FN.CMP]: '−', [FN.TEST]: 'AND',
  };
  const writes = FN_WRITES[fn];
  const rtl = writes ? `Rd ← Rd ${sym[fn]} ${src}; flags` : `flags ← Rd ${sym[fn]} ${src}   (${name})`;
  return [
    ...pre,
    {
      stage: 'E',
      rtl,
      alu: { x: 'RD', y, op: FN_ALU[fn], cin: fn === FN.ADC || fn === FN.SBC },
      dst: writes ? ['RD'] : [],
      flags: FN_FLAGS[fn],
    },
  ];
}

function addrSeq(mode: number): MicroOp[] {
  if (mode === AMODE.REG) return one({ stage: 'E', rtl: 'MAR ← Rs', alu: { y: 'RS', op: PB }, dst: ['MAR'] });
  if (mode === AMODE.REGOFF) return [...IMM, { stage: 'E', rtl: 'MAR ← Rs + MDR', alu: { x: 'RS', y: 'MDR', op: ALUOP.ADD }, dst: ['MAR'] }];
  return [...IMM, { stage: 'E', rtl: 'MAR ← MDR', alu: { y: 'MDR', op: PB }, dst: ['MAR'] }];
}

const PUSH_TAIL = (what: string, x: XSrc): MicroOp[] => [
  { stage: 'E', rtl: 'MAR ← SP − 1', alu: { x: 'SP', y: 'ONE', op: ALUOP.SUB }, dst: ['MAR'] },
  { stage: 'E', rtl: `MDR ← ${what}`, alu: { x, op: P }, dst: ['MDR'] },
  { stage: 'M', rtl: 'M[MAR] ← MDR', mem: 'WRITE' },
  { stage: 'W', rtl: 'SP ← MAR', alu: { x: 'MAR', op: P }, dst: ['SP'] },
];

const POP_HEAD: MicroOp[] = [
  { stage: 'E', rtl: 'MAR ← SP', alu: { x: 'SP', op: P }, dst: ['MAR'] },
  { stage: 'M', rtl: 'MDR ← M[MAR]', mem: 'READ' },
  { stage: 'W', rtl: 'SP ← SP + 1', alu: { x: 'SP', y: 'ONE', op: ALUOP.ADD }, dst: ['SP'] },
];

/** Execute-phase micro-operations for an instruction (after FETCH). */
export function executeSeq(w: number): MicroOp[] {
  const k = classify(w);
  const minor = fieldMinor(w);
  switch (k) {
    case 'nop': return one({ stage: 'E', rtl: 'no operation', action: 'NOP' });
    case 'halt': return one({ stage: 'E', rtl: 'halt the clock', action: 'HALT' });
    case 'wait': return one({ stage: 'E', rtl: 'wait for interrupt', action: 'WAIT' });
    case 'ei': return one({ stage: 'E', rtl: 'FLAGS.IE ← 1', action: 'EI' });
    case 'di': return one({ stage: 'E', rtl: 'FLAGS.IE ← 0', action: 'DI' });
    case 'sys':
    case 'brk':
      return TRAP;
    case 'iret':
      return [
        { stage: 'E', rtl: 'MAR ← SP', alu: { x: 'SP', op: P }, dst: ['MAR'] },
        { stage: 'M', rtl: 'MDR ← M[MAR]; SP ← SP + 1   (pop PC)', alu: { x: 'SP', y: 'ONE', op: ALUOP.ADD }, dst: ['SP'], mem: 'READ' },
        { stage: 'W', rtl: 'TMP ← MDR', alu: { y: 'MDR', op: PB }, dst: ['TMP'] },
        { stage: 'E', rtl: 'MAR ← SP', alu: { x: 'SP', op: P }, dst: ['MAR'] },
        { stage: 'M', rtl: 'MDR ← M[MAR]; SP ← SP + 1   (pop FLAGS)', alu: { x: 'SP', y: 'ONE', op: ALUOP.ADD }, dst: ['SP'], mem: 'READ' },
        { stage: 'W', rtl: 'FLAGS ← MDR', alu: { y: 'MDR', op: PB }, dst: ['FLAGS'] },
        { stage: 'W', rtl: 'PC ← TMP', alu: { x: 'TMP', op: P }, dst: ['PC'] },
      ];
    case 'alu':
    case 'mul':
      return aluSeq(minor, false);
    case 'alui':
    case 'muli':
      return aluSeq(minor, true);
    case 'ld':
      return [
        ...addrSeq(minor),
        { stage: 'M', rtl: 'MDR ← M[MAR]', mem: 'READ' },
        { stage: 'W', rtl: 'Rd ← MDR', alu: { y: 'MDR', op: PB }, dst: ['RD'] },
      ];
    case 'st':
      return [
        ...addrSeq(minor),
        { stage: 'E', rtl: 'MDR ← Rd', alu: { x: 'RD', op: P }, dst: ['MDR'] },
        { stage: 'M', rtl: 'M[MAR] ← MDR', mem: 'WRITE' },
      ];
    case 'push':
      return PUSH_TAIL('Rd', 'RD');
    case 'pop':
      return [...POP_HEAD, { stage: 'W', rtl: 'Rd ← MDR', alu: { y: 'MDR', op: PB }, dst: ['RD'] }];
    case 'jmp':
      return [...IMM, { stage: 'W', rtl: 'if condition: PC ← MDR', alu: { y: 'MDR', op: PB }, dst: ['PC'], cond: 'BRANCH' }];
    case 'jmpr':
      return one({ stage: 'W', rtl: 'if condition: PC ← Rd', alu: { x: 'RD', op: P }, dst: ['PC'], cond: 'BRANCH' });
    case 'call':
      return [
        ...IMM,
        { stage: 'E', rtl: 'TMP ← MDR   (target)', alu: { y: 'MDR', op: PB }, dst: ['TMP'] },
        ...PUSH_TAIL('PC   (return address)', 'PC'),
        { stage: 'W', rtl: 'PC ← TMP', alu: { x: 'TMP', op: P }, dst: ['PC'] },
      ];
    case 'callr':
      return [
        { stage: 'E', rtl: 'TMP ← Rd   (target)', alu: { x: 'RD', op: P }, dst: ['TMP'] },
        ...PUSH_TAIL('PC   (return address)', 'PC'),
        { stage: 'W', rtl: 'PC ← TMP', alu: { x: 'TMP', op: P }, dst: ['PC'] },
      ];
    case 'ret':
      return [...POP_HEAD, { stage: 'W', rtl: 'PC ← MDR', alu: { y: 'MDR', op: PB }, dst: ['PC'] }];
    case 'in':
      return [
        { stage: 'M', rtl: 'MDR ← IO[port]', io: 'IN' },
        { stage: 'W', rtl: 'Rd ← MDR', alu: { y: 'MDR', op: PB }, dst: ['RD'] },
      ];
    case 'out':
      return [
        { stage: 'E', rtl: 'MDR ← Rd', alu: { x: 'RD', op: P }, dst: ['MDR'] },
        { stage: 'M', rtl: 'IO[port] ← MDR', io: 'OUT' },
      ];
    case 'mfsr':
      return one({ stage: 'W', rtl: 'Rd ← SR', alu: { x: 'SR', op: P }, dst: ['RD'] });
    case 'mtsr':
      return one({ stage: 'W', rtl: 'SR ← Rd', alu: { x: 'RD', op: P }, dst: ['SR'] });
    case 'illegal':
      return [];
  }
}

// ───────────────────── Cycle-cost tables for the fast CPU ─────────────────────

export const FETCH_CYCLES = FETCH.length; // 3
export const TRAP_CYCLES = TRAP.length; // 12
export const FAULT_CYCLES = FAULT_PREFIX.length + TRAP.length; // 13

/** Cycles for a normally completing instruction (excluding WAIT idle cycles). */
export const COST = new Uint8Array(65536);
/** Cycles consumed when the instruction's data memory access faults. */
export const DATA_FAULT_COST = new Uint8Array(65536);
/** Cycle position (1-based) of the operand-word fetch. */
export const IMM_FAULT_COST = FETCH.length + 2 + FAULT_CYCLES;
export const FETCH_FAULT_COST = 2 + FAULT_CYCLES;
export const DECODE_FAULT_COST = FETCH.length + FAULT_CYCLES;
export const IRQ_COST = TRAP.length;

const seqCache = new Map<string, MicroOp[]>();
function shapeKey(w: number): string {
  const k: InstrClass = classify(w);
  return `${k}:${fieldMinor(w)}`;
}

/** Cached execute sequence (micro-ops do not depend on the register fields). */
export function execSeqCached(w: number): MicroOp[] {
  const key = shapeKey(w);
  let s = seqCache.get(key);
  if (!s) {
    s = executeSeq(w);
    seqCache.set(key, s);
  }
  return s;
}

for (let w = 0; w < 65536; w++) {
  const k = classify(w);
  const seq = execSeqCached(w);
  if (k === 'illegal') {
    COST[w] = DECODE_FAULT_COST;
    continue;
  }
  COST[w] = FETCH.length + seq.length;
  // Position of the data access (the non-operand memory micro-op).
  let pos = 0;
  for (let i = 0; i < seq.length; i++) {
    const m = seq[i];
    if ((m.mem === 'READ' || m.mem === 'WRITE') && (k === 'ld' || k === 'st' || k === 'push' || k === 'pop' || k === 'call' || k === 'callr' || k === 'ret')) {
      pos = FETCH.length + i + 1;
      break;
    }
  }
  DATA_FAULT_COST[w] = pos ? pos + FAULT_CYCLES : 0;
}
