/**
 * The chip library. Everything here is ultimately a network of 2-input
 * NAND gates created through Netlist.nand(); the hierarchy (which NANDs form
 * which XOR, which XORs form which full adder, …) is recorded so the user
 * interface can open any chip and look inside it.
 *
 * Layer 1: NOT, AND, OR, XOR, NOR, XNOR, MUX, DMUX, multi-bit variants
 * Layer 2: decoder, encoder, comparator, half/full adder, ripple adder,
 *          incrementer, barrel shifter, ALU
 * Layer 3: SR latch, D latch, D flip-flop, register, counter (PC), RAM8
 */
import { HIGH, LOW, Netlist, type Net } from './netlist';

// ───────────────────────────── Layer 1: gates ─────────────────────────────

export function NOT(nl: Netlist, a: Net, name?: string): Net {
  nl.begin('NOT', { in: a }, name);
  const out = nl.nand(a, a);
  nl.end({ out });
  return out;
}

export function AND(nl: Netlist, a: Net, b: Net, name?: string): Net {
  nl.begin('AND', { a, b }, name);
  const n = nl.nand(a, b);
  const out = NOT(nl, n);
  nl.end({ out });
  return out;
}

export function OR(nl: Netlist, a: Net, b: Net, name?: string): Net {
  nl.begin('OR', { a, b }, name);
  const out = nl.nand(NOT(nl, a), NOT(nl, b));
  nl.end({ out });
  return out;
}

export function NOR(nl: Netlist, a: Net, b: Net, name?: string): Net {
  nl.begin('NOR', { a, b }, name);
  const out = NOT(nl, OR(nl, a, b));
  nl.end({ out });
  return out;
}

export function XOR(nl: Netlist, a: Net, b: Net, name?: string): Net {
  nl.begin('XOR', { a, b }, name);
  const n = nl.nand(a, b);
  const out = nl.nand(nl.nand(a, n), nl.nand(b, n));
  nl.end({ out });
  return out;
}

export function XNOR(nl: Netlist, a: Net, b: Net, name?: string): Net {
  nl.begin('XNOR', { a, b }, name);
  const out = NOT(nl, XOR(nl, a, b));
  nl.end({ out });
  return out;
}

/** 2:1 multiplexer: out = sel ? b : a. */
export function MUX(nl: Netlist, a: Net, b: Net, sel: Net, name?: string): Net {
  nl.begin('MUX', { a, b, sel }, name);
  const out = nl.nand(nl.nand(a, NOT(nl, sel)), nl.nand(b, sel));
  nl.end({ out });
  return out;
}

/** 1:2 demultiplexer: routes `inp` to a (sel=0) or b (sel=1). */
export function DMUX(nl: Netlist, inp: Net, sel: Net, name?: string): [Net, Net] {
  nl.begin('DMUX', { in: inp, sel }, name);
  const a = AND(nl, inp, NOT(nl, sel));
  const b = AND(nl, inp, sel);
  nl.end({ a, b });
  return [a, b];
}

/** 3-input NAND built from 2-input NANDs. */
export function NAND3(nl: Netlist, a: Net, b: Net, c: Net): Net {
  return nl.nand(AND(nl, a, b), c);
}

export function bitwise(
  nl: Netlist,
  type: string,
  op: (nl: Netlist, a: Net, b: Net) => Net,
  a: Net[],
  b: Net[],
): Net[] {
  nl.begin(type, { a, b });
  const out = a.map((x, i) => op(nl, x, b[i]));
  nl.end({ out });
  return out;
}

export const AND16 = (nl: Netlist, a: Net[], b: Net[]) => bitwise(nl, `AND${a.length}`, AND, a, b);
export const OR16 = (nl: Netlist, a: Net[], b: Net[]) => bitwise(nl, `OR${a.length}`, OR, a, b);
export const XOR16 = (nl: Netlist, a: Net[], b: Net[]) => bitwise(nl, `XOR${a.length}`, XOR, a, b);

export function NOT16(nl: Netlist, a: Net[]): Net[] {
  nl.begin(`NOT${a.length}`, { in: a });
  const out = a.map((x) => NOT(nl, x));
  nl.end({ out });
  return out;
}

