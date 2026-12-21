/**
 * Execution-mode differential tests: the precise (microcoded, gate-level ALU)
 * CPU and the fast (instruction-level) CPU must agree on every architectural
 * detail — registers, flags, PC, memory, I/O, cycle counts — for the same
 * program and initial state.
 */
import { describe, expect, it } from 'vitest';
import { load, clone, diffMachines, gateAlu } from './helpers';
import { FastCPU } from '../src/core/cpu/fast';
import { MicroCPU } from '../src/core/cpu/micro';
import type { Machine } from '../src/core/machine/machine';
import { PORT } from '../src/core/isa/isa';

/** Run both executors to the first instruction boundary at or after `cycles`. */
function runTo(m: Machine, mode: 'fast' | 'micro', cycles: number): void {
  if (mode === 'fast') {
    new FastCPU(m).run(Math.max(0, cycles - m.cycles));
    return;
  }
  const u = new MicroCPU(m, gateAlu());
  u.recording = false;
  while ((m.state === 'running' || m.state === 'waiting') && !((u.atBoundary || m.state === 'waiting') && m.cycles >= cycles)) {
    u.step();
  }
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s;
  };
}

const HANDLERS = `
  .org 0x0400
  .word 0, h1, h2, h3, h4, h5, h6, h7, h8, h9, 0, 0, 0, 0, 0, 0
  .org 0x0F00
h1: h2: h3: h4: h5: h6: h7: h8: h9:
  MFSR R0, CAUSE
  MFSR R1, FADDR
  HALT
`;

function randomProgram(seed: number, length: number): string {
  const r = rng(seed);
  const pick = <T,>(a: T[]): T => a[r() % a.length];
  const reg = () => pick(['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R0', 'R1', 'R2', 'SP']);
  const val = () =>
    pick([0, 1, 2, 15, 16, 255, 256, 0x7fff, 0x8000, 0xffff, 0x1234, r() & 0xffff, r() & 0xffff, r() & 15]);
  const lines: string[] = [HANDLERS, '.org 0x1000', 'start:', 'MOV R6, 0x3000'];
  for (let i = 0; i < length; i++) {
    lines.push(`L${i}:`);
    const k = r() % 100;
    const alu = ['ADD', 'ADC', 'SUB', 'SBC', 'AND', 'OR', 'XOR', 'SHL', 'SHR', 'SAR', 'CMP', 'TEST', 'MOV', 'MUL'];
    if (k < 35) lines.push(`${pick(alu)} ${reg()}, ${reg()}`);
    else if (k < 55) lines.push(`${pick(alu)} ${reg()}, ${val()}`);
    else if (k < 58) lines.push(`${pick(['NOT', 'NEG'])} ${reg()}`);
    else if (k < 66) lines.push(`LD ${reg()}, [R6 + ${r() % 64}]`);
    else if (k < 72) lines.push(`ST [R6 + ${r() % 64}], ${reg()}`);
    else if (k < 74) lines.push(`ST [${pick([0x0010, 0x3fff, r() & 0xffff])}], ${reg()}`);
    else if (k < 76) lines.push(`LD ${reg()}, [${reg()}]`);
    else if (k < 80) lines.push(`PUSH ${reg()}`);
    else if (k < 83) lines.push(`POP ${pick(['R0', 'R1', 'R2', 'R3'])}`);
    else if (k < 90 && i + 2 < length) {
      const target = i + 1 + (r() % Math.min(6, length - i - 1));
      lines.push(`${pick(['JZ', 'JNZ', 'JC', 'JNC', 'JLT', 'JGE', 'JGT', 'JLE', 'JA', 'JBE', 'JN', 'JV', 'JMP'])} L${target}`);
    } else if (k < 92) lines.push(`OUT ${PORT.SERIAL_DATA}, ${reg()}`);
    else if (k < 94) lines.push(`IN ${reg()}, ${pick([PORT.RNG, PORT.TIMER_TICKS, PORT.TIMER_CYC_LO, PORT.CPUID, PORT.KBD_STATUS])}`);
    else if (k < 95) lines.push(`MOV R5, ${1 + (r() % 40)}`, `OUT ${PORT.TIMER_PERIOD}, R5`, 'MOV R5, 3', `OUT ${PORT.TIMER_CTRL}, R5`, 'EI');
    else if (k < 96) lines.push(`MTSR FLAGS, ${reg()}`);
    else if (k < 97) lines.push(pick(['SYS', 'BRK', '.word 0xF123', 'NOP']));
    else lines.push(`CALL L${Math.min(length - 1, i + 1 + (r() % 3))}`);
  }
  lines.push(`L${length}:`, 'HALT');
  return lines.join('\n');
}

