import { describe, expect, it } from 'vitest';
import { assemble } from '../src/core/asm/assembler';
import { disassemble, disassembleOne } from '../src/core/asm/disassembler';
import { AMODE, canonicalize, classify, enc, FN, hasImm, MAJOR, SYSOP } from '../src/core/isa/isa';

describe('ZASM assembler', () => {
  it('encodes each instruction form', () => {
    const a = assemble(`
      .org 0x100
      NOP
      MOV R1, R2
      MOV R3, 0x1234
      ADD R1, -1
      LD R2, [R3]
      LD R2, [FP - 2]
      LD R2, [0x8000]
      ST [SP + 1], R4
      PUSH R5
      POP R6
      JLT 0x200
      JMP R4
      CALL 0x300
      RET
      IN R0, 0x11
      OUT 0x00, R1
      MFSR R2, FLAGS
      MTSR USP, R3
      NOT R1
      HALT`);
    expect(a.errors).toEqual([]);
    expect(Array.from(a.image)).toEqual([
      enc(MAJOR.SYS, 0, 0, SYSOP.NOP),
      enc(MAJOR.ALU, 1, 2, FN.MOV),
      enc(MAJOR.ALUI, 3, 0, FN.MOV), 0x1234,
      enc(MAJOR.ALUI, 1, 0, FN.ADD), 0xffff,
      enc(MAJOR.LD, 2, 3, AMODE.REG),
      enc(MAJOR.LD, 2, 6, AMODE.REGOFF), 0xfffe,
      enc(MAJOR.LD, 2, 0, AMODE.ABS), 0x8000,
      enc(MAJOR.ST, 4, 7, AMODE.REGOFF), 1,
      enc(MAJOR.STACK, 5, 0, 0),
      enc(MAJOR.STACK, 6, 0, 1),
      enc(MAJOR.JMP, 0, 0, 9), 0x200,
      enc(MAJOR.JMP, 4, 0, 16),
      enc(MAJOR.CALL, 0, 0, 0), 0x300,
      enc(MAJOR.RET, 0, 0, 0),
      enc(MAJOR.IN, 0, 0, 0x11),
      enc(MAJOR.OUT, 1, 0, 0),
      enc(MAJOR.MFSR, 2, 0, 0),
      enc(MAJOR.MTSR, 3, 0, 1),
      enc(MAJOR.ALU, 1, 0, FN.NOT),
      enc(MAJOR.SYS, 0, 0, SYSOP.HALT),
    ]);
    expect(a.origin).toBe(0x100);
  });

  it('labels, local labels, constants, expressions and $', () => {
    const a = assemble(`
    SIZE = 4 * 2
    BASE .equ 0x2000
      .equ TOP, BASE + SIZE
      .org BASE
    f:  JMP @x
    @x: JMP @x
    g:  JMP @x          ; a different @x
    @x: .word $, TOP, (1 << 4) | 3, 'Z' - 'A', SIZE % 3, -SIZE
      .word f, g`);
    expect(a.errors).toEqual([]);
    const m = a.memory;
    expect(m.get(0x2001)).toBe(0x2002);
    expect(m.get(0x2003)).toBe(0x2002);
    expect(m.get(0x2005)).toBe(0x2006);
    expect([0, 1, 2, 3, 4, 5].map((k) => m.get(0x2006 + k))).toEqual([0x2006, 0x2008, 19, 25, 2, 0xfff8]);
    expect(m.get(0x200c)).toBe(0x2000);
    expect(m.get(0x200d)).toBe(0x2004);
    expect(a.symbols.get('TOP')).toBe(0x2008);
  });

  it('reports meaningful errors with line numbers', () => {
    const a = assemble(`MOV R1, 2
MOVE R1, 3
JMP nowhere
ADD R1
x: NOP
x: NOP
OUT 99, R1
LD R1, R2
MOV R1, 70000
.bogus 1`);
    const byLine = new Map(a.errors.map((e) => [e.line, e.message]));
    expect(a.ok).toBe(false);
    expect(byLine.get(2)).toMatch(/알 수 없는 명령어 'MOVE'.*MOV/);
    expect(byLine.get(3)).toMatch(/정의되지 않은 이름 'nowhere'/);
    expect(byLine.get(4)).toMatch(/피연산자가 2개/);
    expect(byLine.get(6)).toMatch(/이미 정의/);
    expect(byLine.get(7)).toMatch(/0–63/);
    expect(byLine.get(8)).toMatch(/\[주소\]/);
    expect(byLine.get(9)).toMatch(/16비트/);
    expect(byLine.get(10)).toMatch(/알 수 없는 지시어/);
    expect(byLine.has(1)).toBe(false);
  });

  it('records source maps for assembly lines and .loc high-level lines', () => {
    const a = assemble(`
      .org 0x6000
      .loc "prog.sd" 3
      MOV R0, 13
      ADD R0, 7
      .loc "prog.sd" 4
      ST [0x7000], R0`);
    expect(a.asmLines.get(0x6000)?.line).toBe(4);
    expect(a.srcLines.get(0x6000)).toEqual({ file: 'prog.sd', line: 3 });
    expect(a.srcLines.get(0x6002)).toEqual({ file: 'prog.sd', line: 3 });
    expect(a.srcLines.get(0x6004)).toEqual({ file: 'prog.sd', line: 4 });
  });

  it('strings with escapes', () => {
    const a = assemble(`.str "A\\tB\\"\\x41\\\\"`);
    expect(Array.from(a.image)).toEqual([65, 9, 66, 34, 65, 92, 0]);
  });
});

describe('disassembler', () => {
  it('round trip: every canonical instruction word re-assembles to the same machine code', () => {
    let checked = 0;
    for (let w = 0; w < 65536; w++) {
      if (classify(w) === 'illegal') continue;
      const c = canonicalize(w);
      if (c !== w) continue; // each canonical word once
      const imm = (w * 7919 + 13) & 0xffff;
      const line = disassembleOne(c, imm);
      const a = assemble(line.text);
      if (!a.ok) throw new Error(`${c.toString(16)} → "${line.text}": ${a.errors[0].message}`);
      const expected = hasImm(c) ? [c, imm] : [c];
      if (Array.from(a.image).join() !== expected.join()) throw new Error(`${c.toString(16)} → "${line.text}" → ${Array.from(a.image)}`);
      checked++;
    }
    expect(checked).toBe(2569); // every canonical encoding of every instruction class
  });

  it('disassembles a program as written', () => {
    const src = ['MOV R1, 10', 'ADD R0, R1', 'SUB R1, 1', 'JNZ 0x1002', 'ST [0x2000], R0', 'HALT'];
    const a = assemble(['.org 0x1000', ...src].join('\n'));
    const lines = disassemble((x) => a.memory.get(x) ?? 0, 0x1000, src.length);
    expect(lines.map((l) => l.text)).toEqual(src);
  });
});