export function MUXN(nl: Netlist, a: Net[], b: Net[], sel: Net): Net[] {
  nl.begin(`MUX${a.length}`, { a, b, sel });
  const out = a.map((x, i) => MUX(nl, x, b[i], sel));
  nl.end({ out });
  return out;
}

/** 4-way mux of single bits; sel = [s0, s1]. */
export function MUX4(nl: Netlist, a: Net, b: Net, c: Net, d: Net, s0: Net, s1: Net): Net {
  nl.begin('MUX4WAY', { a, b, c, d, sel: [s0, s1] });
  const out = MUX(nl, MUX(nl, a, b, s0), MUX(nl, c, d, s0), s1);
  nl.end({ out });
  return out;
}

/** OR of many bits, as a balanced tree. */
export function ORTREE(nl: Netlist, xs: Net[]): Net {
  nl.begin(`OR${xs.length}WAY`, { in: xs });
  let layer = xs.slice();
  if (layer.length === 0) layer = [LOW];
  while (layer.length > 1) {
    const next: Net[] = [];
    for (let i = 0; i < layer.length; i += 2) {
      next.push(i + 1 < layer.length ? OR(nl, layer[i], layer[i + 1]) : layer[i]);
    }
    layer = next;
  }
  const out = layer[0];
  nl.end({ out });
  return out;
}

export function ANDTREE(nl: Netlist, xs: Net[]): Net {
  nl.begin(`AND${xs.length}WAY`, { in: xs });
  let layer = xs.slice();
  if (layer.length === 0) layer = [HIGH];
  while (layer.length > 1) {
    const next: Net[] = [];
    for (let i = 0; i < layer.length; i += 2) {
      next.push(i + 1 < layer.length ? AND(nl, layer[i], layer[i + 1]) : layer[i]);
    }
    layer = next;
  }
  const out = layer[0];
  nl.end({ out });
  return out;
}

// ──────────────────────── Layer 2: combinational ────────────────────────

/** n→2^n decoder: exactly one output is HIGH (when enable is HIGH). */
export function DECODER(nl: Netlist, sel: Net[], enable: Net = HIGH): Net[] {
  nl.begin(`DECODER${sel.length}`, { sel, en: enable });
  const inv = sel.map((s) => NOT(nl, s));
  const out: Net[] = [];
  for (let k = 0; k < 1 << sel.length; k++) {
    const terms = sel.map((s, i) => ((k >> i) & 1 ? s : inv[i]));
    if (enable !== HIGH) terms.push(enable);
    out.push(ANDTREE(nl, terms));
  }
  nl.end({ out });
  return out;
}

/** 2^n→n encoder for one-hot inputs, plus a `valid` output. */
export function ENCODER(nl: Netlist, inp: Net[]): { out: Net[]; valid: Net } {
  nl.begin(`ENCODER${inp.length}`, { in: inp });
  const bits = Math.round(Math.log2(inp.length));
  const out: Net[] = [];
  for (let b = 0; b < bits; b++) {
    out.push(ORTREE(nl, inp.filter((_, i) => (i >> b) & 1)));
  }
  const valid = ORTREE(nl, inp);
  nl.end({ out, valid });
  return { out, valid };
}

export function HALFADDER(nl: Netlist, a: Net, b: Net, name?: string): { sum: Net; carry: Net } {
  nl.begin('HalfAdder', { a, b }, name);
  const sum = XOR(nl, a, b);
  const carry = AND(nl, a, b);
  nl.end({ sum, carry });
  return { sum, carry };
}

export function FULLADDER(nl: Netlist, a: Net, b: Net, c: Net, name?: string): { sum: Net; carry: Net } {
  nl.begin('FullAdder', { a, b, cin: c }, name);
  const h1 = HALFADDER(nl, a, b, 'ha1');
  const h2 = HALFADDER(nl, h1.sum, c, 'ha2');
  const carry = OR(nl, h1.carry, h2.carry);
  nl.end({ sum: h2.sum, carry });
  return { sum: h2.sum, carry };
}

/**
 * Ripple-carry adder. `cm` is the carry INTO the most significant bit, used
 * for the signed-overflow flag (V = cm XOR cout).
 */
