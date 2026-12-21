/**
 * 자가 점검: 이 브라우저에서 엔진들을 실제로 돌려 서로 같은 답을 내는지 확인한다.
 * 미리 정해 둔 결과를 보여 주지 않는다. 누를 때마다 새로 계산하고(ALU 비교는 매번 다른 난수 씨앗),
 * 걸린 시간도 이 브라우저에서 잰 값이다. 결과는 어디에도 보내거나 저장하지 않는다.
 */
import { useState } from 'react';
import { aluPacked, FastCPU } from '../../../core/cpu/fast';
import { MEM } from '../../../core/isa/isa';
import { compile as compileNet, Netlist } from '../../../core/logic/netlist';
import { Sim } from '../../../core/logic/sim';
import { Machine } from '../../../core/machine/machine';
import { build as buildSeed } from '../../../core/seed/compiler';
import { buildSystem, type SystemImage } from '../../../sys/build';
import { AluBench, seeded } from '../../lib/aluBench';
import { buildProgram, compareModes, CPU_PROGRAMS } from '../../lib/cpuPrograms';

interface Outcome {
  ok: boolean;
  detail: string;
}
interface Row extends Outcome {
  name: string;
  ms: number;
}

const fmt = (n: number) => Math.round(n).toLocaleString();

function checkNand(): Outcome {
  const nl = new Netlist();
  const a = nl.input();
  const b = nl.input();
  const o = nl.nand(a, b);
  const sim = new Sim(compileNet(nl));
  const rows: string[] = [];
  let ok = true;
  for (let k = 0; k < 4; k++) {
    sim.set(a, k >> 1);
    sim.set(b, k & 1);
    sim.settle();
    const v = sim.get(o);
    if (v !== (k === 3 ? 0 : 1)) ok = false;
    rows.push(`${k >> 1}${k & 1}→${v}`);
  }
  return { ok, detail: rows.join(' · ') };
}

function checkAlu(): Outcome {
  const seed = (Date.now() & 0x7fffffff) >>> 0;
  const bench = new AluBench();
  const r = bench.compare(2000, seeded(seed));
  // 빠른 ALU는 2,000번이 타이머 해상도보다 짧게 끝나므로 따로 20만 번을 재어 속도를 낸다
  const N = 200_000;
  let acc = 0;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) acc ^= aluPacked(i % 13, i & 0xffff, (i * 7919) & 0xffff, i & 1);
  const fastMs = Math.max(performance.now() - t0, 0.1);
  return {
    ok: r.bad.length === 0 && acc >= 0,
    detail:
      (r.bad.length ? `${r.bad.length}개 다름` : `2,000개 모두 같음`) +
      ` · 게이트 ALU ${fmt((r.n / r.gateMs) * 1000)}회/초, 빠른 ALU ${fmt((N / fastMs) * 1000)}회/초 · 난수 씨앗 ${seed}`,
  };
}

function checkCpu(): Outcome {
  let ok = true;
  let cycles = 0;
  const bad: string[] = [];
  for (const p of CPU_PROGRAMS) {
    const c = compareModes(buildProgram(p));
    cycles += c.precise.cycles;
    if (!c.all) {
      ok = false;
      bad.push(p.id);
    }
  }
  return {
    ok,
    detail: ok
      ? `프로그램 ${CPU_PROGRAMS.length}개: 레지스터, 플래그, PC, 메모리 64K 전체, 출력, 클록 수가 모두 같음 (정밀 ${fmt(cycles)} 클록)`
      : `다른 프로그램: ${bad.join(', ')}`,
  };
}

function checkSeed(): Outcome {
  const b = buildSeed('fn main() -> int {\n    let result = 13 + 7;\n    return result;\n}\n', { target: 'bare', fold: false, optimize: false });
  if (!b.ok || !b.asmResult) return { ok: false, detail: b.errors[0]?.message ?? '컴파일 실패' };
  const m = new Machine(16);
  m.reset();
  for (const [addr, w] of b.asmResult.memory) m.mem[addr] = w;
  m.pc = b.asmResult.entry ?? b.asmResult.origin;
  m.r[7] = MEM.USER_STACK_TOP;
  const r = new FastCPU(m).run(1_000_000, 100_000);
  return { ok: m.state === 'halted' && m.r[0] === 20, detail: `토큰 ${b.tokens.length}개 → 기계어 ${b.asmResult.size}낱말 → 명령 ${r.instructions}개 실행 → R0 = ${m.r[0]}` };
}