describe('fast ⇔ precise differential testing', () => {
  it('1,200 random programs (ALU, memory, stack, branches, I/O, faults, interrupts)', () => {
    let halted = 0;
    let faulted = 0;
    for (let seed = 1; seed <= 1200; seed++) {
      const src = randomProgram(seed, 30);
      const a = load(src).m;
      a.dev.rngSeed = a.dev.rng = 0x1d2c;
      const b = clone(a);
      runTo(a, 'fast', 3000);
      runTo(b, 'micro', 3000);
      const d = diffMachines(a, b);
      if (d.length) throw new Error(`seed ${seed}:\n${d.join('\n')}\n${src}`);
      if (a.state === 'halted') halted++;
      if (a.r[0] >= 1 && a.r[0] <= 9 && a.state === 'halted') faulted++;
    }
    expect(halted).toBeGreaterThan(600);
    expect(faulted).toBeGreaterThan(50);
  });

  it('switching modes in the middle of a run gives the same result as one mode alone', () => {
    const src = `
      .org 0x0400
      .word 0, 0, 0, 0, 0, 0, 0, 0, tick, 0, 0, 0, 0, 0, 0, 0
      .org 0x1000
    start:
      MOV R0, 40
      OUT ${PORT.TIMER_PERIOD}, R0
      MOV R0, 3
      OUT ${PORT.TIMER_CTRL}, R0
      EI
      MOV R1, 0
      MOV R2, 1
    loop:
      ADD R1, R2
      MUL R2, 3
      XOR R2, R1
      MOV R5, R1
      AND R5, 0x0FFF
      ST [R5 + 0x3000], R2
      CMP R4, 30
      JLT loop
      HALT
    tick:
      ADD R4, 1
      MOV R0, 256
      OUT ${PORT.INT_ACK}, R0
      IRET`;
    const ref = load(src).m;
    runTo(ref, 'fast', 1e7);
    expect(ref.state).toBe('halted');
    const mixed = load(src).m;
    let mode: 'fast' | 'micro' = 'micro';
    let t = 0;
    while ((mixed.state === 'running' || mixed.state === 'waiting') && t < ref.cycles + 5000) {
      t += mode === 'micro' ? 997 : 2003;
      runTo(mixed, mode, t);
      mode = mode === 'micro' ? 'fast' : 'micro';
    }
    expect(diffMachines(ref, mixed)).toEqual([]);
  });

  it('keyboard input injected at the same boundary produces the same execution', () => {
    const src = `
      .org 0x0400
      .word 0, 0, 0, 0, 0, 0, 0, 0, 0, key, 0, 0, 0, 0, 0, 0
      .org 0x1000
    start:
      MOV R0, 1
      OUT ${PORT.KBD_CTRL}, R0
      EI
    @w: WAIT
      CMP R3, 3
      JNZ @w
      HALT
    key:
      IN R1, ${PORT.KBD_DATA}
      OUT ${PORT.SERIAL_DATA}, R1
      ADD R3, 1
      MOV R0, 512
      OUT ${PORT.INT_ACK}, R0
      IRET`;
    const a = load(src).m;
    const b = clone(a);
    for (const [m, mode] of [[a, 'fast'], [b, 'micro']] as const) {
      for (const [cyc, ch] of [[500, 72], [900, 105], [1500, 33]] as const) {
        runTo(m, mode, cyc);
        m.dev.typeKey(ch);
      }
      runTo(m, mode, 5000);
    }
    expect(diffMachines(a, b)).toEqual([]);
    expect(String.fromCharCode(...a.dev.serialOut)).toBe('Hi!');
  });
});
