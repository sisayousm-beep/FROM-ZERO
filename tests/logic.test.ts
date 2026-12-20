import { describe, expect, it } from 'vitest';
import { compile, Netlist, type Net } from '../src/core/logic/netlist';
import { Sim } from '../src/core/logic/sim';
import * as C from '../src/core/logic/chips';
import { aluRef, GateALU } from '../src/core/logic/alu';

/** Build a combinational circuit with n single-bit inputs and evaluate every input combination. */
function truthTable(nIn: number, build: (nl: Netlist, ins: Net[]) => Net[]): number[][] {
  const nl = new Netlist();
  const ins = nl.inputs(nIn);
  const outs = build(nl, ins);
  const sim = new Sim(compile(nl));
  const rows: number[][] = [];
  for (let x = 0; x < 1 << nIn; x++) {
    ins.forEach((n, i) => sim.set(n, (x >> i) & 1));
    const r = sim.settle();
    expect(r.stable).toBe(true);
    rows.push(outs.map((o) => sim.get(o)));
  }
  return rows;
}

describe('Layer 1 — gates built only from NAND', () => {
  const cases: [string, (nl: Netlist, i: Net[]) => Net, (a: number, b: number) => number, number][] = [
    ['NAND', (nl, i) => nl.nand(i[0], i[1]), (a, b) => 1 - (a & b), 1],
    ['AND', (nl, i) => C.AND(nl, i[0], i[1]), (a, b) => a & b, 2],
    ['OR', (nl, i) => C.OR(nl, i[0], i[1]), (a, b) => a | b, 3],
    ['NOR', (nl, i) => C.NOR(nl, i[0], i[1]), (a, b) => 1 - (a | b), 4],
    ['XOR', (nl, i) => C.XOR(nl, i[0], i[1]), (a, b) => a ^ b, 4],
    ['XNOR', (nl, i) => C.XNOR(nl, i[0], i[1]), (a, b) => 1 - (a ^ b), 5],
  ];
  for (const [name, build, fn, gates] of cases) {
    it(`${name} truth table and gate count`, () => {
      const rows = truthTable(2, (nl, i) => [build(nl, i)]);
      rows.forEach((row, x) => expect(row[0]).toBe(fn(x & 1, (x >> 1) & 1)));
      const nl = new Netlist();
      build(nl, nl.inputs(2));
      expect(nl.gateCount).toBe(gates);
    });
  }

  it('NOT truth table', () => {
    const rows = truthTable(1, (nl, i) => [C.NOT(nl, i[0])]);
    expect(rows).toEqual([[1], [0]]);
  });

  it('MUX and DMUX', () => {
    truthTable(3, (nl, i) => [C.MUX(nl, i[0], i[1], i[2])]).forEach((row, x) => {
      const a = x & 1, b = (x >> 1) & 1, s = (x >> 2) & 1;
      expect(row[0]).toBe(s ? b : a);
    });
    truthTable(2, (nl, i) => C.DMUX(nl, i[0], i[1])).forEach((row, x) => {
      const inp = x & 1, s = (x >> 1) & 1;
      expect(row).toEqual([s ? 0 : inp, s ? inp : 0]);
    });
  });

  it('decoder 3→8 and encoder 8→3', () => {
    truthTable(3, (nl, i) => C.DECODER(nl, i)).forEach((row, x) => {
      expect(row).toEqual(Array.from({ length: 8 }, (_, k) => (k === x ? 1 : 0)));
    });
    const nl = new Netlist();
    const ins = nl.inputs(8);
    const enc = C.ENCODER(nl, ins);
    const sim = new Sim(compile(nl));
    for (let k = 0; k < 8; k++) {
      ins.forEach((n, i) => sim.set(n, i === k ? 1 : 0));
      sim.settle();
      expect(sim.getBus(enc.out)).toBe(k);
      expect(sim.get(enc.valid)).toBe(1);
    }
  });

  it('4-bit comparator (exhaustive)', () => {
    const nl = new Netlist();
    const a = nl.inputs(4), b = nl.inputs(4);
    const cmp = C.COMPARATOR(nl, a, b);
    const sim = new Sim(compile(nl));
    for (let x = 0; x < 16; x++)
      for (let y = 0; y < 16; y++) {
        sim.setBus(a, x);
        sim.setBus(b, y);
        sim.settle();
        expect([sim.get(cmp.eq), sim.get(cmp.lt), sim.get(cmp.gt)]).toEqual([+(x === y), +(x < y), +(x > y)]);
      }
  });

  it('multi-bit mux/and/or/xor/not (16-bit, random)', () => {
    const nl = new Netlist();
    const a = nl.inputs(16), b = nl.inputs(16), s = nl.input();
    const and = C.AND16(nl, a, b), or = C.OR16(nl, a, b), xor = C.XOR16(nl, a, b), not = C.NOT16(nl, a);
    const mux = C.MUXN(nl, a, b, s);
    const sim = new Sim(compile(nl));
    for (let k = 0; k < 300; k++) {
      const x = (Math.random() * 65536) | 0, y = (Math.random() * 65536) | 0, sel = k & 1;
      sim.setBus(a, x); sim.setBus(b, y); sim.set(s, sel); sim.settle();
      expect(sim.getBus(and)).toBe(x & y);
      expect(sim.getBus(or)).toBe(x | y);
      expect(sim.getBus(xor)).toBe(x ^ y);
      expect(sim.getBus(not)).toBe(~x & 0xffff);
      expect(sim.getBus(mux)).toBe(sel ? y : x);
    }
  });
});

