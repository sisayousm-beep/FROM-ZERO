/**
 * 4장 데모: "여러분의 덧셈기가 든 CPU". 2장에서 만든 전가산기 회로를 16개
 * 이어 ALU의 덧셈기를 다시 만들고(나머지 ALU는 칩 라이브러리 그대로), 그 ALU를
 * 쓰는 정밀 CPU(마이크로코드 CPU)로 작은 프로그램을 한 클록씩 실행합니다. 전가산기를 아직 통과하지
 * 않았다면 기준 칩으로 만들고 그렇게 표시합니다.
 */
import { useMemo, useState } from 'react';
import { assemble } from '../../core/asm/assembler';
import { MicroCPU, type CycleRecord } from '../../core/cpu/micro';
import { GateALU } from '../../core/logic/alu';
import { ALUOP, type FullAdderFn } from '../../core/logic/chips';
import { Machine } from '../../core/machine/machine';
import { instantiate, LabSim, type Overrides } from '../lib/lab';
import { hex4, s16 } from '../lib/format';
import { buildOverrides, EXERCISE_BY_ID, type CircuitEx } from './exercises';
import { passedCircuits, useJourney } from './progress';

const REF_ALU_NAND = new GateALU(16).gateCount;

function learnerAdder(ov: Overrides): FullAdderFn | undefined {
  const fa = ov.fa;
  if (!fa) return undefined;
  const rest: Overrides = { ...ov };
  delete rest.fa;
  return (nl, a, b, c, name) => {
    nl.begin('FullAdder', { a, b, cin: c }, name);
    const [sum, carry] = instantiate(nl, fa, [a, b, c], rest);
    nl.end({ sum, carry });
    return { sum, carry };
  };
}

interface RunResult {
  recs: CycleRecord[];
  r0: number;
  r2: number;
  aluNand: number;
  faNand: number;
  /** 덧셈 한 번이 안정되기까지 걸린 게이트 지연 (여러분 / 기준). */
  addDelay: [number, number];
  ms: number;
}

function run(a: number, b: number, ov: Overrides): RunResult {
  const t0 = performance.now();
  const alu = new GateALU(16, learnerAdder(ov));
  const prog = assemble(`MOV R0, ${a}\nMOV R1, ${b}\nMOV R2, R0\nADD R0, R1\nSUB R2, R1\nHALT\n`, { origin: 0x40 });
  const m = new Machine(16);
  m.reset();
  for (const [ad, w] of prog.memory) m.mem[ad] = w;
  m.pc = 0x40;
  m.r[7] = 0x3000;
  const cpu = new MicroCPU(m, alu);
  cpu.aluTracing = true;
  const recs: CycleRecord[] = [];
  while (m.state === 'running' && recs.length < 200) {
    const r = cpu.step();
    if (!r) break;
    recs.push(r);
  }
  // 같은 덧셈을 기준 ALU와 여러분의 ALU에 한 번씩 더 시켜, 안정되기까지의 게이트 지연을 잰다
  const ref = new GateALU(16);
  ref.compute(ALUOP.ADD, a & 0xffff, b & 0xffff, 0, true);
  alu.compute(ALUOP.ADD, a & 0xffff, b & 0xffff, 0, true);
  const faCircuit = ov.fa?.circuit;
  const faNand = faCircuit ? new LabSim(structuredClone(faCircuit), ov).gateCount : 15;
  return { recs, r0: m.r[0], r2: m.r[2], aluNand: alu.gateCount, faNand, addDelay: [alu.lastTrace!.steps, ref.lastTrace!.steps], ms: performance.now() - t0 };
}

