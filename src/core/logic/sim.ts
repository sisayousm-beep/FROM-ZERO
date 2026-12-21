/**
 * Event-driven, unit-delay gate simulator.
 *
 * Every NAND gate takes exactly one time unit to react. When a net changes,
 * only the gates reading that net are re-evaluated in the next time step
 * ("only changed signals are recomputed"). All gates evaluated in one step
 * see the same old values and update simultaneously, which models real
 * propagation delay: a ripple-carry adder really needs several steps per bit.
 *
 * Feedback loops (latches) are allowed. A loop that never settles (for
 * example an odd ring of inverters, or a NAND latch released from the
 * forbidden state) is detected by a step limit instead of hanging the program.
 *
 * Fault hooks (stuck-at nets, inverted NAND outputs) exist for the
 * fault-injection test-suite; they are off by default.
 */
import type { Compiled, Net } from './netlist';

export interface SettleResult {
  stable: boolean;
  steps: number;
}

/**
 * Fault-injection defaults applied to every Sim created while they are set
 * (the mutation tests switch them on for a whole test run). Off by default.
 */
export const SIMFAULT = { invertAll: false, invertGate: -1 };

export class Sim {
  readonly c: Compiled;
  /** Current value of every net (0/1). */
  readonly v: Uint8Array;
  /** Time step at which each net last changed (−1 = never since reset). */
  readonly t: Int32Array;
  time = 0;
  /** Total number of gate evaluations performed (activity counter). */
  evaluations = 0;
  /** Fault model: −1 = healthy, 0/1 = net stuck at that value. */
  readonly stuck: Int8Array;
  /** Fault model: invert the output of every NAND (catastrophic) … */
  invertAll = false;
  /** … or of a single gate index. */
  invertGate = -1;

  private pend: Int32Array;
  private pendLen = 0;
  private mark: Uint8Array;
  private cur: Int32Array;
  private chgNet: Int32Array;
  private chgVal: Uint8Array;

  constructor(c: Compiled) {
    this.c = c;
    this.v = new Uint8Array(c.netCount);
    this.t = new Int32Array(c.netCount).fill(-1);
    this.stuck = new Int8Array(c.netCount).fill(-1);
    this.pend = new Int32Array(Math.max(1, c.gateCount));
    this.cur = new Int32Array(Math.max(1, c.gateCount));
    this.mark = new Uint8Array(Math.max(1, c.gateCount));
    this.chgNet = new Int32Array(Math.max(1, c.gateCount));
    this.chgVal = new Uint8Array(Math.max(1, c.gateCount));
    this.invertAll = SIMFAULT.invertAll;
    this.invertGate = SIMFAULT.invertGate;
    this.reset();
  }

  /** Power-on: all nets 0, then a deterministic relaxation pass. */
  reset(): boolean {
    this.v.fill(0);
    this.v[1] = 1;
    this.t.fill(-1);
    this.time = 0;
    this.pendLen = 0;
    this.mark.fill(0);
    return this.relax();
  }

  /**
   * Gauss–Seidel relaxation: evaluate gates one after another, updating each
   * output immediately. This breaks the perfect symmetry of a freshly powered
   * latch (which a simultaneous-update simulation would oscillate on forever)
   * and gives every circuit a deterministic power-on state.
   */
  relax(maxIter = 200): boolean {
    const { ga, gb, go, gateCount } = this.c;
    const v = this.v;
    for (let iter = 0; iter < maxIter; iter++) {
      let changed = false;
      for (let g = 0; g < gateCount; g++) {
        const o = go[g];
        let nv = this.evalGate(g, v[ga[g]], v[gb[g]]);
        const s = this.stuck[o];
        if (s >= 0) nv = s;
        if (nv !== v[o]) {
          v[o] = nv;
          changed = true;
        }
      }
      this.applyStuckInputs();
      if (!changed) {
        this.pendLen = 0;
        this.mark.fill(0);
        return true;
      }
    }
    // Did not converge (e.g. a ring oscillator): keep every gate pending so
    // the oscillation stays visible to settle() instead of being hidden.
    this.pendLen = 0;
    for (let g = 0; g < gateCount; g++) {
      this.mark[g] = 1;
      this.pend[this.pendLen++] = g;
    }
    return false;
  }

