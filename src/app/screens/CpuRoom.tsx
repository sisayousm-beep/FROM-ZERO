/**
 * L4 · CPU 관측실 (CPU observatory).
 *
 * 정밀 CPU(MicroCPU)를 한 클록씩 실행하고, 그 클록의 기록(CycleRecord)에 적힌 그대로
 * 데이터 경로를 그린다: X·Y 버스에 값을 낸 레지스터, ALU 연산과 결과, Z 버스로 결과를 받은
 * 레지스터, MAR/MDR을 거친 메모리 접근, IR 적재. 그림이 스스로 정하는 값은 없다.
 * 같은 프로그램을 고속 CPU로도 끝까지 돌려 최종 상태를 맞춰 볼 수 있다.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Bench } from '../lib/bench';
import { CPU_PROGRAMS, buildProgram, compareModes, type CpuProgram, type ModeCompare } from '../lib/cpuPrograms';
import type { CycleRecord } from '../../core/cpu/micro';
import { STAGE_NAMES, type MicroOp } from '../../core/cpu/microcode';
import { F, REG_NAMES, fieldRd, fieldRs, PORT_NAMES } from '../../core/isa/isa';
import { EncodedWord } from '../components/Encoding';
import { hex4 } from '../lib/format';

interface Snap {
  r: number[];
  pc: number;
  ipc: number;
  flags: number;
  ir: number;
  mar: number;
  mdr: number;
  tmp: number;
  t1: number;
  t2: number;
}

function snap(b: Bench): Snap {
  const m = b.m;
  const u = b.micro;
  return { r: Array.from(m.r.slice(0, 8)), pc: m.pc, ipc: m.ipc, flags: m.flags, ir: u.ir, mar: u.mar, mdr: u.mdr, tmp: u.tmp, t1: u.t1, t2: u.t2 };
}

const RATES: [number, string][] = [
  [2, '2 Hz'],
  [8, '8 Hz'],
  [30, '30 Hz'],
  [240, '240 Hz'],
  [2000, '2 kHz'],
];

export default function CpuRoom() {
  const [progId, setProgId] = useState(CPU_PROGRAMS[0].id);
  const prog = CPU_PROGRAMS.find((p) => p.id === progId)!;
  const build = useMemo(() => buildProgram(prog), [prog]);
  const bench = useMemo(() => {
    const b = new Bench();
    b.loadProgram(build);
    return b;
  }, [build]);
  const [, setVer] = useState(0);
  const rerender = () => setVer((v) => v + 1);
  const prev = useRef<Snap>(snap(bench));
  const [running, setRunning] = useState(false);
  const [rate, setRate] = useState(8);
  const [cmp, setCmp] = useState<ModeCompare | null>(null);

  useEffect(() => {
    prev.current = snap(bench);
    setRunning(false);
    setCmp(null);
    rerender();
  }, [bench]);

  const halted = bench.m.state !== 'running';

  const clock = () => {
    prev.current = snap(bench);
    bench.stepClock();
    rerender();
  };
  const instr = () => {
    prev.current = snap(bench);
    // 명령 중간이면 그 명령을 끝까지, 경계면 다음 명령 하나
    if (!bench.micro.atBoundary) {
      let guard = 0;
      while (!bench.micro.atBoundary && bench.m.state === 'running' && guard++ < 10000) bench.stepClock();
    } else bench.stepInstruction();
    rerender();
  };
  const restart = () => {
    bench.loadProgram(build);
    prev.current = snap(bench);
    setRunning(false);
    rerender();
  };

  // 연속 실행: 실제 시간에 맞춰 정한 클록 속도로 한 클록씩
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const loop = (now: number) => {
      acc += ((now - last) / 1000) * rate;
      last = now;
      let n = Math.min(4000, Math.floor(acc));
      acc -= n;
      if (n > 0) {
        prev.current = snap(bench);
        while (n-- > 0 && bench.m.state === 'running') bench.stepClock();
        rerender();
      }
      if (bench.m.state !== 'running') {
        setRunning(false);
        return;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [running, rate, bench]);

  const rec = bench.cycles.length ? bench.cycles[bench.cycles.length - 1] : null;
  const now = snap(bench);
  const m = bench.m;
  const cpi = m.instret ? (m.cycles / m.instret).toFixed(2) : '—';

  return (
    <div className="cpu page-wide">
      <header className="alu-head">
        <div>
          <div className="small muted">L4 · CPU · CPU 관측실 (CPU observatory)</div>
          <h1>Z16 CPU가 클록마다 하는 일</h1>
        </div>
        <p className="lede kr">
          CPU는 명령 하나를 여러 클록에 나눠 처리합니다. 클록마다 제어 장치가 신호 몇 개를 켜면, 레지스터 하나가 값을 버스에 싣고, ALU가 계산하고, 결과가 다른
          레지스터에 저장됩니다. 아래 그림은 정밀 CPU가 실제로 실행한 그 클록의 기록을 그대로 그린 것입니다.
        </p>
      </header>

      <div className="cpu-bar">
        <select className="field" value={progId} onChange={(e) => setProgId(e.target.value)} aria-label="프로그램">
          {CPU_PROGRAMS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
        <button className="btn primary" onClick={clock} disabled={halted || running}>
          1 클록
        </button>
        <button className="btn" onClick={instr} disabled={halted || running}>
          명령 1개
        </button>
        <button className="btn" onClick={() => setRunning(!running)} disabled={halted}>
          {running ? '❚❚ 멈춤' : '▶ 연속'}
        </button>
        <span className="seg" title="연속 실행의 클록 속도">
          {RATES.map(([r, l]) => (
            <button key={r} className={rate === r ? 'on' : ''} onClick={() => setRate(r)}>
              {l}
            </button>
          ))}
        </span>
        <button className="btn ghost" onClick={restart}>
          처음부터
        </button>
        <span className="grow" />
        <span className="num cpu-count">
          클록 <b>{m.cycles.toLocaleString()}</b> · 명령 <b>{m.instret.toLocaleString()}</b> · 명령당 클록 {cpi}
          {halted && <span className="pill" style={{ marginLeft: 8 }}>{m.state === 'halted' ? 'HALT' : m.state}</span>}
        </span>
      </div>
      <p className="small kr cpu-goal">{prog.goal}</p>

      <ControlStrip rec={rec} bench={bench} />
      <Datapath rec={rec} now={now} prev={prev.current} bench={bench} />

      <div className="cpu-grid">
        <section className="panel">
          <h3>
            이 명령의 마이크로 연산 <span className="aside">마이크로코드 · 클록 하나 = 한 줄</span>
          </h3>
          <MicroList bench={bench} />
        </section>
        <section className="panel">
          <h3>
            프로그램 <span className="aside">ZASM · {prog.id}.asm</span>
          </h3>
          <Listing bench={bench} prog={prog} />
          {m.dev.serialOut.length > 0 && (
            <div className="cpu-serial">
              <span className="small muted">직렬 포트(포트 0)로 나간 글자</span>
              <pre>{String.fromCharCode(...m.dev.serialOut)}</pre>
            </div>
          )}
        </section>
        <section className="panel">
          <h3>
            레지스터 <span className="aside">바뀐 값은 칠해짐</span>
          </h3>
          <RegPanel now={now} prev={prev.current} />
          <div className="panel" style={{ marginTop: 14 }}>
            <h3>
              두 실행 모드 맞춰 보기 <span className="aside">정밀(게이트·클록) ⇔ 고속(명령 단위)</span>
            </h3>
            <p className="small kr" style={{ margin: '0 0 8px', lineHeight: 1.6 }}>
              같은 프로그램을 새 기계 두 대에 싣고, 한 대는 정밀 CPU로, 다른 한 대는 고속 CPU로 HALT까지 돌린 뒤 결과를 비교합니다.
            </p>
            <button className="btn small" onClick={() => setCmp(compareModes(build))}>
              두 모드로 끝까지 실행
            </button>
            {cmp && <CompareTable c={cmp} />}
          </div>
        </section>
      </div>
    </div>
  );
}

// ── 이번 클록 요약 ───────────────────────────────────────────────────

function ControlStrip({ rec, bench }: { rec: CycleRecord | null; bench: Bench }) {
  if (!rec)
    return (
      <div className="cpu-strip">
        <span className="kr">아직 실행하지 않았습니다. "1 클록"을 누르면 첫 명령의 가져오기(Fetch)가 시작됩니다.</span>
        <span className="small muted">PC = 0x{hex4(bench.m.pc)}</span>
      </div>
    );
  return (
    <div className="cpu-strip">
      <span className="num">클록 {(rec.cycle + 1).toLocaleString()}</span>
      <span className={'stage-tag st-' + rec.stage}>{rec.stage}</span>
      <span className="small muted">{STAGE_NAMES[rec.stage]}</span>
      <b className="num cpu-rtl">{rec.rtl}</b>
      <span className="cpu-sigs">
        {rec.signals.map((s, i) => (
          <span key={i} className="cpu-sig">
            {s}
          </span>
        ))}
        {rec.condition !== undefined && <span className={'cpu-sig ' + (rec.condition ? 'yes' : 'no')}>{rec.condition ? '조건 참 → 씀' : '조건 거짓 → 안 씀'}</span>}
      </span>
    </div>
  );
}

// ── 데이터 경로 그림 ──────────────────────────────────────────────────

const W = 1200;
const H = 352;
const BOX_W = 46;
const BOX_H = 46;
const BOX_Y = 42;
const BUS_X = 142;
const BUS_Y = 178;
const BUS_Z = 304;

type Reg = { key: string; label: string; x: number; y: boolean; group: number };

const REGS: Reg[] = (() => {
  const out: Reg[] = [];
  const groups: [number, string[], string[]][] = [
    [192, ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'FP', 'SP'], ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'FP', 'SP']],
    [624, ['PC', 'IPC', 'FLAGS'], []],
    [796, ['TMP', 'T1', 'T2'], ['TMP', 'T1']],
    [968, ['MAR', 'MDR'], ['MDR']],
  ];
  groups.forEach(([x0, names, ys], g) => names.forEach((n, i) => out.push({ key: n, label: n, x: x0 + i * 52, y: ys.includes(n), group: g })));
  return out;
})();
const REG_X = new Map(REGS.map((r) => [r.key, r]));

function regValue(s: Snap, key: string): number {
  const i = REG_NAMES.indexOf(key);
  if (i >= 0) return s.r[i];
  switch (key) {
    case 'PC': return s.pc;
    case 'IPC': return s.ipc;
    case 'FLAGS': return s.flags;
    case 'TMP': return s.tmp;
    case 'T1': return s.t1;
    case 'T2': return s.t2;
    case 'MAR': return s.mar;
    case 'MDR': return s.mdr;
    case 'IR': return s.ir;
  }
  return 0;
}

function flagStr(f: number): string {
  return (f & F.Z ? 'Z' : '·') + (f & F.C ? 'C' : '·') + (f & F.N ? 'N' : '·') + (f & F.V ? 'V' : '·');
}

function Datapath({ rec, now, prev, bench }: { rec: CycleRecord | null; now: Snap; prev: Snap; bench: Bench }) {
  const xs = rec?.x?.src;
  const ys = rec?.y?.src;
  const writes = new Set((rec?.writes ?? []).map((w) => w.dst));
  // 메모리나 입력 포트에서 MDR로 들어온 값, 그리고 IR 적재는 Z 버스를 거치지 않는다
  const memToMdr = !!rec && ((rec.mem !== undefined && rec.mem.op !== 'write') || rec.io?.op === 'in');
  const zDst = (rec?.writes ?? []).map((w) => w.dst).filter((d) => d !== 'IR' && !(d === 'MDR' && memToMdr));
  const cx = (r: Reg) => r.x + BOX_W / 2;
  const xTap = (r: Reg) => cx(r) - 9;
  const yTap = (r: Reg) => cx(r);
  const zTap = (r: Reg) => cx(r) + 9;
  const xr = xs ? REG_X.get(xs) : undefined;
  const yr = ys ? REG_X.get(ys) : undefined;
  const zFar = Math.max(0, ...zDst.map((d) => (REG_X.get(d) ? zTap(REG_X.get(d)!) : 0)));
  const aluOn = rec?.aluOp !== undefined;
  const mem = rec?.mem;
  const memAddr = mem ? mem.addr : now.mar;
  const memRows = Array.from({ length: 7 }, (_, i) => (memAddr - 3 + i) & 0xffff);
  const flagsWe = !!rec?.flagsWritten;
  const irLoad = !!rec?.signals.includes('IR LOAD');
  const io = rec?.io;

  const box = (r: Reg) => {
    const v = regValue(now, r.key);
    const changed = v !== regValue(prev, r.key);
    const cls = ['dp-reg', writes.has(r.key) ? 'w' : '', r.key === xs || r.key === ys ? 'r' : '', changed ? 'chg' : ''].join(' ');
    return (
      <g key={r.key} className={cls}>
        <rect x={r.x} y={BOX_Y} width={BOX_W} height={BOX_H} />
        <text className="dp-name" x={cx(r)} y={BOX_Y + 14}>
          {r.label}
        </text>
        <text className="dp-val" x={cx(r)} y={BOX_Y + 34}>
          {r.key === 'FLAGS' ? flagStr(v) : hex4(v)}
        </text>
      </g>
    );
  };

  return (
    <svg className="datapath" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="CPU 데이터 경로">
      {/* 묶음 이름 */}
      <text className="dp-group" x={192} y={30}>
        범용 레지스터 (프로그램이 씀)
      </text>
      <text className="dp-group" x={624} y={30}>
        제어 레지스터
      </text>
      <text className="dp-group" x={796} y={30}>
        임시 (마이크로코드 전용)
      </text>
      <text className="dp-group" x={968} y={30}>
        메모리 쪽
      </text>

      {/* 버스 */}
      <line className={'dp-bus' + (xr ? ' on-r' : '')} x1={110} x2={REGS.map(xTap).reduce((a, b) => Math.max(a, b))} y1={BUS_X} y2={BUS_X} />
      <line className={'dp-bus' + (yr || ys === 'ONE' || ys === 'ZERO' ? ' on-r' : '')} x1={110} x2={REGS.filter((r) => r.y).map(yTap).reduce((a, b) => Math.max(a, b))} y1={BUS_Y} y2={BUS_Y} />
      <path className={'dp-bus' + (zDst.length ? ' on-w' : '')} d={`M30,${(BUS_X + BUS_Y) / 2} H14 V${BUS_Z} H${REGS.map(zTap).reduce((a, b) => Math.max(a, b))}`} />
      {/* 켜진 버스 구간 */}
      {xr && <line className="dp-hot r" x1={110} x2={xTap(xr)} y1={BUS_X} y2={BUS_X} />}
      {yr && <line className="dp-hot r" x1={110} x2={yTap(yr)} y1={BUS_Y} y2={BUS_Y} />}
      {zDst.length > 0 && <path className="dp-hot w" d={`M30,${(BUS_X + BUS_Y) / 2} H14 V${BUS_Z} H${zFar}`} />}
      {/* 탭: 레지스터 → X, Y / Z → 레지스터 */}
      {REGS.map((r) => (
        <g key={'t' + r.key}>
          <line className={'dp-tap' + (r.key === xs ? ' on-r' : '')} x1={xTap(r)} x2={xTap(r)} y1={BOX_Y + BOX_H} y2={BUS_X} />
          {r.y && <line className={'dp-tap' + (r.key === ys ? ' on-r' : '')} x1={yTap(r)} x2={yTap(r)} y1={BOX_Y + BOX_H} y2={BUS_Y} />}
          <line className={'dp-tap' + (zDst.includes(r.key) ? ' on-w' : '')} x1={zTap(r)} x2={zTap(r)} y1={BUS_Z} y2={BOX_Y + BOX_H + 4} markerEnd={zDst.includes(r.key) ? 'url(#dp-arrow-w)' : undefined} />
        </g>
      ))}

      {/* 상수 0, 1 */}
      <g className={'dp-reg const' + (xs === 'ZERO' || ys === 'ZERO' ? ' r' : '')}>
        <rect x={124} y={BOX_Y + 10} width={24} height={26} />
        <text className="dp-val" x={136} y={BOX_Y + 28}>
          0
        </text>
      </g>
      <line className={'dp-tap' + (xs === 'ZERO' ? ' on-r' : '')} x1={130} x2={130} y1={BOX_Y + 36} y2={BUS_X} />
      <line className={'dp-tap' + (ys === 'ZERO' ? ' on-r' : '')} x1={142} x2={142} y1={BOX_Y + 36} y2={BUS_Y} />
      <g className={'dp-reg const' + (ys === 'ONE' ? ' r' : '')}>
        <rect x={156} y={BOX_Y + 10} width={24} height={26} />
        <text className="dp-val" x={168} y={BOX_Y + 28}>
          1
        </text>
      </g>
      <line className={'dp-tap' + (ys === 'ONE' ? ' on-r' : '')} x1={168} x2={168} y1={BOX_Y + 36} y2={BUS_Y} />
      {(ys === 'ONE' || ys === 'ZERO') && <line className="dp-hot r" x1={110} x2={ys === 'ONE' ? 168 : 142} y1={BUS_Y} y2={BUS_Y} />}
      {xs === 'ZERO' && <line className="dp-hot r" x1={110} x2={130} y1={BUS_X} y2={BUS_X} />}
      <text className="dp-group" x={124} y={BOX_Y + 4}>
        상수
      </text>

      {/* ALU */}
      <g className={'dp-alu' + (aluOn ? ' on' : '')}>
        <path d={`M110,${BUS_X - 30} V${BUS_Y + 30} L30,${BUS_Y - 10} V${BUS_X + 10} Z`} />
        <text x={66} y={(BUS_X + BUS_Y) / 2 - 2} className="dp-alu-name">
          ALU
        </text>
        <text x={66} y={(BUS_X + BUS_Y) / 2 + 13} className="dp-alu-op">
          {rec?.aluName ?? ''}
        </text>
      </g>
      {rec?.x ? (
        <text className="dp-busval r" x={116} y={BUS_X - 6}>
          X = {hex4(rec.x.val)} ({rec.x.src})
        </text>
      ) : (
        <text className="dp-busname" x={116} y={BUS_X - 6}>
          X 버스
        </text>
      )}
      {rec?.y ? (
        <text className="dp-busval r" x={116} y={BUS_Y - 6}>
          Y = {hex4(rec.y.val)} ({rec.y.src})
        </text>
      ) : (
        <text className="dp-busname" x={116} y={BUS_Y - 6}>
          Y 버스
        </text>
      )}
      {aluOn && rec?.z !== undefined ? (
        <text className="dp-busval w" x={20} y={BUS_Z - 8}>
          Z = {hex4(rec.z)}
          {zDst.length ? ` → ${zDst.join(', ')}` : ' (아무 데도 안 씀)'}
        </text>
      ) : (
        <text className="dp-busname" x={20} y={BUS_Z - 8}>
          Z 버스 (ALU 결과를 레지스터로)
        </text>
      )}
      {flagsWe && (
        <>
          <path className="dp-hot f" d={`M66,${BUS_Y + 18} V${H - 18} H${(REG_X.get('FLAGS')!.x ?? 0) + 6} V${BOX_Y + BOX_H + 2}`} markerEnd="url(#dp-arrow-f)" />
          <text className="dp-busval f" x={80} y={H - 24}>
            플래그 Z{rec!.aluFlags!.z} C{rec!.aluFlags!.c} N{rec!.aluFlags!.n} V{rec!.aluFlags!.v} → FLAGS
          </text>
        </>
      )}

      {REGS.map(box)}

      {/* 메모리 */}
      <g className="dp-mem">
        <rect x={1092} y={6} width={104} height={204} />
        <text className="dp-name" x={1144} y={28}>
          메모리
        </text>
        {memRows.map((a, i) => {
          const hit = mem && a === mem.addr;
          return (
            <g key={a} className={hit ? (mem!.op === 'write' ? 'hit w' : 'hit r') : ''}>
              <rect x={1096} y={40 + i * 24} width={96} height={22} className="dp-memrow" />
              <text className="dp-addr" x={1100} y={55 + i * 24}>
                {hex4(a)}
              </text>
              <text className="dp-word" x={1188} y={55 + i * 24} textAnchor="end">
                {hex4(bench.m.mem[a])}
              </text>
            </g>
          );
        })}
      </g>
      {/* MAR → 주소, MDR ↔ 값 */}
      <path className={'dp-link' + (mem ? ' on-r' : '')} d={`M${REG_X.get('MAR')!.x + 23},${BOX_Y} V14 H1092`} markerEnd={mem ? 'url(#dp-arrow-r)' : undefined} />
      <text className="dp-linkname" x={1036} y={10}>
        주소
      </text>
      <path
        className={'dp-link' + (mem ? (mem.op === 'write' ? ' on-w' : ' on-r') : '')}
        d={mem?.op === 'write' ? `M1066,${BOX_Y + 12} H1090` : `M1090,${BOX_Y + 12} H1068`}
        markerEnd={mem ? (mem.op === 'write' ? 'url(#dp-arrow-w)' : 'url(#dp-arrow-r)') : undefined}
      />
      <text className="dp-linkname" x={1070} y={BOX_Y + 6}>
        값
      </text>
      {/* MDR → IR */}
      <path className={'dp-link' + (irLoad ? ' on-r' : '')} d={`M1066,${BOX_Y + 28} H1076 V250 H1092`} markerEnd={irLoad ? 'url(#dp-arrow-r)' : undefined} />
      <g className={'dp-reg' + (irLoad ? ' w' : '')}>
        <rect x={1092} y={226} width={104} height={48} />
        <text className="dp-name" x={1144} y={240}>
          IR (명령)
        </text>
        <text className="dp-val" x={1144} y={262}>
          {hex4(now.ir)}
        </text>
      </g>
      <text className="dp-dis" x={1144} y={290} textAnchor="middle">
        {bench.disasm(bench.micro.atBoundary ? (rec ? rec.ipc : bench.m.pc) : bench.m.ipc).slice(0, 18)}
      </text>
      {/* MDR ↔ 입출력 포트 */}
      <path className={'dp-link' + (io ? (io.op === 'out' ? ' on-w' : ' on-r') : '')} d={`M1066,${BOX_Y + 40} H1084 V322 H1092`} markerEnd={io ? 'url(#dp-arrow-' + (io.op === 'out' ? 'w' : 'r') + ')' : undefined} />
      <g className={'dp-reg' + (io ? ' w' : '')}>
        <rect x={1092} y={304} width={104} height={36} />
        <text className="dp-name" x={1144} y={318}>
          입출력 포트
        </text>
        <text className="dp-val small" x={1144} y={334}>
          {io ? `${PORT_NAMES[io.port] ?? io.port} ${io.op === 'out' ? '←' : '→'} ${hex4(io.val)}` : '—'}
        </text>
      </g>

      <defs>
        {(['r', 'w', 'f'] as const).map((k) => (
          <marker key={k} id={'dp-arrow-' + k} viewBox="0 0 8 8" refX={7} refY={4} markerWidth={7} markerHeight={7} orient="auto-start-reverse">
            <path d="M0,0 L8,4 L0,8 Z" className={'dp-arrowhead ' + k} />
          </marker>
        ))}
      </defs>
    </svg>
  );
}

