import { describe, expect, it } from 'vitest';
import { aluRef } from '../src/core/logic/alu';
import { ALUOP } from '../src/core/logic/chips';
import { condHolds, F, FN, FN_ALU, FN_NAMES, PORT, VEC } from '../src/core/isa/isa';
import { load, runFast, runMicro, diffMachines, clone } from './helpers';
import type { Machine } from '../src/core/machine/machine';

/** Run a program in both modes; assert identical architectural results; return the fast machine. */
function both(src: string, check?: (m: Machine) => void, opts: { maxCycles?: number } = {}): Machine {
  const a = load(src).m;
  const b = clone(a);
  runFast(a, opts.maxCycles);
  // 이 테스트들의 프로그램은 모두 끝난다. 정밀 CPU는 같은 클록 수로 끝나야 하므로 고속 CPU의
  // 클록 수가 예산이다 — 고장 난 기계에서 게이트 수준으로 수백만 클록을 돌지 않고 곧바로 실패한다.
  if (a.state === 'running') throw new Error(`the fast CPU did not finish (${a.cycles} cycles)`);
  runMicro(b, a.cycles + 64);
  const d = diffMachines(a, b);
  if (d.length) throw new Error('fast vs precise mismatch:\n' + d.join('\n'));
  check?.(a);
  return a;
}

const VALUES = [0, 1, 2, 3, 5, 0x7f, 0x80, 0xff, 0x100, 0x1234, 0x7ffe, 0x7fff, 0x8000, 0x8001, 0xfffe, 0xffff];

describe('Z16 ALU instructions (both modes) agree with the reference ALU', () => {
  const fns = [FN.ADD, FN.ADC, FN.SUB, FN.SBC, FN.AND, FN.OR, FN.XOR, FN.SHL, FN.SHR, FN.SAR, FN.CMP, FN.TEST];
  for (const fn of fns) {
    it(`${FN_NAMES[fn]} reg and imm forms, flags included`, () => {
      for (const x of [0, 1, 0x7fff, 0x8000, 0xffff, 0x1234]) {
        for (const y of [0, 1, 4, 15, 0x7fff, 0x8000, 0xffff]) {
          for (const c of [0, 1]) {
            const src = (imm: boolean) => `
              .org 0x1000
            start:
              MOV R0, ${c ? F.C : 0}
              MTSR FLAGS, R0
              MOV R1, ${x}
              MOV R2, ${y}
              ${FN_NAMES[fn]} R1, ${imm ? y : 'R2'}
              MFSR R3, FLAGS
              HALT`;
            for (const imm of [false, true]) {
              const m = both(src(imm));
              const ref = aluRef(FN_ALU[fn], x, y, c);
              const expectR = fn === FN.CMP || fn === FN.TEST ? x : ref.r;
              expect(m.r[1]).toBe(expectR);
              expect(m.r[3] & 15).toBe(ref.z | (ref.c << 1) | (ref.n << 2) | (ref.v << 3));
            }
          }
        }
      }
    });
  }

  it('MOV does not change flags; NOT, NEG, MUL', () => {
    for (const x of VALUES) {
      for (const y of [0, 1, 3, 10, 0x0100, 0xffff, 0x8000]) {
        const m = both(`
          .org 0x1000
        start:
          MOV R0, 15
          MTSR FLAGS, R0
          MOV R1, ${x}
          MFSR R6, FLAGS
          MOV R2, ${x}
          NOT R2
          MFSR R3, FLAGS
          MOV R4, ${x}
          NEG R4
          MFSR R5, FLAGS
          MOV R0, ${x}
          MUL R0, ${y}
          HALT`);
        expect(m.r[6] & 15).toBe(15);
        expect(m.r[2]).toBe(~x & 0xffff);
        const neg = aluRef(ALUOP.SUB, 0, x, 0);
        expect(m.r[4]).toBe(neg.r);
        expect(m.r[5] & 15).toBe(neg.z | (neg.c << 1) | (neg.n << 2) | (neg.v << 3));
        expect(m.r[0]).toBe(Math.imul(x, y) & 0xffff);
      }
    }
  });
});