let sys: SystemImage | null = null;
function checkBuild(): Outcome {
  sys = buildSystem();
  return {
    ok: true,
    detail: `부트 ROM ${fmt(sys.romAsm.size)}낱말, 커널 ${fmt(sys.kernelImage.length)}낱말, 프로그램 ${sys.programs.size}개를 디스크 이미지에 기록`,
  };
}

function checkBoot(): Outcome {
  if (!sys) return { ok: false, detail: '빌드가 먼저 필요합니다' };
  const m = new Machine(2048, sys.disk.slice());
  m.loadROM(sys.rom);
  m.reset();
  const cpu = new FastCPU(m);
  const serial = () => String.fromCharCode(...m.dev.serialOut);
  while (m.cycles < 80_000_000) {
    cpu.run(200_000);
    if (m.state !== 'running' && m.state !== 'waiting') break;
    if (m.state === 'waiting' && /> $/.test(serial())) break;
  }
  const out = serial();
  const ok = /> $/.test(out);
  const first = out.split('\n').find((l) => l.includes('DAWN')) ?? '';
  return { ok, detail: ok ? `"${first.trim()}" … 셸 프롬프트까지 명령 ${fmt(m.instret)}개, 클록 ${fmt(m.cycles)}` : `프롬프트가 나오지 않음 (상태 ${m.state})` };
}

const CHECKS: { name: string; run: () => Outcome }[] = [
  { name: 'L1 NAND 게이트의 진리표', run: checkNand },
  { name: 'L2 게이트 ALU와 빠른 ALU의 답 비교 (임의 연산 2,000개)', run: checkAlu },
  { name: 'L4 정밀 CPU와 빠른 CPU의 실행 결과 비교', run: checkCpu },
  { name: 'L6 SEED 컴파일 후 실행: 13 + 7', run: checkSeed },
  { name: 'L7 운영체제 전체를 소스에서 빌드', run: checkBuild },
  { name: 'L7 부팅: 부트 ROM → 커널 → 셸', run: checkBoot },
];

export default function SelfCheck() {
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const start = async () => {
    setRunning(true);
    setRows([]);
    const out: Row[] = [];
    for (const c of CHECKS) {
      // 점검 사이에 화면을 한 번 그리게 한다
      await new Promise((r) => setTimeout(r, 30));
      const t0 = performance.now();
      let o: Outcome;
      try {
        o = c.run();
      } catch (e) {
        o = { ok: false, detail: String((e as Error).message ?? e) };
      }
      out.push({ name: c.name, ms: performance.now() - t0, ...o });
      setRows([...out]);
    }
    setRunning(false);
  };
  const done = rows.length === CHECKS.length;
  return (
    <div className="selfcheck">
      <div className="selfcheck-head">
        <div>
          <div className="label">직접 확인하기</div>
          <h2 className="kr">이 컴퓨터가 흉내가 아니라는 증거를 이 브라우저에서</h2>
        </div>
        <button className="btn primary" onClick={() => void start()} disabled={running}>
          {running ? '점검하는 중…' : rows.length ? '다시 점검' : '자가 점검 실행'}
        </button>
      </div>
      <p className="small kr muted selfcheck-note">
        누를 때마다 엔진들을 새로 돌려 서로 같은 답을 내는지 봅니다. 미리 저장한 결과가 아닙니다. 걸린 시간은 이 기기에서 잰 값이고(빌드와 부팅은 1–2초 걸릴 수
        있습니다), 결과는 어디에도 보내지 않습니다.
      </p>
      {rows.length > 0 && (
        <table className="hd-table selfcheck-table">
          <tbody>
            {CHECKS.map((c, i) => {
              const r = rows[i];
              return (
                <tr key={c.name}>
                  <td className="kr">{c.name}</td>
                  <td>{r ? r.ok ? <span className="ok">통과</span> : <span className="err">실패</span> : <span className="muted">…</span>}</td>
                  <td className="small kr">{r?.detail}</td>
                  <td className="num small">{r ? `${r.ms.toFixed(r.ms < 10 ? 1 : 0)} ms` : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {done && (
        <p className="small muted">
          {rows.every((r) => r.ok) ? '6개 모두 통과.' : '실패한 점검이 있습니다.'} 측정 환경: {navigator.hardwareConcurrency ?? '?'}코어 · {navigator.userAgent}
        </p>
      )}
    </div>
  );
}