/** A full adder builder: the chip below, or (Journey) a circuit the learner built. */
export type FullAdderFn = (nl: Netlist, a: Net, b: Net, c: Net, name?: string) => { sum: Net; carry: Net };

export function ADDER(nl: Netlist, a: Net[], b: Net[], cin: Net = LOW, fullAdder: FullAdderFn = FULLADDER): { sum: Net[]; cout: Net; cm: Net } {
  nl.begin(`Adder${a.length}`, { a, b, cin });
  const sum: Net[] = [];
  let c = cin;
  let cm = cin;
  for (let i = 0; i < a.length; i++) {
    if (i === a.length - 1) cm = c;
    const fa = fullAdder(nl, a[i], b[i], c, `fa${i}`);
    sum.push(fa.sum);
    c = fa.carry;
  }
  nl.end({ sum, cout: c, cm });
  return { sum, cout: c, cm };
}

/** Incrementer: a + 1 using a chain of half adders. */
export function INCREMENTER(nl: Netlist, a: Net[]): Net[] {
  nl.begin(`Inc${a.length}`, { a });
  const out: Net[] = [];
  let c: Net = HIGH;
  for (let i = 0; i < a.length; i++) {
    const h = HALFADDER(nl, a[i], c, `ha${i}`);
    out.push(h.sum);
    c = h.carry;
  }
  nl.end({ out });
  return out;
}

/** Magnitude comparator built on a subtractor: A − B. */
export function COMPARATOR(nl: Netlist, a: Net[], b: Net[]): { eq: Net; lt: Net; gt: Net } {
  nl.begin(`Comparator${a.length}`, { a, b });
  const nb = NOT16(nl, b);
  const s = ADDER(nl, a, nb, HIGH);
  const eq = NOT(nl, ORTREE(nl, s.sum));
  const lt = NOT(nl, s.cout); // borrow ⇒ a < b (unsigned)
  const gt = NOR(nl, eq, lt);
  nl.end({ eq, lt, gt });
  return { eq, lt, gt };
}

/**
 * Logarithmic barrel shifter, one extra bit wide so that the last bit shifted
 * out is available as a carry. Stage k shifts by 2^k when amt[k] is HIGH.
 */
export function SHIFTER_LEFT(nl: Netlist, a: Net[], amt: Net[]): { out: Net[]; carry: Net } {
  nl.begin(`ShiftLeft${a.length}`, { a, amt });
  const W = a.length;
  let x = [...a, LOW]; // x[W] is the carry slot
  amt.forEach((s, k) => {
    const d = 1 << k;
    x = x.map((bit, i) => MUX(nl, bit, i >= d ? x[i - d] : LOW, s));
  });
  const out = x.slice(0, W);
  const carry = x[W];
  nl.end({ out, carry });
  return { out, carry };
}

export function SHIFTER_RIGHT(nl: Netlist, a: Net[], amt: Net[], fill: Net): { out: Net[]; carry: Net } {
  nl.begin(`ShiftRight${a.length}`, { a, amt, fill });
  const W = a.length;
  let x = [LOW, ...a]; // x[0] is the carry slot (position −1)
  amt.forEach((s, k) => {
    const d = 1 << k;
    x = x.map((bit, j) => MUX(nl, bit, j + d <= W ? x[j + d] : fill, s));
  });
  const out = x.slice(1);
  const carry = x[0];
  nl.end({ out, carry });
  return { out, carry };
}

/** ALU function codes (4-bit). Shared by the gate-level ALU and the CPU. */
export const ALUOP = {
  ADD: 0,
  ADC: 1,
  SUB: 2,
  SBC: 3,
  AND: 4,
  OR: 5,
  XOR: 6,
  NOT: 7,
  SHL: 8,
  SHR: 9,
  SAR: 10,
  PASSA: 11,
  PASSB: 12,
} as const;
export const ALUOP_NAMES = ['ADD', 'ADC', 'SUB', 'SBC', 'AND', 'OR', 'XOR', 'NOT', 'SHL', 'SHR', 'SAR', 'PASSA', 'PASSB', '—', '—', '—'];