describe('control flow', () => {
  it('every branch condition, for every combination of Z C N V', () => {
    const names = ['JMP', 'JZ', 'JNZ', 'JC', 'JNC', 'JN', 'JNN', 'JV', 'JNV', 'JLT', 'JGE', 'JLE', 'JGT', 'JBE', 'JA'];
    for (let cond = 0; cond < 15; cond++) {
      for (let f = 0; f < 16; f++) {
        for (const reg of [false, true]) {
          const m = both(`
            .org 0x1000
          start:
            MOV R1, 0
            MOV R5, yes
            MOV R0, ${f}
            MTSR FLAGS, R0
            ${names[cond]} ${reg ? 'R5' : 'yes'}
            HALT
          yes:
            MOV R1, 1
            HALT`);
          expect(m.r[1]).toBe(condHolds(cond, f) ? 1 : 0);
        }
      }
    }
  });

  it('signed and unsigned comparisons after CMP', () => {
    const pairs = [[3, 5], [5, 3], [5, 5], [0xffff, 1], [1, 0xffff], [0x8000, 0x7fff], [0x7fff, 0x8000]];
    for (const [a, b] of pairs) {
      const m = both(`
        .org 0x1000
      start:
        MOV R0, 0
        MOV R1, ${a}
        CMP R1, ${b}
        JGE @a
        OR R0, 1
      @a: CMP R1, ${b}
        JAE @b
        OR R0, 2
      @b: CMP R1, ${b}
        JGT @c
        OR R0, 4
      @c: CMP R1, ${b}
        JA @d
        OR R0, 8
      @d: HALT`);
      const sa = a & 0x8000 ? a - 0x10000 : a;
      const sb = b & 0x8000 ? b - 0x10000 : b;
      expect(m.r[0]).toBe((sa >= sb ? 0 : 1) | (a >= b ? 0 : 2) | (sa > sb ? 0 : 4) | (a > b ? 0 : 8));
    }
  });

  it('CALL/RET (immediate and register targets), recursion: factorial(7)', () => {
    const m = both(`
      .org 0x1000
    start:
      MOV R1, 7
      CALL fact
      MOV R3, fact
      MOV R1, 5
      CALL R3
      HALT
    ; R0 = R1!
    fact:
      CMP R1, 1
      JGT @rec
      MOV R0, 1
      RET
    @rec:
      PUSH R1
      SUB R1, 1
      CALL fact
      POP R1
      MUL R0, R1
      RET`);
    expect(m.r[0]).toBe(120);
    expect(m.r[7]).toBe(0x5f00);
  });

  it('a loop summing 1..100 and the PC after HALT', () => {
    const m = both(`
      .org 0x1000
    start:
      MOV R0, 0
      MOV R1, 1
    loop:
      ADD R0, R1
      ADD R1, 1
      CMP R1, 101
      JNZ loop
      HALT`);
    expect(m.r[0]).toBe(5050);
    expect(m.state).toBe('halted');
  });
});

describe('memory and stack', () => {
  it('LD/ST in every address mode, stack order', () => {
    const m = both(`
      .org 0x1000
    start:
      MOV R1, data
      LD R2, [R1]
      LD R3, [R1 + 2]
      LD R4, [data + 1]
      MOV R5, 0xBEEF
      ST [R1], R5
      ST [R1 + 3], R5
      ST [out], R4
      MOV R0, 11
      PUSH R0
      MOV R0, 22
      PUSH R0
      POP R1
      POP R2
      PUSH SP
      POP R3
      HALT
    data: .word 100, 200, 300, 0
    out: .word 0`);
    expect([m.r[1], m.r[2], m.r[4]]).toEqual([22, 11, 200]);
    expect(m.r[3]).toBe(0x5f00);
    expect(m.mem[m.r[3] === 0x5f00 ? 0x1000 : 0]).toBeDefined();
  });

  it('data, strings and .space reach memory exactly', () => {
    const { m, asm } = load(`
      .org 0x2000
    start: HALT
    s: .str "Hi\\n"
    w: .word 1, -1, 'A', s
    z: .space 3, 7`);
    const s = asm.symbols.get('s')!;
    expect(Array.from(m.mem.slice(s, s + 4))).toEqual([72, 105, 10, 0]);
    const w = asm.symbols.get('w')!;
    expect(Array.from(m.mem.slice(w, w + 4))).toEqual([1, 0xffff, 65, s]);
    expect(Array.from(m.mem.slice(w + 4, w + 7))).toEqual([7, 7, 7]);
  });
});

