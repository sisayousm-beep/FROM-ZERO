/**
 * Z16 disassembler: machine words → readable assembly.
 * The output re-assembles to exactly the same words (tested).
 */
import {
  AMODE, classify, COND_JUMP_NAMES, FN, FN_NAMES, fieldMinor, fieldRd, fieldRs, hasImm, PORT_NAMES, REG_NAMES, SR_NAMES,
  SYSOP_NAMES,
} from '../isa/isa';

export interface DisasmLine {
  addr: number;
  words: number[];
  text: string;
  mnemonic: string;
}

const h = (v: number) => '0x' + (v & 0xffff).toString(16).toUpperCase().padStart(4, '0');

export function disassembleOne(w: number, next: number | undefined, addr = 0, symbols?: Map<number, string>): DisasmLine {
  const k = classify(w);
  const rd = REG_NAMES[fieldRd(w)];
  const rs = REG_NAMES[fieldRs(w)];
  const minor = fieldMinor(w);
  const imm = next ?? 0;
  const target = (v: number) => symbols?.get(v) ?? h(v);
  const words = hasImm(w) ? [w, imm & 0xffff] : [w];
  const signed = (v: number) => (v & 0x8000 ? v - 0x10000 : v);
  let text: string;
  switch (k) {
    case 'nop': case 'halt': case 'wait': case 'ei': case 'di': case 'sys': case 'iret': case 'brk':
      text = SYSOP_NAMES[minor];
      break;
    case 'alu':
    case 'mul':
      if (minor === FN.NOT || minor === FN.NEG) text = `${FN_NAMES[minor]} ${rd}`;
      else text = `${FN_NAMES[minor]} ${rd}, ${rs}`;
      break;
    case 'alui':
    case 'muli': {
      const shift = minor === FN.SHL || minor === FN.SHR || minor === FN.SAR;
      text = `${FN_NAMES[minor]} ${rd}, ${shift || imm < 256 ? String(imm) : h(imm)}`;
      break;
    }
    case 'ld':
    case 'st': {
      let mem: string;
      if (minor === AMODE.REG) mem = `[${rs}]`;
      else if (minor === AMODE.REGOFF) {
        const off = signed(imm);
        mem = off < 0 ? `[${rs} - ${-off}]` : `[${rs} + ${off}]`;
      } else mem = `[${target(imm)}]`;
      text = k === 'ld' ? `LD ${rd}, ${mem}` : `ST ${mem}, ${rd}`;
      break;
    }
    case 'push': text = `PUSH ${rd}`; break;
    case 'pop': text = `POP ${rd}`; break;
    case 'jmp': text = `${COND_JUMP_NAMES[minor & 15]} ${target(imm)}`; break;
    case 'jmpr': text = `${COND_JUMP_NAMES[minor & 15]} ${rd}`; break;
    case 'call': text = `CALL ${target(imm)}`; break;
    case 'callr': text = `CALL ${rd}`; break;
    case 'ret': text = 'RET'; break;
    case 'in': text = `IN ${rd}, ${'0x' + minor.toString(16).toUpperCase().padStart(2, '0')}`; break;
    case 'out': text = `OUT ${'0x' + minor.toString(16).toUpperCase().padStart(2, '0')}, ${rd}`; break;
    case 'mfsr': text = `MFSR ${rd}, ${SR_NAMES[minor]}`; break;
    case 'mtsr': text = `MTSR ${SR_NAMES[minor]}, ${rd}`; break;
    default:
      text = `.word ${h(w)}   ; (illegal)`;
  }
  void PORT_NAMES;
  return { addr, words, text, mnemonic: text.split(' ')[0] };
}

/** Disassemble `count` instructions starting at `addr`, reading through `read`. */
export function disassemble(read: (a: number) => number, addr: number, count: number, symbols?: Map<number, string>): DisasmLine[] {
  const out: DisasmLine[] = [];
  let a = addr & 0xffff;
  for (let i = 0; i < count; i++) {
    const w = read(a);
    const line = disassembleOne(w, read((a + 1) & 0xffff), a, symbols);
    out.push(line);
    a = (a + line.words.length) & 0xffff;
  }
  return out;
}

/** Comment describing an I/O port, for the debugger. */
export function portComment(w: number): string {
  const k = classify(w);
  if (k === 'in' || k === 'out') return PORT_NAMES[fieldMinor(w)] ?? '';
  return '';
}