  private applyStuckInputs(): void {
    const s = this.stuck;
    for (let n = 2; n < s.length; n++) if (s[n] >= 0) this.v[n] = s[n];
  }

  private evalGate(g: number, a: number, b: number): number {
    let out = (a & b) ^ 1;
    if (this.invertAll || g === this.invertGate) out ^= 1;
    return out;
  }

  /** Drive an external net (input pin) to a value. */
  set(net: Net, value: number): void {
    const r = this.c.rep[net];
    let val = value ? 1 : 0;
    if (this.stuck[r] >= 0) val = this.stuck[r];
    if (this.v[r] === val) return;
    this.v[r] = val;
    this.t[r] = this.time;
    this.schedule(r);
  }

  get(net: Net): number {
    return this.v[this.c.rep[net]];
  }

  getBus(nets: Net[]): number {
    let x = 0;
    for (let i = 0; i < nets.length; i++) if (this.v[this.c.rep[nets[i]]]) x |= 1 << i;
    return x >>> 0;
  }

  setBus(nets: Net[], value: number): void {
    for (let i = 0; i < nets.length; i++) this.set(nets[i], (value >>> i) & 1);
  }

  /** Force a net to a fixed value (stuck-at fault). Pass −1 to heal. */
  setStuck(net: Net, value: -1 | 0 | 1): void {
    const r = this.c.rep[net];
    this.stuck[r] = value;
    if (value >= 0 && this.v[r] !== value) {
      this.v[r] = value;
      this.t[r] = this.time;
      this.schedule(r);
    } else if (value < 0) {
      const g = this.c.driver[r];
      if (g >= 0 && !this.mark[g]) {
        this.mark[g] = 1;
        this.pend[this.pendLen++] = g;
      }
    }
  }

  private schedule(net: number): void {
    const { fanStart, fanList } = this.c;
    for (let i = fanStart[net], e = fanStart[net + 1]; i < e; i++) {
      const g = fanList[i];
      if (!this.mark[g]) {
        this.mark[g] = 1;
        this.pend[this.pendLen++] = g;
      }
    }
  }

  get pending(): number {
    return this.pendLen;
  }

  /** Advance one unit of gate delay. Returns the number of nets that changed. */
  step(): number {
    const { ga, gb, go } = this.c;
    const v = this.v;
    const n = this.pendLen;
    if (n === 0) return 0;
    const cur = this.cur;
    cur.set(this.pend.subarray(0, n));
    for (let i = 0; i < n; i++) this.mark[cur[i]] = 0;
    this.pendLen = 0;
    let changes = 0;
    for (let i = 0; i < n; i++) {
      const g = cur[i];
      const o = go[g];
      let nv = this.evalGate(g, v[ga[g]], v[gb[g]]);
      const s = this.stuck[o];
      if (s >= 0) nv = s;
      if (nv !== v[o]) {
        this.chgNet[changes] = o;
        this.chgVal[changes] = nv;
        changes++;
      }
    }
    this.evaluations += n;
    this.time++;
    for (let i = 0; i < changes; i++) {
      const o = this.chgNet[i];
      v[o] = this.chgVal[i];
      this.t[o] = this.time;
      this.schedule(o);
    }
    return changes;
  }

  /** Run until no events remain or the step budget is exhausted. */
  settle(maxSteps = 4096): SettleResult {
    let steps = 0;
    while (this.pendLen > 0 && steps < maxSteps) {
      this.step();
      steps++;
    }
    return { stable: this.pendLen === 0, steps };
  }

  /** Nets that changed at or after a given time (activity since then). */
  changedSince(time: number): Net[] {
    const out: Net[] = [];
    for (let i = 2; i < this.t.length; i++) if (this.t[i] >= time) out.push(i);
    return out;
  }
}