// ── 마이크로 연산 목록 ────────────────────────────────────────────────

function resolve(rtl: string, ir: number): string {
  return rtl.replace(/\bRd\b/g, REG_NAMES[fieldRd(ir)]).replace(/\bRs\b/g, REG_NAMES[fieldRs(ir)]);
}

function MicroList({ bench }: { bench: Bench }) {
  const done = bench.cycles;
  const seq = bench.micro.currentSequence;
  const pending: MicroOp[] = bench.micro.atBoundary ? [] : seq.seq.slice(seq.upc);
  const fetching = !bench.micro.atBoundary && seq.seq.length === 3 && seq.seq[0].stage === 'F' && seq.upc < 3 && !done.some((c) => c.signals.includes('IR LOAD'));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current?.querySelector('.now');
    if (el && ref.current) {
      const top = (el as HTMLElement).offsetTop - ref.current.offsetTop;
      if (top < ref.current.scrollTop || top > ref.current.scrollTop + ref.current.clientHeight - 30) ref.current.scrollTop = top - 60;
    }
  });
  if (!done.length && !pending.length) return <div className="small muted kr">"1 클록"을 누르면 첫 명령이 시작됩니다.</div>;
  return (
    <div className="cpu-micro" ref={ref}>
      {done.map((c, i) => (
        <div key={'d' + i} className={'cpu-mrow done' + (i === done.length - 1 ? ' now' : '')}>
          <span className="num muted">{c.cycle + 1}</span>
          <span className={'stage-tag st-' + c.stage}>{c.stage}</span>
          <span className="num">{c.rtl}</span>
          {c.condition === false && <span className="small muted">(조건 거짓: 안 씀)</span>}
        </div>
      ))}
      {pending.map((op, i) => (
        <div key={'p' + i} className="cpu-mrow pending">
          <span className="num muted">·</span>
          <span className={'stage-tag st-' + op.stage}>{op.stage}</span>
          <span className="num">{resolve(op.rtl, bench.micro.ir)}</span>
        </div>
      ))}
      {fetching && <div className="small muted kr cpu-mnote">명령을 해독(Decode)해야 나머지 단계가 정해집니다.</div>}
      {bench.micro.atBoundary && done.length > 0 && done[done.length - 1].done && (
        <div className="small kr cpu-mnote">
          이 명령은 {done.length}클록에 끝났습니다. 다음 클록은 다음 명령의 가져오기(Fetch)입니다.
        </div>
      )}
    </div>
  );
}