export interface AluPins {
  a: Net[];
  b: Net[];
  op: Net[];
  cin: Net;
  r: Net[];
  z: Net;
  n: Net;
  c: Net;
  v: Net;
  /** Internal points of interest for visualisation. */
  adder: { sum: Net[]; cout: Net; cm: Net; bInv: Net[]; cinAdder: Net };
  instId: number;
}

/**
 * The arithmetic logic unit, width W (a power of two). Pure NAND network.
 *
 *  op[3:2]=00 arithmetic  (ADD, ADC, SUB, SBC)      via ripple-carry adder
 *  op[3:2]=01 logic       (AND, OR, XOR, NOT A)
 *  op[3:2]=10 shift/pass  (SHL, SHR, SAR, PASS A)   via barrel shifters
 *  op[3:2]=11 pass B      (op 12), ops 13–15 give 0
 *
 * Flags: Z (result is zero), N (sign bit), C (carry out / borrow / last bit
 * shifted out), V (signed overflow, arithmetic only).
 */
export function ALU(nl: Netlist, a: Net[], b: Net[], op: Net[], cin: Net, fullAdder: FullAdderFn = FULLADDER): AluPins {
  const W = a.length;
  const instId = nl.begin(`ALU${W}`, { a, b, op, cin }, 'alu');
  const [o0, o1, o2, o3] = op;

  // Arithmetic unit
  nl.begin('ArithUnit', { a, b, op, cin }, 'arith');
  const bInv = b.map((x) => XOR(nl, x, o1)); // subtract ⇒ invert B
  const cinAdder = MUX(nl, o1, XOR(nl, cin, o1), o0); // ADD:0 ADC:C SUB:1 SBC:¬C
  const add = ADDER(nl, a, bInv, cinAdder, fullAdder);
  const cArith = XOR(nl, add.cout, o1); // subtract ⇒ carry flag means borrow
  const vArith = XOR(nl, add.cm, add.cout);
  nl.end({ sum: add.sum, c: cArith, v: vArith });

  // Logic unit
  nl.begin('LogicUnit', { a, b, op: [o0, o1] }, 'logic');
  const andv = AND16(nl, a, b);
  const orv = OR16(nl, a, b);
  const xorv = XOR16(nl, a, b);
  const notv = NOT16(nl, a);
  const logic = a.map((_, i) => MUX4(nl, andv[i], orv[i], xorv[i], notv[i], o0, o1));
  nl.end({ out: logic });

  // Shift unit
  const shBits = Math.round(Math.log2(W));
  const amt = b.slice(0, shBits);
  nl.begin('ShiftUnit', { a, amt, op: [o0, o1] }, 'shift');
  const left = SHIFTER_LEFT(nl, a, amt);
  const fill = AND(nl, a[W - 1], o1); // SAR fills with the sign bit
  const right = SHIFTER_RIGHT(nl, a, amt, fill);
  const shift = a.map((x, i) => MUX4(nl, left.out[i], right.out[i], right.out[i], x, o0, o1));
  const cShift = MUX4(nl, left.carry, right.carry, right.carry, LOW, o0, o1);
  nl.end({ out: shift, c: cShift });

  // Pass-B group
  const passB = NOR(nl, o0, o1);
  const grp3 = b.map((x) => AND(nl, x, passB));

  // Result selection and flags
  nl.begin('ResultMux', { op: [o2, o3] }, 'select');
  const r = a.map((_, i) => MUX4(nl, add.sum[i], logic[i], shift[i], grp3[i], o2, o3));
  nl.end({ out: r });

  nl.begin('Flags', { r, op }, 'flags');
  const z = NOT(nl, ORTREE(nl, r));
  const n = r[W - 1];
  const c = MUX4(nl, cArith, LOW, cShift, LOW, o2, o3);
  const isArith = NOR(nl, o2, o3);
  const v = AND(nl, vArith, isArith);
  nl.end({ z, n, c, v });

  nl.end({ r, z, n, c, v });
  return { a, b, op, cin, r, z, n, c, v, adder: { sum: add.sum, cout: add.cout, cm: add.cm, bInv, cinAdder }, instId };
}

// ───────────────────────── Layer 3: sequential ─────────────────────────

