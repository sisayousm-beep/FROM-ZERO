/**
 * 홈 화면의 층별 시연. 그 층의 실제 엔진으로 계산한다:
 *   L0 역어셈블러·팔레트   L1 NAND 넷리스트 시뮬레이터   L2 NAND 1,714개짜리 게이트 ALU
 *   L3 NAND로 만든 1비트 레지스터   L4 마이크로코드 CPU   L5 어셈블러   L6 SEED 컴파일러와 빠른 CPU
 *   L7·L8 웹 워커에서 도는 가상 컴퓨터(컴퓨터 화면의 그 기계)
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { assemble } from '../../../core/asm/assembler';
import { disassembleOne } from '../../../core/asm/disassembler';
import { FastCPU } from '../../../core/cpu/fast';
import { STAGE_NAMES } from '../../../core/cpu/microcode';
import type { CycleRecord } from '../../../core/cpu/micro';
import { MEM } from '../../../core/isa/isa';
import { GateALU } from '../../../core/logic/alu';
import * as C from '../../../core/logic/chips';
import { compile as compileNet, Netlist, type Net } from '../../../core/logic/netlist';
import { Sim } from '../../../core/logic/sim';
import { DEFAULT_PALETTE } from '../../../core/machine/devices';
import { Machine } from '../../../core/machine/machine';
import { build as buildSeed } from '../../../core/seed/compiler';
import { EncodedWord } from '../../components/Encoding';
import { Bit, Bits } from '../../components/ui';
import { VmScreen } from '../../components/VmScreen';
import { fastAlu } from '../../lib/aluBench';
import { Bench } from '../../lib/bench';
import { hex4, s16 } from '../../lib/format';
import { ideCompile } from '../../lib/ideBuild';
import { rgb12css } from '../../lib/screen';
import { useVmStarted, vm } from '../../lib/vm';

export default function LayerDemo({ layer }: { layer: number }) {
  switch (layer) {
    case 0:
      return <BitsDemo />;
    case 1:
      return <GatesDemo />;
    case 2:
      return <AluDemo />;
    case 3:
      return <RegisterDemo />;
    case 4:
      return <CpuDemo />;
    case 5:
      return <AsmDemo />;
    case 6:
      return <SeedDemo />;
    case 7:
      return <OsDemo />;
    default:
      return <AppsDemo />;
  }
}

function num(s: string): number | null {
  const t = s.trim();
  if (/^0x[0-9a-f]{1,4}$/i.test(t)) return parseInt(t.slice(2), 16);
  if (/^-?\d{1,5}$/.test(t)) {
    const n = parseInt(t, 10);
    return n >= -32768 && n <= 65535 ? n & 0xffff : null;
  }
  return null;
}

function NumInput({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const bad = num(text) === null;
  return (
    <input
      className={'field num hd-num' + (bad ? ' bad' : '')}
      value={text}
      aria-label={label}
      onChange={(e) => {
        setText(e.target.value);
        const v = num(e.target.value);
        if (v !== null) onChange(v);
      }}
    />
  );
}

// ─────────────────────────────── L0 ───────────────────────────────

const BIT_PRESETS: [number, string][] = [
  [0x0041, "'A'"],
  [0x1041, 'ADD R0, R1'],
  [0xffff, '−1'],
  [0x0f44, '화면의 D'],
  [0x7c3e, '그림 점'],
];

function BitsDemo() {
  const [w, setW] = useState(0x0041);
  const d = disassembleOne(w, 0, 0);
  const c = w & 0xff;
  const ch = c >= 32 && c < 127 ? String.fromCharCode(c) : null;
  const px = [(w >> 12) & 15, (w >> 8) & 15, (w >> 4) & 15, w & 15];
  const fg = (w >> 8) & 15;
  const bg = (w >> 12) & 15;
  return (
    <div className="hd">
      <div className="hd-row">
        <Bits value={w} onToggle={(b) => setW(w ^ (1 << b))} />
      </div>
      <div className="chips hd-row">
        {BIT_PRESETS.map(([v, l]) => (
          <button key={v} className="chip" onClick={() => setW(v)}>
            {hex4(v)} {l}
          </button>
        ))}
      </div>
      <div className="hd-read">
        <span className="kr">부호 없는 정수</span>
        <b className="num">{w}</b>
        <span className="kr">부호 있는 정수 (2의 보수)</span>
        <b className="num">{s16(w)}</b>
        <span className="kr">16진수</span>
        <b className="num">0x{hex4(w)}</b>
        <span className="kr">글자 (아래 8비트, ASCII)</span>
        <b>{ch && w < 0x100 ? `'${ch}'` : w >= 0x100 ? '— (위 8비트가 0이 아님)' : '보이지 않는 글자'}</b>
        <span className="kr">CPU가 명령으로 읽으면</span>
        <b className="num">
          {d.text}
          {d.words.length > 1 && <span className="muted kr small"> (뒤 낱말을 0으로 둔 경우)</span>}
        </b>
        <span className="kr">글자 화면 장치가 읽으면</span>
        <span>
          <span className="hd-glyph" style={{ background: rgb12css(DEFAULT_PALETTE[bg]), color: rgb12css(DEFAULT_PALETTE[fg]) }}>
            {ch ?? '·'}
          </span>
          <span className="small muted kr">
            {' '}
            글자색 {fg}, 배경색 {bg}
            {fg === bg ? ' (두 색이 같아 글자가 보이지 않음)' : ''}
          </span>
        </span>
        <span className="kr">그림 화면 장치가 읽으면</span>
        <span className="hd-px">
          {px.map((p, k) => (
            <span key={k} className="hd-pxs" style={{ background: rgb12css(DEFAULT_PALETTE[p]) }} title={`색 ${p}`} />
          ))}
          <span className="small muted kr"> 점 4개, 색 번호 {px.join(' · ')}</span>
        </span>
      </div>
    </div>
  );
}

// ─────────────────────────────── L1 ───────────────────────────────

type Make = (nl: Netlist, a: Net, b: Net) => Net;
const GATE_DEFS: [string, string, Make][] = [
  ['NAND', 'NOT (A AND B)', (nl, a, b) => nl.nand(a, b)],
  ['NOT', 'NOT A (B는 안 씀)', (nl, a) => C.NOT(nl, a)],
  ['AND', 'A AND B', (nl, a, b) => C.AND(nl, a, b)],
  ['OR', 'A OR B', (nl, a, b) => C.OR(nl, a, b)],
  ['NOR', 'NOT (A OR B)', (nl, a, b) => C.NOR(nl, a, b)],
  ['XOR', '둘이 다르면 1', (nl, a, b) => C.XOR(nl, a, b)],
  ['XNOR', '둘이 같으면 1', (nl, a, b) => C.XNOR(nl, a, b)],
];

function GatesDemo() {
  const gates = useMemo(
    () =>
      GATE_DEFS.map(([name, desc, make]) => {
        const nl = new Netlist();
        const a = nl.input('A');
        const b = nl.input('B');
        const out = make(nl, a, b);
        const sim = new Sim(compileNet(nl));
        const run = (x: number, y: number) => {
          sim.set(a, x);
          sim.set(b, y);
          sim.settle();
          return sim.get(out);
        };
        return { name, desc, count: nl.gateCount, run };
      }),
    [],
  );
  const [a, setA] = useState(1);
  const [b, setB] = useState(0);
  return (
    <div className="hd">
      <div className="hd-row hd-inputs">
        <span>A</span>
        <Bit v={a} onClick={() => setA(a ^ 1)} />
        <span>B</span>
        <Bit v={b} onClick={() => setB(b ^ 1)} />
        <span className="small muted kr">눌러서 바꾸기</span>
      </div>
      <table className="hd-table num">
        <thead>
          <tr>
            <th>게이트</th>
            <th>NAND 수</th>
            <th>지금 출력</th>
            <th colSpan={4}>진리표 A B = 00 01 10 11</th>
            <th className="kr">뜻</th>
          </tr>
        </thead>
        <tbody>
          {gates.map((g) => (
            <tr key={g.name}>
              <td>
                <b>{g.name}</b>
              </td>
              <td>{g.count}</td>
              <td>
                <Bit v={g.run(a, b)} />
              </td>
              {[0, 1, 2, 3].map((k) => {
                const x = k >> 1;
                const y = k & 1;
                return (
                  <td key={k} className={'hd-tt' + (x === a && y === b ? ' cur' : '')}>
                    {g.run(x, y)}
                  </td>
                );
              })}
              <td className="kr small">{g.desc}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted kr">
        표의 모든 값은 NAND만으로 만든 회로를 게이트 시뮬레이터에 넣어 계산한 것입니다. 진리표는 네 가지 입력을 실제로 넣어 본 결과입니다.
      </p>
    </div>
  );
}

// ─────────────────────────────── L2 ───────────────────────────────

const ALU_OPS: [string, number][] = [
  ['+', C.ALUOP.ADD],
  ['−', C.ALUOP.SUB],
  ['AND', C.ALUOP.AND],
  ['OR', C.ALUOP.OR],
  ['XOR', C.ALUOP.XOR],
];

function AluDemo() {
  const alu = useMemo(() => new GateALU(16), []);
  const [a, setA] = useState(13);
  const [b, setB] = useState(7);
  const [op, setOp] = useState<number>(C.ALUOP.ADD);
  const out = useMemo(() => {
    const t0 = performance.now();
    const r = alu.compute(op, a, b, 0, true);
    return { r, tr: alu.lastTrace!, ms: performance.now() - t0 };
  }, [alu, op, a, b]);
  const f = fastAlu(op, a, b, 0);
  const same = f.r === out.r.r && f.z === out.r.z && f.c === out.r.c && f.n === out.r.n && f.v === out.r.v;
  const arith = op === C.ALUOP.ADD || op === C.ALUOP.SUB;
  return (
    <div className="hd">
      <div className="hd-row hd-inputs">
        <NumInput value={a} onChange={setA} label="A" />
        <span className="seg">
          {ALU_OPS.map(([l, o]) => (
            <button key={o} className={op === o ? 'on' : ''} onClick={() => setOp(o)}>
              {l}
            </button>
          ))}
        </span>
        <NumInput value={b} onChange={setB} label="B" />
        <span>=</span>
        <b className="hd-big num">{out.r.r}</b>
        <span className="num muted">
          0x{hex4(out.r.r)} · 부호 있는 {s16(out.r.r)}
        </span>
      </div>
      <div className="hd-row hd-flags num">
        {(['z', 'c', 'n', 'v'] as const).map((k) => (
          <span key={k}>
            {k.toUpperCase()} <Bit v={out.r[k]} />
          </span>
        ))}
        <span className="small muted kr">Z 결과가 0 · C 자리올림 · N 음수 · V 부호 넘침</span>
      </div>
      {arith && (
        <div className="hd-ripple">
          <div className="small muted kr">덧셈기의 자리마다 합이 마지막으로 바뀐 때 (게이트 지연 단위, 앞 계산의 상태에서 출발)</div>
          <div className="hd-ripple-row num">
            {out.tr.bits
              .map((bit, i) => ({ bit, i }))
              .reverse()
              .map(({ bit, i }) => (
                <span key={i} className={'hd-rb' + (bit.sum ? ' one' : '')} title={`비트 ${i}: 합 ${bit.sum}, 자리올림 ${bit.cout}`}>
                  <span>{bit.sum}</span>
                  <small>{bit.tSum < 0 ? '·' : bit.tSum}</small>
                </span>
              ))}
          </div>
        </div>
      )}
      <p className="small kr">
        NAND <b className="num">{alu.gateCount.toLocaleString()}</b>개로 만든 16비트 ALU가 계산했습니다. 게이트 지연 <b className="num">{out.tr.steps}</b>단계, NAND 계산{' '}
        <b className="num">{out.tr.evaluations.toLocaleString()}</b>번 ({out.ms.toFixed(2)} ms).{' '}
        {same ? (
          <span className="ok">산술식으로 계산하는 빠른 ALU와 결과·플래그가 같습니다.</span>
        ) : (
          <span className="err">빠른 ALU와 다릅니다: {hex4(f.r)}</span>
        )}
      </p>
    </div>
  );
}

// ─────────────────────────────── L3 ───────────────────────────────

function RegisterDemo() {
  const reg = useMemo(() => {
    const nl = new Netlist();
    const d = nl.input('D');
    const load = nl.input('LOAD');
    const clk = nl.input('CLK');
    const q = C.BIT(nl, d, load, clk);
    const sim = new Sim(compileNet(nl));
    sim.settle();
    return { sim, d, load, clk, q, count: nl.gateCount };
  }, []);
  const counts = useMemo(() => {
    const n1 = new Netlist();
    C.REGISTER(n1, n1.inputs(16), n1.input(), n1.input());
    const n2 = new Netlist();
    C.RAM(n2, n2.inputs(4), n2.inputs(3), n2.input(), n2.input());
    const n3 = new Netlist();
    C.DFF(n3, n3.input(), n3.input());
    return { reg16: n1.gateCount, ram: n2.gateCount, dff: n3.gateCount };
  }, []);
  const [, force] = useState(0);
  const [log, setLog] = useState<string[]>([]);
  const D = reg.sim.get(reg.d);
  const LOAD = reg.sim.get(reg.load);
  const Q = reg.sim.get(reg.q);
  const set = (net: Net, v: number) => {
    reg.sim.set(net, v);
    reg.sim.settle();
    force((x) => x + 1);
  };
  const tick = () => {
    const before = reg.sim.get(reg.q);
    reg.sim.set(reg.clk, 1);
    reg.sim.settle();
    const after = reg.sim.get(reg.q);
    reg.sim.set(reg.clk, 0);
    reg.sim.settle();
    setLog((l) => [`클록 ↑  D=${D} LOAD=${LOAD}  →  Q ${before}→${after}${LOAD ? '' : ' (LOAD가 0이라 그대로)'}`, ...l].slice(0, 5));
    force((x) => x + 1);
  };
  return (
    <div className="hd">
      <div className="hd-row hd-inputs">
        <span>D</span>
        <Bit v={D} onClick={() => set(reg.d, D ^ 1)} />
        <span>LOAD</span>
        <Bit v={LOAD} onClick={() => set(reg.load, LOAD ^ 1)} />
        <button className="btn small primary" onClick={tick}>
          클록 ↑ 한 번
        </button>
        <span className="hd-q">
          Q <Bit v={Q} />
        </span>
      </div>
      <pre className="hd-log small">{log.length ? log.join('\n') : 'D를 바꿔 보세요. 클록이 오르기 전에는 Q가 그대로입니다.'}</pre>
      <p className="small kr">
        이 1비트 레지스터는 NAND <b className="num">{reg.count}</b>개입니다: D 플립플롭 하나(NAND {counts.dff}개, 래치 두 개를 이은 것)와, 새 값을 받을지 지금 값을
        지킬지 고르는 멀티플렉서(NAND {reg.count - counts.dff}개). 16비트 레지스터는 NAND{' '}
        <b className="num">{counts.reg16.toLocaleString()}</b>개, 8낱말×4비트 RAM은 <b className="num">{counts.ram.toLocaleString()}</b>개입니다.
      </p>
      <p className="small muted kr">
        가상 컴퓨터의 64K 메모리는 속도 때문에 배열로 시뮬레이션합니다. 게이트로 만든 RAM이 배열과 똑같이 동작하는지는 테스트(tests/logic.test.ts)에서 확인합니다.
      </p>
    </div>
  );
}

// ─────────────────────────────── L4 ───────────────────────────────

const CPU_SRC = `.org 0x0410
start:  MOV  R0, 13
        MOV  R1, 7
        ADD  R0, R1
        HALT
`;

function CpuDemo() {
  const run = useMemo(() => {
    const b = ideCompile({ id: 'home:add', name: 'add.asm', group: '', lang: 'zasm', target: 'asm', original: CPU_SRC, title: '' }, CPU_SRC);
    const bench = new Bench();
    bench.loadProgram(b);
    bench.stepInstruction();
    bench.stepInstruction();
    const before = [...bench.m.r];
    let guard = 0;
    do bench.stepClock();
    while (!bench.micro.atBoundary && guard++ < 100);
    return { cycles: [...bench.cycles] as CycleRecord[], before, after: [...bench.m.r] };
  }, []);
  const [k, setK] = useState(0);
  return (
    <div className="hd">
      <pre className="hd-src small">{CPU_SRC.trim()}</pre>
      <div className="hd-row hd-inputs">
        <span className="kr small">세 번째 명령 ADD R0, R1을 정밀 CPU가 실행한 클록들:</span>
        <button className="btn small" onClick={() => setK(Math.max(0, k - 1))} disabled={k <= 0}>
          ◀
        </button>
        <span className="num small">
          클록 {k + 1} / {run.cycles.length}
        </span>
        <button className="btn small" onClick={() => setK(Math.min(run.cycles.length - 1, k + 1))} disabled={k >= run.cycles.length - 1}>
          ▶
        </button>
      </div>
      <table className="hd-table hd-cycles num">
        <tbody>
          {run.cycles.map((c, i) => (
            <tr key={i} className={i > k ? 'later' : i === k ? 'cur' : ''} onClick={() => setK(i)}>
              <td>{i + 1}</td>
              <td>
                <span className={'stage-tag st-' + c.stage}>{c.stage}</span>
              </td>
              <td className="kr small">{STAGE_NAMES[c.stage]}</td>
              <td>{c.rtl}</td>
              <td className="small">{c.writes.map((w) => `${w.dst}=${hex4(w.val)}`).join(' ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small kr">
        R0: <b className="num">{run.before[0]}</b> → <b className="num">{run.after[0]}</b>. 처음 세 클록은 어느 명령이든 같은 가져오기·풀이이고, 그다음 클록에서 R0과 R1이 버스를
        타고 ALU에 들어가 더해집니다. 이 기록은 페이지를 열 때 CPU를 실제로 돌려 얻은 것입니다.
      </p>
    </div>
  );
}

// ─────────────────────────────── L5 ───────────────────────────────

const ASM_EXAMPLES = ['ADD R0, R1', 'MOV R0, 13', 'SUB R2, 1', 'LD R1, [R2]', 'PUSH R3', 'JNZ 0x6000', 'SYS', 'HALT'];

function AsmDemo() {
  const [line, setLine] = useState('ADD R0, R1');
  const res = useMemo(() => assemble(`.org 0x6000\n${line}\n`), [line]);
  const words = [...res.memory].sort((x, y) => x[0] - y[0]).map(([, w]) => w);
  return (
    <div className="hd">
      <div className="hd-row hd-inputs">
        <input className="field hd-asm" value={line} onChange={(e) => setLine(e.target.value)} aria-label="어셈블리 한 줄" spellCheck={false} />
      </div>
      <div className="chips hd-row">
        {ASM_EXAMPLES.map((x) => (
          <button key={x} className="chip" onClick={() => setLine(x)}>
            {x}
          </button>
        ))}
      </div>
      {!res.ok ? (
        <p className="small err kr">{res.errors[0]?.message ?? '어셈블할 수 없습니다'}</p>
      ) : words.length === 0 ? (
        <p className="small muted kr">명령을 한 줄 써 보세요.</p>
      ) : (
        <>
          <div className="hd-row">
            <EncodedWord w={words[0]} />
          </div>
          <p className="small kr">
            기계어 <b className="num">{words.map((w) => '0x' + hex4(w)).join(' ')}</b> ({words.length}낱말)
            {words.length > 1 && <> · 둘째 낱말은 명령에 딸린 값 {s16(words[1])}입니다</>}. 역어셈블러가 되돌린 글:{' '}
            <b className="num">{disassembleOne(words[0], words[1], 0x6000).text}</b>
          </p>
        </>
      )}
    </div>
  );
}

// ─────────────────────────────── L6 ───────────────────────────────

const SEED_SRC = `fn main() -> int {
    let result = 13 + 7;
    return result;
}
`;

function SeedDemo() {
  const [src, setSrc] = useState(SEED_SRC);
  const out = useMemo(() => {
    const b = buildSeed(src, { target: 'bare', file: 'main.sd', fold: false, optimize: false });
    let ran: { r0: number; instr: number; state: string } | null = null;
    if (b.ok && b.asmResult) {
      const a = b.asmResult;
      const m = new Machine(16);
      m.reset();
      for (const [addr, w] of a.memory) m.mem[addr] = w;
      m.pc = a.entry ?? a.origin;
      m.r[7] = MEM.USER_STACK_TOP;
      const cpu = new FastCPU(m);
      const r = cpu.run(2_000_000, 200_000);
      ran = { r0: m.r[0], instr: r.instructions, state: m.state };
    }
    const code = b.asm
      .split('\n')
      .filter((l) => l.trim() && !l.startsWith('.loc') && !l.startsWith('.noloc') && !/^; (═|쓰이지|──)/.test(l) && !/^__bss/.test(l))
      .join('\n');
    return { b, ran, code };
  }, [src]);
  const { b, ran, code } = out;
  return (
    <div className="hd">
      <textarea className="field hd-seed" value={src} onChange={(e) => setSrc(e.target.value)} rows={5} spellCheck={false} aria-label="SEED 소스" />
      {!b.ok ? (
        <p className="small err">
          {b.errors.slice(0, 2).map((e, i) => (
            <span key={i}>
              {e.line}:{e.col} {e.message}
              <br />
            </span>
          ))}
        </p>
      ) : (
        <>
          <div className="hd-stages small num">
            <span>
              토큰 <b>{b.tokens.length}</b>개
            </span>
            <span>→ 구문 트리</span>
            <span>→ 의미 검사</span>
            <span>
              → 어셈블리 <b>{code.split('\n').filter((l) => /^\s+[A-Z]/.test(l)).length}</b>줄
            </span>
            <span>
              → 기계어 <b>{b.asmResult?.size}</b>낱말 (시작 코드·런타임 포함)
            </span>
          </div>
          <pre className="hd-asmout small">{code}</pre>
          {ran && (
            <p className="small kr">
              빠른 CPU로 실행: 명령 <b className="num">{ran.instr}</b>개 뒤 {ran.state === 'halted' ? '멈춤(HALT)' : ran.state}, main이 돌려준 값 R0 ={' '}
              <b className="num">{ran.r0}</b> (부호 있는 {s16(ran.r0)}). 상수 접기를 끈 채 컴파일해서 13 + 7이 실제 ADD 명령으로 남습니다.
            </p>
          )}
        </>
      )}
    </div>
  );
}

// ─────────────────────────────── L7 ───────────────────────────────

function OsDemo() {
  const st = useVmStarted();
  const f = st.frame;
  useEffect(() => {
    if (st.ready && f) vm.autoPowerOn(f.powered);
  }, [st.ready, f]);
  if (!st.ready)
    return (
      <div className="hd">
        <p className="small kr">가상 컴퓨터를 준비하는 중: 부트 ROM을 어셈블하고 커널과 프로그램을 소스에서 컴파일합니다.</p>
        <pre className="hd-log small">{st.progress.slice(-5).join('\n') || '…'}</pre>
      </div>
    );
  return (
    <div className="hd">
      <div className="hd-vm">
        <VmScreen label="홈 화면의 가상 컴퓨터" />
      </div>
      <div className="hd-read small">
        <span className="kr">상태</span>
        <b className="kr">{f ? (f.powered ? (f.state === 'waiting' ? '켜짐 · 입력을 기다림' : f.state === 'halted' ? '멈춤' : '켜짐 · 실행 중') : '꺼짐') : '—'}</b>
        <span className="kr">실행 중인 프로그램</span>
        <b className="num">{f?.kernel.prog || '—'}</b>
        <span className="kr">커널이 처리한 시스템 호출</span>
        <b className="num">{f ? f.kernel.syscalls.toLocaleString() : '—'}</b>
        <span className="kr">커널 크기</span>
        <b className="num">{st.ready.kernelWords.toLocaleString()} 낱말</b>
        <span className="kr">시스템 빌드 (이 브라우저에서)</span>
        <b className="num">{Math.round(st.ready.buildMs).toLocaleString()} ms</b>
      </div>
      <p className="small muted kr">화면을 누르고 help, ls, cat readme.txt를 쳐 보세요. 컴퓨터 화면에서 보는 기계와 같은 기계입니다.</p>
    </div>
  );
}

// ─────────────────────────────── L8 ───────────────────────────────

function AppsDemo() {
  const st = useVmStarted();
  if (!st.ready) return <p className="small muted kr">가상 컴퓨터를 준비하는 중…</p>;
  const progs = st.ready.programs;
  const launch = (name: string) => {
    vm.send({ type: 'type', text: name + '\n' });
    location.hash = '#/computer';
  };
  const row = (p: (typeof progs)[number]): ReactNode => (
    <tr key={p.name}>
      <td>
        <b className="num">/bin/{p.name}</b>
      </td>
      <td className="kr">{p.title}</td>
      <td className="num">{p.words.toLocaleString()}</td>
      <td>
        {p.kind !== 'system' && (
          <button className="btn small" onClick={() => launch(p.name)}>
            실행 →
          </button>
        )}
      </td>
    </tr>
  );
  return (
    <div className="hd">
      <table className="hd-table">
        <thead>
          <tr>
            <th>프로그램</th>
            <th>하는 일</th>
            <th>크기 (낱말)</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {progs.filter((p) => p.kind === 'game').map(row)}
          {progs.filter((p) => p.kind === 'app').map(row)}
          {progs.filter((p) => p.kind === 'system').map(row)}
        </tbody>
      </table>
      <p className="small muted kr">
        크기는 이 브라우저가 방금 소스에서 컴파일한 기계어의 낱말 수입니다. 실행을 누르면 셸에 프로그램 이름을 입력하고 컴퓨터 화면으로 갑니다.
      </p>
    </div>
  );
}