// ── 프로그램 목록 ─────────────────────────────────────────────────────

/** 지금 보이는 클록들이 속한 명령의 주소. 첫 클록의 ipc는 IPC가 바뀌기 전 값이므로, 그 클록이 IPC에 쓴 값을 쓴다. */
function instrAddr(b: Bench): number {
  const c0 = b.cycles[0];
  if (!c0) return -1;
  const w = c0.writes.find((x) => x.dst === 'IPC');
  return w ? w.val : c0.ipc;
}

function Listing({ bench, prog }: { bench: Bench; prog: CpuProgram }) {
  const cur = instrAddr(bench);
  const curLine = cur >= 0 ? bench.asmLocOf(cur)?.line : undefined;
  const nextLine = bench.m.state === 'running' && bench.micro.atBoundary ? bench.asmLocOf(bench.m.pc)?.line : undefined;
  const lines = prog.text.split('\n');
  return (
    <div className="cpu-listing num">
      {lines.map((l, i) => {
        const n = i + 1;
        const cls = n === curLine ? 'cur' : n === nextLine ? 'next' : '';
        return (
          <div key={i} className={'cpu-line ' + cls}>
            <span className="ln">{n}</span>
            <span className="mark">{n === curLine ? '▶' : n === nextLine ? '▸' : ''}</span>
            <span className={l.trim().startsWith(';') ? 'muted' : ''}>{l || ' '}</span>
          </div>
        );
      })}
    </div>
  );
}