/** SR latch from cross-coupled NANDs; inputs are active-LOW (S̄, R̄). */
export function SRLATCH(nl: Netlist, sn: Net, rn: Net, name?: string): { q: Net; qn: Net } {
  nl.begin('SRLatch', { sn, rn }, name);
  const q = nl.net();
  const qn = nl.net();
  // The Q̄ gate is created first: the power-on relaxation then settles every
  // latch to Q = 0, so registers and memories start out cleared.
  nl.nand(rn, q, qn);
  nl.nand(sn, qn, q);
  nl.end({ q, qn });
  return { q, qn };
}

/** Gated D latch: transparent while `en` is HIGH, holds otherwise. */
export function DLATCH(nl: Netlist, d: Net, en: Net, dn?: Net, name?: string): { q: Net; qn: Net } {
  nl.begin('DLatch', { d, en }, name);
  const notD = dn ?? NOT(nl, d);
  const s = nl.nand(d, en);
  const r = nl.nand(notD, en);
  const l = SRLATCH(nl, s, r);
  nl.end({ q: l.q, qn: l.qn });
  return l;
}

/**
 * Master–slave D flip-flop (rising-edge triggered). The master latch is
 * transparent while CLK is LOW; the slave copies the master while CLK is
 * HIGH. Net effect: Q takes the value of D at the moment CLK rises.
 */
export function DFF(nl: Netlist, d: Net, clk: Net, name?: string): { q: Net; qn: Net } {
  nl.begin('DFF', { d, clk }, name);
  const nclk = NOT(nl, clk);
  const master = DLATCH(nl, d, nclk, undefined, 'master');
  const slave = DLATCH(nl, master.q, clk, master.qn, 'slave');
  nl.end({ q: slave.q, qn: slave.qn });
  return slave;
}

/** 1-bit register: loads `inp` on the rising clock edge when `load` is HIGH. */
export function BIT(nl: Netlist, inp: Net, load: Net, clk: Net, name?: string): Net {
  nl.begin('Bit', { in: inp, load, clk }, name);
  const q = nl.net();
  const d = MUX(nl, q, inp, load);
  const ff = DFF(nl, d, clk);
  nl.alias(q, ff.q);
  nl.end({ out: ff.q });
  return ff.q;
}

export function REGISTER(nl: Netlist, inp: Net[], load: Net, clk: Net, name?: string): Net[] {
  nl.begin(`Register${inp.length}`, { in: inp, load, clk }, name);
  const out = inp.map((x, i) => BIT(nl, x, load, clk, `bit${i}`));
  nl.end({ out });
  return out;
}

/**
 * Program counter: on each rising edge
 *   reset ⇒ 0, else load ⇒ in, else inc ⇒ out + 1, else hold.
 */
export function COUNTER(nl: Netlist, inp: Net[], load: Net, inc: Net, reset: Net, clk: Net): Net[] {
  nl.begin(`PC${inp.length}`, { in: inp, load, inc, reset, clk }, 'pc');
  const fb = inp.map(() => nl.net());
  const plus = INCREMENTER(nl, fb);
  const afterInc = MUXN(nl, fb, plus, inc);
  const afterLoad = MUXN(nl, afterInc, inp, load);
  const zero = inp.map(() => LOW);
  const next = MUXN(nl, afterLoad, zero, reset);
  const out = REGISTER(nl, next, HIGH, clk, 'reg');
  fb.forEach((f, i) => nl.alias(f, out[i]));
  nl.end({ out });
  return out;
}

/** RAM with 2^addr.length words of inp.length bits, built from registers. */
export function RAM(nl: Netlist, inp: Net[], addr: Net[], load: Net, clk: Net): { out: Net[]; words: Net[][]; select: Net[] } {
  const size = 1 << addr.length;
  nl.begin(`RAM${size}`, { in: inp, addr, load, clk }, 'ram');
  const select = DECODER(nl, addr, load);
  const words = select.map((sel, k) => REGISTER(nl, inp, sel, clk, `word${k}`));
  // Read port: mux tree over the words.
  let layer = words;
  addr.forEach((s) => {
    const next: Net[][] = [];
    for (let i = 0; i < layer.length; i += 2) next.push(MUXN(nl, layer[i], layer[i + 1], s));
    layer = next;
  });
  const out = layer[0];
  nl.end({ out });
  return { out, words, select };
}
