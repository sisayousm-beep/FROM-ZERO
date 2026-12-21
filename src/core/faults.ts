/**
 * Fault catalog for the mutation / fault-injection tests.
 *
 * Each fault breaks one layer of the machine the way a real defect would:
 * a gate that computes the wrong thing, a carry wire stuck at 0, a CPU that
 * takes a branch the wrong way, memory that flips a bit, an assembler that
 * swaps register fields, a compiler that emits the wrong operator.
 *
 * apply() switches the fault on and returns a function that switches it off
 * again. The faults act through hooks that are inert by default:
 *   SIMFAULT (logic/sim), GATEFAULT (logic/alu), FASTFAULT (cpu/fast),
 *   COND_TABLE (isa), MEMFAULT (machine), ASMFAULT (asm), CGFAULT (seed).
 *
 * Used by tests/mutation.test.ts (in-process: inject → detect → restore →
 * clean) and by tests/setup-faults.ts + scripts/mutation.mjs (the whole test
 * suite run once per fault, FZ_FAULT=<id>).
 */
import { SIMFAULT } from './logic/sim';
import { GATEFAULT } from './logic/alu';
import { ALUOP } from './logic/chips';
import { FASTFAULT } from './cpu/fast';
import { COND, COND_TABLE, rebuildCondTable } from './isa/isa';
import { MEMFAULT } from './machine/machine';
import { ASMFAULT } from './asm/assembler';
import { CGFAULT } from './seed/codegen';

export interface Fault {
  id: string;
  layer: string;
  /** What is broken, in one line. */
  title: string;
  apply(): () => void;
}

export const FAULTS: Fault[] = [
  {
    id: 'nand-invert',
    layer: 'L1 gates',
    title: 'every NAND gate outputs the inverse (it becomes an AND)',
    apply() {
      SIMFAULT.invertAll = true;
      return () => {
        SIMFAULT.invertAll = false;
      };
    },
  },
  {
    id: 'nand-single',
    layer: 'L1 gates',
    title: 'the first NAND gate of every circuit outputs the inverse',
    apply() {
      SIMFAULT.invertGate = 0;
      return () => {
        SIMFAULT.invertGate = -1;
      };
    },
  },
  {
    id: 'carry-stuck',
    layer: 'L2 ALU',
    title: 'gate-level ALU: carry out of full adder 3 stuck at 0',
    apply() {
      GATEFAULT.carryBit = 3;
      GATEFAULT.carryValue = 0;
      return () => {
        GATEFAULT.carryBit = -1;
      };
    },
  },
  {
    id: 'alu-op',
    layer: 'L2/L4 ALU',
    title: 'fast CPU: the AND operation returns its result with bit 0 flipped',
    apply() {
      FASTFAULT.aluOp = ALUOP.AND;
      return () => {
        FASTFAULT.aluOp = -1;
      };
    },
  },
  {
    id: 'branch',
    layer: 'L4 CPU',
    title: 'both CPUs: the EQ / Z condition (JZ, JEQ) is inverted',
    apply() {
      for (let f = 0; f < 16; f++) COND_TABLE[COND.EQ * 16 + f] ^= 1;
      return () => rebuildCondTable();
    },
  },
  {
    id: 'mem-write',
    layer: 'L3 memory',
    title: 'memory: every write flips bit 8 of the stored word',
    apply() {
      MEMFAULT.writeXor = 0x0100;
      return () => {
        MEMFAULT.writeXor = 0;
      };
    },
  },
  {
    id: 'mem-read',
    layer: 'L3 memory',
    title: 'memory: every read flips bit 2 of the word read',
    apply() {
      MEMFAULT.readXor = 0x0004;
      return () => {
        MEMFAULT.readXor = 0;
      };
    },
  },
  {
    id: 'asm-encoding',
    layer: 'L5 assembler',
    title: 'assembler: the Rd and Rs fields are swapped when encoding',
    apply() {
      ASMFAULT.swapRegFields = true;
      return () => {
        ASMFAULT.swapRegFields = false;
      };
    },
  },
  {
    id: 'compiler-sub',
    layer: 'L6 compiler',
    title: "compiler: the '-' operator is compiled as '+'",
    apply() {
      CGFAULT.op = { from: '-', to: '+' };
      return () => {
        CGFAULT.op = null;
      };
    },
  },
  {
    id: 'compiler-cmp',
    layer: 'L6 compiler',
    title: "compiler: the '<' operator is compiled as '<='",
    apply() {
      CGFAULT.op = { from: '<', to: '<=' };
      return () => {
        CGFAULT.op = null;
      };
    },
  },
];

export const FAULT_BY_ID = new Map(FAULTS.map((f) => [f.id, f]));