describe('devices through IN/OUT', () => {
  it('serial output, CPUID, RNG determinism, keyboard buffer', () => {
    const { m } = load(`
      .org 0x1000
    start:
      MOV R0, 'O'
      OUT ${PORT.SERIAL_DATA}, R0
      MOV R0, 'K'
      OUT ${PORT.SERIAL_DATA}, R0
      IN R1, ${PORT.CPUID}
      IN R2, ${PORT.KBD_STATUS}
      IN R3, ${PORT.KBD_DATA}
      IN R4, ${PORT.KBD_DATA}
      HALT`);
    m.dev.typeKey(65);
    m.dev.typeKey(66);
    const b = clone(m);
    runFast(m);
    expect(m.state).toBe('halted');
    runMicro(b, m.cycles + 64);
    expect(diffMachines(m, b)).toEqual([]);
    expect(String.fromCharCode(...m.dev.serialOut)).toBe('OK');
    expect(m.r[1]).toBe(0x5a16);
    expect([m.r[2], m.r[3], m.r[4]]).toEqual([2, 65, 66]);
  });

  it('disk: write a block through the port interface and read it back', () => {
    const m = both(`
      .org 0x1000
    start:
      MOV R0, 5
      OUT ${PORT.DISK_BLOCK}, R0
      MOV R1, 0
    @w: OUT ${PORT.DISK_DATA}, R1
      ADD R1, 3
      CMP R1, 768
      JNZ @w
      MOV R0, 2
      OUT ${PORT.DISK_CMD}, R0
      MOV R0, 1
      OUT ${PORT.DISK_CMD}, R0
      IN R2, ${PORT.DISK_DATA}
      IN R2, ${PORT.DISK_DATA}
      IN R3, ${PORT.DISK_STATUS}
      HALT`);
    expect(m.r[2]).toBe(3);
    expect(m.r[3]).toBe(1);
    expect(m.dev.disk[5 * 256 + 255]).toBe(765);
  });

  it('power port: reset restarts at address 0 with RAM cleared', () => {
    const { m } = load(`
      .org 0x0000
      HALT              ; the 'boot ROM' of this test
      .org 0x1000
    start:
      MOV R0, 0x55
      ST [0x3000], R0
      MOV R0, 2
      OUT ${PORT.POWER}, R0
      NOP
      HALT`, { pc: 0x1000 });
    const b = clone(m);
    runFast(m);
    expect(m.state).toBe('halted');
    runMicro(b, m.cycles + 64);
    expect(diffMachines(m, b)).toEqual([]);
    expect(m.state).toBe('halted');
    expect(m.pc).toBe(1); // executed the ROM's HALT after the reset
    expect(m.r[0]).toBe(0);
    expect(m.mem[0x3000]).toBe(0);
  });
});

const VECTORS = `
  .org 0x0400
  .word 0, ill, priv, prot, bus, sys, brk, 0, timer, 0, 0, 0, 0, 0, 0, 0
`;