// ── 레지스터 표 ───────────────────────────────────────────────────────

function RegPanel({ now, prev }: { now: Snap; prev: Snap }) {
  const row = (name: string, v: number, p: number, note?: ReactNode) => (
    <div key={name} className={'cpu-reg' + (v !== p ? ' chg' : '')}>
      <span className="muted">{name}</span>
      <span className="num">{name === 'FLAGS' ? flagStr(v) : hex4(v)}</span>
      <span className="num muted">{note ?? (name === 'FLAGS' ? '' : v)}</span>
    </div>
  );
  return (
    <div>
      <div className="cpu-regs">
        {REG_NAMES.map((n, i) => row(n, now.r[i], prev.r[i]))}
        {row('PC', now.pc, prev.pc)}
        {row('FLAGS', now.flags, prev.flags)}
      </div>
      <div className="small muted kr" style={{ margin: '10px 0 4px' }}>
        프로그램은 볼 수 없는 내부 레지스터
      </div>
      <div className="cpu-regs">
        {row('IR', now.ir, prev.ir, <EncodedWord w={now.ir} compact labels={false} />)}
        {row('IPC', now.ipc, prev.ipc)}
        {row('MAR', now.mar, prev.mar)}
        {row('MDR', now.mdr, prev.mdr)}
        {row('TMP', now.tmp, prev.tmp)}
        {row('T1', now.t1, prev.t1)}
        {row('T2', now.t2, prev.t2)}
      </div>
    </div>
  );
}

