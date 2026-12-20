/**
 * Layer 0–1 — Nets and the NAND primitive.
 *
 * A net carries exactly one bit. The only active element in the whole
 * hardware model is the 2-input NAND gate. Every other gate (NOT, AND, OR,
 * XOR, …) and every larger chip (adders, ALU, flip-flops, registers, RAM) is
 * built by wiring NAND gates together through this builder.
 *
 * Net 0 is a constant LOW (0) and net 1 is a constant HIGH (1).
 */
export type Net = number;
export const LOW: Net = 0;
export const HIGH: Net = 1;

export interface ChipInstance {
  id: number;
  type: string;
  name: string;
  parent: number;
  inputs: Record<string, Net[]>;
  outputs: Record<string, Net[]>;
  /** First gate (inclusive) created inside this instance. */
  gateStart: number;
  /** Last gate (exclusive) created inside this instance. */
  gateEnd: number;
  children: number[];
}

export class Netlist {
  netCount = 2;
  ga: number[] = [];
  gb: number[] = [];
  go: number[] = [];
  gateInst: number[] = [];
  insts: ChipInstance[] = [];
  netNames = new Map<Net, string>();
  /** Pairs of nets that a wire joins into a single electrical node. */
  aliases: [Net, Net][] = [];
  /** Nets driven from outside the netlist (input pins, switches, clock). */
  externals = new Set<Net>();
  private stack: number[] = [];
  private counters = new Map<string, number>();

  net(name?: string): Net {
    const n = this.netCount++;
    if (name) this.netNames.set(n, name);
    return n;
  }

  nets(count: number, name?: string): Net[] {
    const out: Net[] = [];
    for (let i = 0; i < count; i++) out.push(this.net(name ? `${name}[${i}]` : undefined));
    return out;
  }

  /** Declare a net as externally driven (an input pin). */
  input(name?: string): Net {
    const n = this.net(name);
    this.externals.add(n);
    return n;
  }

  inputs(count: number, name?: string): Net[] {
    const out: Net[] = [];
    for (let i = 0; i < count; i++) out.push(this.input(name ? `${name}[${i}]` : undefined));
    return out;
  }

  /** The primitive: out = NOT(a AND b). */
  nand(a: Net, b: Net, out?: Net): Net {
    const o = out ?? this.net();
    this.ga.push(a);
    this.gb.push(b);
    this.go.push(o);
    this.gateInst.push(this.stack.length ? this.stack[this.stack.length - 1] : -1);
    return o;
  }

  alias(a: Net, b: Net): void {
    this.aliases.push([a, b]);
  }

  get gateCount(): number {
    return this.ga.length;
  }

  begin(type: string, inputs: Record<string, Net | Net[]>, name?: string): number {
    const id = this.insts.length;
    const count = (this.counters.get(type) ?? 0) + 1;
    this.counters.set(type, count);
    const parent = this.stack.length ? this.stack[this.stack.length - 1] : -1;
    const inst: ChipInstance = {
      id,
      type,
      name: name ?? `${type.toLowerCase()}${count}`,
      parent,
      inputs: normalize(inputs),
      outputs: {},
      gateStart: this.ga.length,
      gateEnd: this.ga.length,
      children: [],
    };
    this.insts.push(inst);
    if (parent >= 0) this.insts[parent].children.push(id);
    this.stack.push(id);
    return id;
  }

  end(outputs: Record<string, Net | Net[]>): void {
    const id = this.stack.pop();
    if (id === undefined) throw new Error('Netlist.end() without begin()');
    const inst = this.insts[id];
    inst.outputs = normalize(outputs);
    inst.gateEnd = this.ga.length;
  }

  /** Find instances of a given type below (and including) an instance. */
  find(type: string, under = -1): ChipInstance[] {
    const out: ChipInstance[] = [];
    const visit = (id: number) => {
      const inst = this.insts[id];
      if (inst.type === type) out.push(inst);
      for (const c of inst.children) visit(c);
    };
    if (under >= 0) visit(under);
    else for (const inst of this.insts) if (inst.parent === -1) visit(inst.id);
    return out;
  }
}

function normalize(rec: Record<string, Net | Net[]>): Record<string, Net[]> {
  const out: Record<string, Net[]> = {};
  for (const k of Object.keys(rec)) {
    const v = rec[k];
    out[k] = Array.isArray(v) ? v.slice() : [v];
  }
  return out;
}

/** A netlist flattened into typed arrays, ready for simulation. */
export interface Compiled {
  netCount: number;
  gateCount: number;
  ga: Int32Array;
  gb: Int32Array;
  go: Int32Array;
  /** CSR adjacency: gates that read each net. */
  fanStart: Int32Array;
  fanList: Int32Array;
  /** Gate index driving each net, or -1. */
  driver: Int32Array;
  /** Representative net for every original net (after wire aliasing). */
  rep: Int32Array;
  /** Nets driven by more than one gate output (short circuits). */
  conflicts: Net[];
  /** Nets read by gates but driven by nothing (floating inputs → read as 0). */
  floating: Net[];
}

export function compile(nl: Netlist): Compiled {
  const n = nl.netCount;
  // Union–find over wire aliases.
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (const [a, b] of nl.aliases) {
    let ra = find(a);
    let rb = find(b);
    if (ra === rb) continue;
    // Constants always stay the representative.
    if (rb < 2) [ra, rb] = [rb, ra];
    parent[rb] = ra;
  }
  const rep = new Int32Array(n);
  for (let i = 0; i < n; i++) rep[i] = find(i);

  const G = nl.ga.length;
  const ga = new Int32Array(G);
  const gb = new Int32Array(G);
  const go = new Int32Array(G);
  const driver = new Int32Array(n).fill(-1);
  const conflicts: Net[] = [];
  for (let g = 0; g < G; g++) {
    ga[g] = rep[nl.ga[g]];
    gb[g] = rep[nl.gb[g]];
    const o = rep[nl.go[g]];
    go[g] = o;
    if (o < 2 || driver[o] !== -1) conflicts.push(o);
    else driver[o] = g;
  }
  const externalReps = new Set<number>();
  for (const e of nl.externals) {
    const r = rep[e];
    externalReps.add(r);
    if (driver[r] !== -1) conflicts.push(r);
  }
  // Fan-out lists.
  const count = new Int32Array(n + 1);
  for (let g = 0; g < G; g++) {
    count[ga[g] + 1]++;
    if (gb[g] !== ga[g]) count[gb[g] + 1]++;
  }
  for (let i = 0; i < n; i++) count[i + 1] += count[i];
  const fanStart = count.slice();
  const fill = count.slice(0, n);
  const fanList = new Int32Array(fanStart[n]);
  for (let g = 0; g < G; g++) {
    fanList[fill[ga[g]]++] = g;
    if (gb[g] !== ga[g]) fanList[fill[gb[g]]++] = g;
  }
  const floating: Net[] = [];
  const seen = new Uint8Array(n);
  for (let g = 0; g < G; g++) {
    for (const x of [ga[g], gb[g]]) {
      if (x >= 2 && driver[x] === -1 && !externalReps.has(x) && !seen[x]) {
        seen[x] = 1;
        floating.push(x);
      }
    }
  }
  return {
    netCount: n,
    gateCount: G,
    ga,
    gb,
    go,
    fanStart,
    fanList,
    driver,
    rep,
    conflicts: [...new Set(conflicts)],
    floating,
  };
}
