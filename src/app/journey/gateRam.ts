/**
 * 3장 실습의 메모리: 8칸 × 4비트 RAM을 NAND 게이트로 시뮬레이션합니다
 * (칩 라이브러리의 RAM 그대로). 주소, 데이터, WE(쓰기)를 정하고 클록을 한 번
 * 올렸다 내리면 그 칸에 값이 들어갑니다. 저장된 값도 배열이 아니라 회로 안
 * 플립플롭의 출력에서 읽습니다.
 */
import { RAM } from '../../core/logic/chips';
import { compile, Netlist } from '../../core/logic/netlist';
import { Sim } from '../../core/logic/sim';

export class GateRam {
  private readonly nl = new Netlist();
  private readonly inp = this.nl.inputs(4);
  private readonly adr = this.nl.inputs(3);
  private readonly load = this.nl.input();
  private readonly clk = this.nl.input();
  private readonly pins = RAM(this.nl, this.inp, this.adr, this.load, this.clk);
  private readonly sim = new Sim(compile(this.nl));

  constructor(cells: number[] = []) {
    for (let a = 0; a < 8; a++) {
      this.set(a, (cells[a] ?? 0) & 15, 1);
      this.pulse();
    }
    this.set(0, 0, 0);
  }

  get gates(): number {
    return this.nl.gateCount;
  }

  /** 스위치를 놓는다: 주소(0–7), 데이터(0–15), WE. */
  set(addr: number, data: number, we: number): void {
    this.sim.setBus(this.adr, addr & 7);
    this.sim.setBus(this.inp, data & 15);
    this.sim.set(this.load, we & 1);
    this.sim.settle();
  }

  /** 클록을 한 번 올렸다 내린다. */
  pulse(): void {
    this.sim.set(this.clk, 1);
    this.sim.settle();
    this.sim.set(this.clk, 0);
    this.sim.settle();
  }

  /** 지금 주소에서 읽힌 값 (출력 핀). */
  get out(): number {
    return this.sim.getBus(this.pins.out);
  }

  /** 여덟 칸에 저장된 값. */
  cells(): number[] {
    return this.pins.words.map((w) => this.sim.getBus(w));
  }
}