describe('Layer 2 — adders', () => {
  it('half adder and full adder truth tables', () => {
    truthTable(2, (nl, i) => {
      const h = C.HALFADDER(nl, i[0], i[1]);
      return [h.sum, h.carry];
    }).forEach((row, x) => {
      const s = (x & 1) + ((x >> 1) & 1);
      expect(row).toEqual([s & 1, s >> 1]);
    });
    truthTable(3, (nl, i) => {
      const f = C.FULLADDER(nl, i[0], i[1], i[2]);
      return [f.sum, f.carry];
    }).forEach((row, x) => {
      const s = (x & 1) + ((x >> 1) & 1) + ((x >> 2) & 1);
      expect(row).toEqual([s & 1, s >> 1]);
    });
  });

  it('8-bit ripple adder (exhaustive 65536×2)', () => {
    const nl = new Netlist();
    const a = nl.inputs(8), b = nl.inputs(8), cin = nl.input();
    const add = C.ADDER(nl, a, b, cin);
    const sim = new Sim(compile(nl));
    for (let x = 0; x < 256; x++)
      for (let y = 0; y < 256; y++)
        for (let c = 0; c < 2; c++) {
          sim.setBus(a, x); sim.setBus(b, y); sim.set(cin, c);
          sim.settle();
          const s = x + y + c;
          if (sim.getBus(add.sum) !== (s & 255) || sim.get(add.cout) !== s >> 8) throw new Error(`${x}+${y}+${c}`);
        }
  });

  it('carry really ripples: 0xFFFF + 1 takes longer for higher bits', () => {
    const alu = new GateALU(16);
    alu.compute(0, 0, 0, 0);
    alu.compute(0, 0xffff, 1, 0, true);
    const tr = alu.lastTrace!;
    const t = tr.bits.map((b) => b.tCout);
    for (let i = 1; i < 16; i++) expect(t[i]).toBeGreaterThan(t[i - 1]);
    expect(tr.steps).toBeGreaterThan(40);
  });

  it('16-bit incrementer', () => {
    const nl = new Netlist();
    const a = nl.inputs(16);
    const out = C.INCREMENTER(nl, a);
    const sim = new Sim(compile(nl));
    for (const x of [0, 1, 0x7fff, 0x8000, 0xfffe, 0xffff, 1234, 0x00ff]) {
      sim.setBus(a, x); sim.settle();
      expect(sim.getBus(out)).toBe((x + 1) & 0xffff);
    }
  });
});

