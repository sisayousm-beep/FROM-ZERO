/**
 * Two implementations of the same ALU:
 *
 *  • aluRef()  – a direct arithmetic description (used by the fast CPU)
 *  • GateALU   – the NAND network from chips.ALU, evaluated by the
 *                event-driven gate simulator (used by the precise CPU)
 *
 * The test-suite checks that both produce identical results and flags
 * (exhaustively for 4- and 8-bit widths, randomly + boundary values for 16).
 */
import { ALU, ALUOP, type FullAdderFn } from './chips';
import { compile, Netlist, type Net } from './netlist';
import { Sim } from './sim';

export interface AluResult {
  r: number;
  z: number;
  n: number;
  c: number;
  v: number;
}

/**
 * Fault hook for the fault-injection suite: every GateALU built while
 * carryBit ≥ 0 has the carry out of that full adder stuck at carryValue.
 */
export const GATEFAULT = { carryBit: -1, carryValue: 0 as 0 | 1 };

/** Fault hook for the fault-injection suite: a function that corrupts results. */
export const aluFault: { fn: ((op: number, a: number, b: number, res: AluResult) => AluResult) | null } = { fn: null };

export function aluRef(op: number, a: number, b: number, cin: number, W = 16): AluResult {
  const mask = W === 32 ? 0xffffffff : (1 << W) - 1;
  const msb = 1 << (W - 1);
  const sh = b & (W - 1);
  let r = 0;
  let c = 0;
  let v = 0;
  switch (op) {
    case ALUOP.ADD:
    case ALUOP.ADC:
    case ALUOP.SUB:
    case ALUOP.SBC: {
      const isSub = op >= 2 ? 1 : 0;
      const bb = isSub ? ~b & mask : b;
      const ci = op & 1 ? (cin & 1) ^ isSub : isSub;
      const full = a + bb + ci;
      r = full & mask;
      const cout = (full >>> W) & 1;
      const cm = (((a & (msb - 1)) + (bb & (msb - 1)) + ci) >>> (W - 1)) & 1;
      c = cout ^ isSub;
      v = cm ^ cout;
      break;
    }
    case ALUOP.AND:
      r = a & b;
      break;
    case ALUOP.OR:
      r = a | b;
      break;
    case ALUOP.XOR:
      r = a ^ b;
      break;
    case ALUOP.NOT:
      r = ~a & mask;
      break;
    case ALUOP.SHL: {
      const full = a * (1 << sh);
      r = full & mask;
      c = sh ? Math.floor(full / (mask + 1)) & 1 : 0;
      break;
    }
    case ALUOP.SHR:
      r = a >>> sh;
      c = sh ? (a >>> (sh - 1)) & 1 : 0;
      break;
    case ALUOP.SAR: {
      const s = a & msb ? a - (mask + 1) : a;
      r = (s >> sh) & mask;
      c = sh ? (a >>> (sh - 1)) & 1 : 0;
      break;
    }
    case ALUOP.PASSA:
      r = a;
      break;
    case ALUOP.PASSB:
      r = b;
      break;
    default:
      r = 0;
  }
  const res = { r, z: r === 0 ? 1 : 0, n: r & msb ? 1 : 0, c, v };
  return aluFault.fn ? aluFault.fn(op, a, b, res) : res;
}

export interface AluTrace {
  /** Simulation time when the inputs were applied. */
  start: number;
  /** Steps of gate delay until the network settled. */
  steps: number;
  /** Gate evaluations performed during this operation. */
  evaluations: number;
  /** Per full adder: inputs, outputs and when each output last changed. */
  bits: { a: number; b: number; cin: number; sum: number; cout: number; tSum: number; tCout: number }[];
  /** B after the subtract inverter, and the adder's carry-in. */
  bInv: number;
  cinAdder: number;
}

export class GateALU {
  readonly width: number;
  readonly nl: Netlist;
  readonly sim: Sim;
  readonly pins: ReturnType<typeof ALU>;
  private faNets: { a: Net; b: Net; cin: Net; sum: Net; cout: Net }[];
  lastTrace: AluTrace | null = null;
  operations = 0;

  /**
   * @param fullAdder builds each of the adder's full adders; by default the
   *   chip-library one (15 NANDs). Journey passes the learner's own circuit,
   *   so the CPU then adds with what the learner built.
   */
  constructor(width = 16, fullAdder?: FullAdderFn) {
    this.width = width;
    const nl = new Netlist();
    const a = nl.inputs(width, 'A');
    const b = nl.inputs(width, 'B');
    const op = nl.inputs(4, 'OP');
    const cin = nl.input('CIN');
    this.pins = ALU(nl, a, b, op, cin, fullAdder);
    this.nl = nl;
    this.sim = new Sim(compile(nl));
    const fas = nl.find('FullAdder', this.pins.instId);
    this.faNets = fas.map((fa) => ({
      a: fa.inputs.a[0],
      b: fa.inputs.b[0],
      cin: fa.inputs.cin[0],
      sum: fa.outputs.sum[0],
      cout: fa.outputs.carry[0],
    }));
    if (GATEFAULT.carryBit >= 0 && GATEFAULT.carryBit < this.faNets.length) this.stickCarry(GATEFAULT.carryBit, GATEFAULT.carryValue);
  }

  /** Fault injection: hold the carry out of full adder `bit` at a value (−1 heals it). */
  stickCarry(bit: number, value: -1 | 0 | 1): void {
    this.sim.setStuck(this.faNets[bit].cout, value);
    if (value < 0) this.sim.settle(100000);
  }

  get gateCount(): number {
    return this.nl.gateCount;
  }

  /** Apply inputs, let the NAND network settle, read the outputs. */
  compute(op: number, a: number, b: number, cin: number, trace = false): AluResult {
    const s = this.sim;
    const p = this.pins;
    const start = s.time;
    const ev0 = s.evaluations;
    s.setBus(p.a, a);
    s.setBus(p.b, b);
    s.setBus(p.op, op);
    s.set(p.cin, cin);
    const res = s.settle(100000);
    if (!res.stable) throw new Error('ALU network did not settle');
    this.operations++;
    const out: AluResult = {
      r: s.getBus(p.r),
      z: s.get(p.z),
      n: s.get(p.n),
      c: s.get(p.c),
      v: s.get(p.v),
    };
    if (trace) {
      const t = s.t;
      const rep = s.c.rep;
      this.lastTrace = {
        start,
        steps: res.steps,
        evaluations: s.evaluations - ev0,
        bits: this.faNets.map((f) => ({
          a: s.get(f.a),
          b: s.get(f.b),
          cin: s.get(f.cin),
          sum: s.get(f.sum),
          cout: s.get(f.cout),
          tSum: Math.max(-1, t[rep[f.sum]] - start),
          tCout: Math.max(-1, t[rep[f.cout]] - start),
        })),
        bInv: s.getBus(p.adder.bInv),
        cinAdder: s.get(p.adder.cinAdder),
      };
    }
    return out;
  }
}