function CompareTable({ c }: { c: ModeCompare }) {
  const rows: [string, (r: ModeCompare['fast']) => ReactNode, boolean][] = [
    ['끝난 상태', (r) => r.state, c.fast.state === c.precise.state],
    ['클록 수', (r) => r.cycles.toLocaleString(), c.same.cycles],
    ['명령 수', (r) => r.instret.toLocaleString(), c.same.instret],
    ['레지스터 R0–SP', (r) => r.regs.map(hex4).join(' '), c.same.regs],
    ['PC · FLAGS', (r) => `${hex4(r.pc)} · ${flagStr(r.flags)}`, c.same.pc && c.same.flags],
    ['메모리 64K 해시', (r) => r.memHash.toString(16).padStart(8, '0'), c.same.mem],
    ['직렬 출력', (r) => JSON.stringify(r.out), c.same.out],
    ['걸린 시간', (r) => `${r.ms.toFixed(r.ms < 1 ? 2 : 1)} ms`, true],
  ];
  return (
    <div style={{ marginTop: 10 }}>
      <table className="cpu-cmp">
        <thead>
          <tr>
            <th />
            <th>정밀</th>
            <th>고속</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map(([n, f, ok]) => (
            <tr key={n}>
              <td className="muted">{n}</td>
              <td className="num">{f(c.precise)}</td>
              <td className="num">{f(c.fast)}</td>
              <td className={n === '걸린 시간' ? '' : ok ? 'ok' : 'err'}>{n === '걸린 시간' ? '' : ok ? '같음' : '다름'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className={'note ' + (c.all ? 'good' : 'bad')} style={{ marginTop: 8, fontSize: 13 }}>
        {c.all
          ? `두 모드의 결과가 모두 같습니다. 시간은 지금 이 브라우저에서 잰 값이며, 정밀 모드는 클록마다 NAND 게이트 ALU를 시뮬레이션하므로 느립니다.`
          : '두 모드의 결과가 다릅니다. 어느 쪽에 결함이 있습니다.'}
      </div>
    </div>
  );
}