describe('Layer 2 — ALU (gate network vs reference)', () => {
  it('4-bit ALU: every op × every input × carry (exhaustive)', () => {
    const g = new GateALU(4);
    for (let op = 0; op < 16; op++)
      for (let a = 0; a < 16; a++)
        for (let b = 0; b < 16; b++)
          for (let c = 0; c < 2; c++) {
            const x = g.compute(op, a, b, c), y = aluRef(op, a, b, c, 4);
            if (JSON.stringify(x) !== JSON.stringify(y)) throw new Error(`op${op} ${a},${b},${c}: ${JSON.stringify(x)} vs ${JSON.stringify(y)}`);
          }
  });

  it('8-bit ALU: every op × every input × carry (exhaustive, 2.1M cases)', () => {
    const g = new GateALU(8);
    let n = 0;
    for (let op = 0; op < 16; op++)
      for (let a = 0; a < 256; a++)
        for (let b = 0; b < 256; b++)
          for (let c = 0; c < 2; c++) {
            const x = g.compute(op, a, b, c), y = aluRef(op, a, b, c, 8);
            if (x.r !== y.r || x.z !== y.z || x.n !== y.n || x.c !== y.c || x.v !== y.v)
              throw new Error(`op${op} ${a},${b},${c}: ${JSON.stringify(x)} vs ${JSON.stringify(y)}`);
            n++;
          }
    expect(n).toBe(16 * 256 * 256 * 2);
  });

  it('16-bit ALU: boundary values × all ops, plus 30k random cases', () => {
    const g = new GateALU(16);
    const edge = [0, 1, 2, 0x7ffe, 0x7fff, 0x8000, 0x8001, 0xfffe, 0xffff, 0x00ff, 0xff00, 0x5555, 0xaaaa, 15, 16, 17];
    const check = (op: number, a: number, b: number, c: number) => {
      const x = g.compute(op, a, b, c), y = aluRef(op, a, b, c, 16);
      if (x.r !== y.r || x.z !== y.z || x.n !== y.n || x.c !== y.c || x.v !== y.v)
        throw new Error(`op${op} ${a},${b},${c}: ${JSON.stringify(x)} vs ${JSON.stringify(y)}`);
    };
    for (let op = 0; op < 16; op++) for (const a of edge) for (const b of edge) for (const c of [0, 1]) check(op, a, b, c);
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 8) & 0xffff;
    for (let k = 0; k < 30000; k++) check(rnd() & 15, rnd(), rnd(), rnd() & 1);
  });

  it('reference ALU flags on known cases', () => {
    expect(aluRef(0, 0x7fff, 1, 0)).toEqual({ r: 0x8000, z: 0, n: 1, c: 0, v: 1 });
    expect(aluRef(0, 0xffff, 1, 0)).toEqual({ r: 0, z: 1, n: 0, c: 1, v: 0 });
    expect(aluRef(2, 3, 5, 0)).toEqual({ r: 0xfffe, z: 0, n: 1, c: 1, v: 0 }); // borrow
    expect(aluRef(2, 0x8000, 1, 0)).toEqual({ r: 0x7fff, z: 0, n: 0, c: 0, v: 1 });
    expect(aluRef(8, 0x8001, 1, 0)).toEqual({ r: 0x0002, z: 0, n: 0, c: 1, v: 0 });
    expect(aluRef(10, 0x8000, 15, 0).r).toBe(0xffff);
    expect(aluRef(9, 0x8000, 15, 0).r).toBe(1);
  });
});