export function MineInCpu() {
  const j = useJourney();
  const passed = passedCircuits(j);
  const key = JSON.stringify(passed['ch2.fa'] ?? null) + JSON.stringify(Object.keys(passed));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ov = useMemo(() => buildOverrides(passed), [key]);
  const mine = !!ov.fa;
  const [a, setA] = useState(13);
  const [b, setB] = useState(7);
  const [res, setRes] = useState<RunResult | null>(null);
  const fa = EXERCISE_BY_ID.get('ch2.fa') as CircuitEx;
  const chain = ['xor', 'and', 'or', 'ha'] as const;

  return (
    <div className="jr-mine">
      <p className="kr">
        {mine ? (
          <>
            <b>여러분이 만든 전가산기</b>로 ALU의 덧셈기를 다시 만듭니다. 그 안의 반가산기, XOR, AND, OR도{' '}
            {chain.filter((k) => ov[k]).length ? '여러분이 통과시킨 것은 여러분의 회로로' : '기준 칩으로'} 만들어집니다.
          </>
        ) : (
          <>
            아직 <a href={'#/journey/2#ex-' + fa.id}>2장의 전가산기 실습</a>을 통과하지 않아 <b>기준 칩</b>의 전가산기를 씁니다. 그 실습을 통과하면 여기서 여러분의 회로가 쓰입니다.
          </>
        )}
      </p>
      <div className="toolbar">
        <label className="kr small">
          R0 ={' '}
          <input className="field num" style={{ width: 80 }} type="number" min={-32768} max={65535} value={a} onChange={(e) => setA(Math.max(-32768, Math.min(65535, +e.target.value || 0)))} />
        </label>
        <label className="kr small">
          R1 ={' '}
          <input className="field num" style={{ width: 80 }} type="number" min={-32768} max={65535} value={b} onChange={(e) => setB(Math.max(-32768, Math.min(65535, +e.target.value || 0)))} />
        </label>
        <button className="btn primary" onClick={() => setRes(run(a, b, ov))}>
          CPU 켜고 실행
        </button>
        <span className="small muted kr">프로그램: MOV R0,{a} · MOV R1,{b} · MOV R2,R0 · ADD R0,R1 · SUB R2,R1 · HALT</span>
      </div>
      {res && (
        <div className="jr-mine-out">
          <div className="jr-readout">
            <span className="kr">R0 = R0 + R1</span>
            <b className="num">
              {s16(res.r0)} ({hex4(res.r0)})
            </b>
            <span className="kr">R2 = R0 − R1</span>
            <b className="num">
              {s16(res.r2)} ({hex4(res.r2)})
            </b>
            <span className="kr">이 ALU의 NAND</span>
            <b className="num">
              {res.aluNand.toLocaleString()}개 (기준 ALU {REF_ALU_NAND.toLocaleString()}개)
            </b>
            <span className="kr">전가산기 하나의 NAND</span>
            <b className="num">
              {res.faNand}개 {mine ? '(여러분의 회로)' : '(기준 칩)'}
            </b>
            <span className="kr">덧셈이 안정되기까지</span>
            <b className="num">
              게이트 지연 {res.addDelay[0]}번 (기준 ALU {res.addDelay[1]}번)
            </b>
          </div>
          <table className="grid jr-mine-cycles">
            <thead>
              <tr>
                <th className="r">클록</th>
                <th>단계</th>
                <th className="kr">마이크로 연산</th>
                <th className="kr">바뀐 값</th>
              </tr>
            </thead>
            <tbody>
              {res.recs.map((r) => (
                <tr key={r.cycle} className={r.aluName === 'ADD' && r.flagsWritten ? 'hl' : r.aluName === 'SUB' && r.flagsWritten ? 'hl' : ''}>
                  <td className="r num">{r.cycle + 1}</td>
                  <td>{r.stage}</td>
                  <td className="num">{r.rtl}</td>
                  <td className="num">{r.writes.map((w) => `${w.dst}=${hex4(w.val)}`).join(' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted kr">
            표시한 두 줄이 명령의 덧셈과 뺄셈입니다 (뺄셈은 R1을 뒤집고 올림 1을 넣어 같은 덧셈기로 합니다). 인출 때 PC를 1 늘리는 일도 이 덧셈기가 합니다. 모두 이 페이지에서 게이트 단위로 시뮬레이션했고, {Math.round(res.ms)} ms 걸렸습니다.
          </p>
        </div>
      )}
    </div>
  );
}