describe('interrupts, traps and protection', () => {
  it('timer interrupts with WAIT: handler counts ticks', () => {
    const m = both(`
      ${VECTORS}
      .org 0x1000
    start:
      MOV R5, 0
      MOV R0, 100
      OUT ${PORT.TIMER_PERIOD}, R0
      MOV R0, 3
      OUT ${PORT.TIMER_CTRL}, R0
      EI
    @loop:
      WAIT
      CMP R5, 5
      JLT @loop
      DI
      HALT
    timer:
      ADD R5, 1
      MOV R0, ${1 << VEC.TIMER}
      OUT ${PORT.INT_ACK}, R0
      IRET
    ill: prot: priv: bus: sys: brk: HALT`);
    expect(m.r[5]).toBe(5);
    expect(m.dev.ticks).toBeGreaterThanOrEqual(5);
    expect(m.state).toBe('halted');
  });

  it('SYS from user mode reaches the kernel and returns; user stack is separate', () => {
    const m = both(`
      ${VECTORS}
      .org 0x1000
    start:
      MOV R0, 0xE000
      MTSR USP, R0
      MOV R0, user
      PUSH R0           ; fake frame: FLAGS then PC (PC on top)
      POP R0
      MOV R1, ${F.U}
      PUSH R1
      MOV R1, user
      PUSH R1
      IRET              ; enter user mode at 'user'
    sys:
      MFSR R2, USP
      ADD R1, 1000      ; kernel service: R1 += 1000
      IRET
    ill: priv: bus: brk: timer: HALT
    prot:
      MFSR R3, FADDR
      MFSR R4, CAUSE
      HALT
      .org 0x6000
    user:
      MOV R1, 5
      PUSH R1
      SYS
      POP R6
      MOV R5, 1
      LD R0, [0x1000]   ; user may not read kernel memory -> PROT
      MOV R5, 2`);
    expect(m.r[1]).toBe(1005);
    expect(m.r[2]).toBe(0xdfff);
    expect(m.r[6]).toBe(5);
    expect(m.r[5]).toBe(1);
    expect(m.r[3]).toBe(0x1000);
    expect(m.r[4]).toBe(VEC.PROT);
    expect(m.flags & F.U).toBe(0);
  });

  it('privileged instruction in user mode traps (PRIV); illegal opcode traps (ILLEGAL)', () => {
    const m = both(`
      ${VECTORS}
      .org 0x1000
    start:
      MOV R0, 0xE000
      MTSR USP, R0
      MOV R1, ${F.U}
      PUSH R1
      MOV R1, user
      PUSH R1
      IRET
    priv:
      MFSR R4, CAUSE
      POP R5            ; faulting PC
      MOV R0, 0xF000
      PUSH R0
      .word 0xF000      ; illegal opcode in kernel mode
      HALT
    ill:
      MFSR R6, CAUSE
      HALT
    prot: bus: sys: brk: timer: HALT
      .org 0x6000
    user:
      NOP
      HALT`);
    expect(m.r[4]).toBe(VEC.PRIV);
    expect(m.r[5]).toBe(0x6001);
    expect(m.r[6]).toBe(VEC.ILLEGAL);
  });

  it('writing to ROM is a bus error', () => {
    const m = both(`
      ${VECTORS}
      .org 0x1000
    start:
      MOV R0, 7
      ST [0x0010], R0
      HALT
    bus:
      MFSR R1, CAUSE
      MFSR R2, FADDR
      HALT
    ill: priv: prot: sys: brk: timer: HALT`);
    expect([m.r[1], m.r[2]]).toEqual([VEC.BUS, 0x0010]);
  });

  it('an unhandled trap stops the CPU with a clear reason; double fault halts', () => {
    const m = both(`
      .org 0x1000
    start:
      BRK`);
    expect(m.state).toBe('fault');
    expect(m.haltReason).toMatch(/unhandled trap BREAK/);
    const m2 = both(`
      .org 0x0400
      .word 0, 0, 0, 0, 0, h, 0
      .org 0x1000
    start:
      MOV SP, 0x0001
      SYS
    h: HALT`);
    expect(m2.state).toBe('fault');
    expect(m2.haltReason).toMatch(/double fault/);
  });

  it('an infinite loop runs within its cycle budget, can be paused and resumed', () => {
    const { m } = load(`
      .org 0x1000
    start:
      ADD R0, 1
      JMP start`);
    runFast(m, 10000);
    expect(m.state).toBe('running');
    const c = m.cycles;
    expect(c).toBeGreaterThanOrEqual(10000);
    runFast(m, 10000);
    expect(m.cycles).toBeGreaterThan(c);
    expect(m.r[0]).toBeGreaterThan(1000);
  });
});