describe('Layer 3 — sequential logic', () => {
  it('SR latch remembers (active-low inputs)', () => {
    const nl = new Netlist();
    const sn = nl.input(), rn = nl.input();
    const l = C.SRLATCH(nl, sn, rn);
    const sim = new Sim(compile(nl));
    const apply = (s: number, r: number) => { sim.set(sn, s); sim.set(rn, r); return sim.settle(); };
    apply(1, 1);
    apply(0, 1); expect(sim.get(l.q)).toBe(1);
    apply(1, 1); expect(sim.get(l.q)).toBe(1); // remembers
    apply(1, 0); expect(sim.get(l.q)).toBe(0);
    apply(1, 1); expect(sim.get(l.q)).toBe(0); // remembers
    expect(sim.get(l.qn)).toBe(1);
  });

  it('releasing the forbidden state of a NAND latch oscillates and is detected, not hung', () => {
    const nl = new Netlist();
    const sn = nl.input(), rn = nl.input();
    C.SRLATCH(nl, sn, rn);
    const sim = new Sim(compile(nl));
    sim.set(sn, 0); sim.set(rn, 0); sim.settle();
    sim.set(sn, 1); sim.set(rn, 1);
    const r = sim.settle(500);
    expect(r.stable).toBe(false);
    expect(sim.relax()).toBe(true); // a deterministic tie-break recovers it
  });

  it('ring oscillator (enabled ring of three inverting stages) is detected, not hung', () => {
    const nl = new Netlist();
    const en = nl.input();
    const a = nl.net(), b = nl.net(), c = nl.net();
    nl.nand(en, c, a); nl.nand(a, a, b); nl.nand(b, b, c);
    const sim = new Sim(compile(nl));
    expect(sim.settle().stable).toBe(true); // disabled: stable
    sim.set(en, 1);
    const r = sim.settle(300);
    expect(r.stable).toBe(false);
    expect(r.steps).toBe(300);
    sim.set(en, 0);
    expect(sim.settle().stable).toBe(true); // disabling stops it
  });

  it('power-on state of registers is zero', () => {
    const nl = new Netlist();
    const out = C.REGISTER(nl, nl.inputs(8), nl.input(), nl.input());
    const sim = new Sim(compile(nl));
    expect(sim.getBus(out)).toBe(0);
  });

  it('D flip-flop captures D only on the rising clock edge', () => {
    const nl = new Netlist();
    const d = nl.input(), clk = nl.input();
    const ff = C.DFF(nl, d, clk);
    const sim = new Sim(compile(nl));
    const set = (n: Net, v: number) => { sim.set(n, v); expect(sim.settle().stable).toBe(true); };
    set(clk, 0); set(d, 1);
    const before = sim.get(ff.q);
    expect(before).toBe(0);
    set(clk, 1); expect(sim.get(ff.q)).toBe(1);
    set(d, 0); expect(sim.get(ff.q)).toBe(1); // D changes while clock high: ignored
    set(clk, 0); expect(sim.get(ff.q)).toBe(1);
    set(clk, 1); expect(sim.get(ff.q)).toBe(0);
    expect(sim.get(ff.qn)).toBe(1);
  });

  it('16-bit register equals the RTL register model over random clocked sequences', () => {
    const nl = new Netlist();
    const inp = nl.inputs(16), load = nl.input(), clk = nl.input();
    const out = C.REGISTER(nl, inp, load, clk);
    const sim = new Sim(compile(nl));
    let model = 0;
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 8);
    for (let k = 0; k < 400; k++) {
      const v = rnd() & 0xffff, ld = rnd() & 1;
      sim.setBus(inp, v); sim.set(load, ld); sim.settle();
      sim.set(clk, 1); sim.settle();
      if (ld) model = v;
      expect(sim.getBus(out)).toBe(model);
      sim.set(clk, 0); sim.settle();
      expect(sim.getBus(out)).toBe(model);
    }
  });

  it('program counter (reset / load / inc / hold) equals the RTL model', () => {
    const nl = new Netlist();
    const inp = nl.inputs(16), load = nl.input(), inc = nl.input(), reset = nl.input(), clk = nl.input();
    const out = C.COUNTER(nl, inp, load, inc, reset, clk);
    const sim = new Sim(compile(nl));
    let model = sim.getBus(out);
    let seed = 99;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 8);
    for (let k = 0; k < 300; k++) {
      const v = rnd() & 0xffff, r = +(rnd() % 13 === 0), l = +(rnd() % 5 === 0), i = rnd() & 1;
      sim.setBus(inp, v); sim.set(load, l); sim.set(inc, i); sim.set(reset, r); sim.settle();
      sim.set(clk, 1); expect(sim.settle().stable).toBe(true);
      model = r ? 0 : l ? v : i ? (model + 1) & 0xffff : model;
      expect(sim.getBus(out)).toBe(model);
      sim.set(clk, 0); sim.settle();
    }
  });

  it('RAM8 × 4 bits: addressed writes and reads equal an array model', () => {
    const nl = new Netlist();
    const inp = nl.inputs(4), addr = nl.inputs(3), load = nl.input(), clk = nl.input();
    const ram = C.RAM(nl, inp, addr, load, clk);
    const sim = new Sim(compile(nl));
    const model = new Array(8).fill(0);
    let seed = 3;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 8);
    for (let k = 0; k < 300; k++) {
      const v = rnd() & 15, a = rnd() & 7, ld = rnd() & 1;
      sim.setBus(inp, v); sim.setBus(addr, a); sim.set(load, ld); sim.settle();
      sim.set(clk, 1); sim.settle();
      if (ld) model[a] = v;
      expect(sim.getBus(ram.out)).toBe(model[a]);
      sim.set(clk, 0); sim.settle();
    }
  });
});
