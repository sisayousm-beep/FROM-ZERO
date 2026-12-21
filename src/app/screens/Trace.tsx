/**
 * §13 — the flagship trace: `let result = 13 + 7;` from the characters of the
 * source to the carry rippling through NAND gates, and back out to memory.
 * Every value on this page comes from recordFlagship(): the real compiler,
 * the real assembler, and the microcoded CPU running the program clock by
 * clock on the gate-level ALU, recorded when the page opens.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { recordFlagship, type FlagshipTrace, type TraceInstr } from '../lib/trace';
import { hex4, bin16 } from '../lib/format';
import { EncodedWord, fieldInfo } from '../components/Encoding';
import { GateGraph } from '../components/GateGraph';
import { typeStr } from '../../core/seed/types';
import type { Expr } from '../../core/seed/ast';
import { go } from '../router';

const KIND_KO: Record<string, string> = { num: '수', char: '문자', str: '문자열', ident: '이름', kw: '예약어', op: '기호', eof: '끝' };

const STATIONS: [string, string, string][] = [
  ['src', 'L6', '소스'],
  ['tok', 'L6', '토큰'],
  ['ast', 'L6', '구문 트리'],
  ['sema', 'L6', '의미 분석'],
  ['asm', 'L5', '어셈블리'],
  ['mc', 'L5', '기계어'],
  ['fetch', 'L4', '인출·해독'],
  ['alu', 'L2', 'ALU'],
  ['adder', 'L1–0', '덧셈기와 NAND'],
  ['wb', 'L4', '되쓰기'],
  ['mem', 'L3', '메모리'],
  ['after', 'L6–7', '그다음'],
];

/** The example with its two numbers replaced (the line being traced and the label it prints). */
function sumSource(original: string, a: number, b: number): string {
  return original.replace('let result = 13 + 7;', `let result = ${a} + ${b};`).replace('print("13 + 7 = ");', `print("${a} + ${b} = ");`);
}

export default function Trace() {
  const [a, setA] = useState(13);
  const [b, setB] = useState(7);
  const [t, setT] = useState<FlagshipTrace | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [bit, setBit] = useState(1);

  const record = (x: number, y: number) => {
    try {
      // the example's own text, with the numbers swapped in
      const base = recordFlagship();
      const tr = x === 13 && y === 7 ? base : recordFlagship(sumSource(base.source, x, y));
      setT(tr);
      setErr(null);
    } catch (e) {
      setErr(String((e as Error).message ?? e));
    }
  };

  useEffect(() => {
    const id = window.setTimeout(() => record(13, 7), 0);
    return () => clearTimeout(id);
  }, []);

  if (err) return <div className="page-inner"><div className="note bad">추적을 기록하지 못했습니다: {err}</div></div>;
  if (!t) return <div className="page-inner muted">컴파일하고 실행하는 중…</div>;

  const add = t.instrs[t.alu?.instr ?? 0];
  const valid = (v: number) => Number.isInteger(v) && v >= 0 && v <= 32767;

  return (
    <div className="page-inner trace">
      <header className="trace-head">
        <div className="label">대표 추적 · L6 → L0 → L3</div>
        <h1>
          {t.sourceLine.trim()} <span className="muted">— 한 줄의 코드가 전기 신호가 되기까지</span>
        </h1>
        <p className="prose lede">
          아래의 모든 값은 이 페이지를 연 순간 브라우저에서 실제로 만든 기록입니다. SEED 컴파일러가 예제를 번역하고(상수 접기 끔: 덧셈을 CPU가 하도록),
          어셈블러가 기계어로 바꾸고, 정밀 CPU가 그 줄의 명령 {t.instrs.length}개를 클록 단위로 실행했습니다. 덧셈은 NAND 게이트 {t.alu?.aluGates.toLocaleString()}개로
          된 ALU 회로가 했습니다.
        </p>
        <form
          className="trace-controls"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid(a) && valid(b)) record(a, b);
          }}
        >
          <span className="small muted">다른 수로 추적하기</span>
          <input className="field num" type="number" min={0} max={32767} value={a} onChange={(e) => setA(+e.target.value)} aria-label="왼쪽 수" />
          <span>+</span>
          <input className="field num" type="number" min={0} max={32767} value={b} onChange={(e) => setB(+e.target.value)} aria-label="오른쪽 수" />
          <button className="btn primary" disabled={!valid(a) || !valid(b)}>
            컴파일하고 다시 실행
          </button>
          <span className="small muted">
            기록에 {t.ms.toFixed(0)} ms · 0–32767 (16비트 부호 있는 정수 int)
          </span>
        </form>
        <nav className="route" aria-label="정거장">
          {STATIONS.map(([id, layer, title], i) => (
            <a key={id} href={'#/trace'} onClick={(e) => (e.preventDefault(), document.getElementById('st-' + id)?.scrollIntoView({ behavior: 'smooth' }))}>
              <span className="route-n">{String(i + 1).padStart(2, '0')}</span> {title}
              <span className="route-l">{layer}</span>
            </a>
          ))}
        </nav>
      </header>

      <Station id="src" n={1} layer="L6 언어" title="소스 코드" en="source code">
        <p className="why">사람이 쓴 글자들입니다. 컴퓨터에게 이것은 아직 아무 뜻이 없는 문자의 줄일 뿐입니다.</p>
        <pre className="trace-src">
          {t.source.split('\n').map((l, i) =>
            l.trim() === '' && i === t.source.split('\n').length - 1 ? null : (
              <div key={i} className={i + 1 === t.line ? 'hl' : ''}>
                <span className="ln">{i + 1}</span>
                {l || ' '}
              </div>
            ),
          )}
        </pre>
      </Station>

      <Station id="tok" n={2} layer="L6 어휘 분석" title="글자 → 토큰" en="lexical analysis">
        <p className="why">
          어휘 분석기가 글자를 하나씩 읽어 뜻이 있는 조각(토큰)으로 자릅니다. 공백은 버리고, <code className="inline">13</code>처럼 숫자로 된 글자는 수의 값으로 바꿉니다.
          글자 {t.sourceLine.trim().length}개가 토큰 {t.tokens.length}개가 되었습니다.
        </p>
        <TokenLine line={t.sourceLine} tokens={t.tokens} />
      </Station>

      <Station id="ast" n={3} layer="L6 구문 분석" title="토큰 → 구문 트리" en="parsing">
        <p className="why">
          파서가 문법 규칙에 따라 토큰을 나무 모양으로 엮습니다. <code className="inline">+</code>는 두 수를 가지로 가진 이항 연산 마디가 되고, 그 전체가 변수 선언의
          초깃값이 됩니다. 타입(: int)은 다음 단계의 검사기가 붙인 것입니다.
        </p>
        {t.stmt && <AstPicture stmt={t.stmt} />}
      </Station>

      <Station id="sema" n={4} layer="L6 의미 분석" title="이름에 자리를 주기" en="semantic analysis">
        <p className="why">
          검사기는 타입이 맞는지 확인하고, 지역 변수마다 스택 프레임 안의 자리를 정합니다. 함수가 시작될 때 FP(프레임 포인터)가 가리키는 곳 바로 아래가 첫 지역 변수의
          자리입니다.
        </p>
        <div className="kv trace-kv">
          <span>이름</span>
          <span>
            <b>{t.slot?.name}</b> — main 함수의 지역 변수
          </span>
          <span>타입</span>
          <span>{t.slot?.type} (16비트 부호 있는 정수)</span>
          <span>자리</span>
          <span>
            <span className="addr">[FP{t.slot && t.slot.offset < 0 ? t.slot.offset : '+' + t.slot?.offset}]</span> — 프레임 포인터에서 한 워드 아래
          </span>
          <span>식</span>
          <span>
            int + int → int
            {t.stmt?.init?.cv !== undefined && (
              <span className="muted">
                {' '}
                · 검사기는 값이 {t.stmt.init.cv}임을 알지만(상수 접기), 이 추적은 상수 접기를 끄고 빌드해서 CPU가 직접 더합니다
              </span>
            )}
          </span>
        </div>
      </Station>

      <Station id="asm" n={5} layer="L6 → L5 코드 생성" title="구문 트리 → 어셈블리" en="code generation">
        <p className="why">코드 생성기가 나무를 따라 내려가며 Z16 명령을 씁니다. 한 줄이 명령 {t.asm.length}개가 되었습니다.</p>
        <table className="grid trace-asm">
          <tbody>
            {t.asm.map((l, i) => (
              <tr key={i}>
                <td className="muted num">{l.line}</td>
                <td>
                  <b>{l.text.trim()}</b>
                </td>
                <td className="kr small muted">{asmWhy(l.text.trim(), t)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Station>

      <Station id="mc" n={6} layer="L5 어셈블러" title="어셈블리 → 기계어" en="assembly">
        <p className="why">
          어셈블러가 각 명령을 16비트 워드로 바꿉니다. 맨 앞 4비트는 명령의 종류, 그다음 3비트씩은 레지스터 번호, 마지막 6비트는 세부 연산입니다. 수나 주소가
          필요한 명령은 둘째 워드를 하나 더 씁니다.
        </p>
        <div className="mc-list">
          {t.instrs.map((ins) => (
            <div key={ins.addr} className="mc-item">
              <div>
                <span className="addr">{hex4(ins.addr)}</span> <b>{ins.text}</b>{' '}
                <span className="muted num">= {ins.words.map((w) => hex4(w)).join(' ')}</span>
              </div>
              <div className="mc-enc">
                <EncodedWord w={ins.words[0]} />
                {ins.words[1] !== undefined && (
                  <span className="enc-imm">
                    + 둘째 워드 <span className="bits-inline">{bin16(ins.words[1])}</span> = {s16(ins.words[1])}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </Station>

      <Station id="fetch" n={7} layer="L4 CPU" title="인출과 해독" en="fetch · decode">
        <p className="why">
          이제 CPU 차례입니다. 덧셈 명령 <b>{add?.text}</b>가 메모리에서 CPU로 들어오는 과정을 클록마다 기록한 그대로 보입니다. PC(프로그램 카운터)가 가리키는 주소에서
          워드를 읽어 IR(명령 레지스터)에 넣고, 해독기가 비트를 나눠 제어 신호를 만듭니다.
        </p>
        {add && <CycleTable ins={add} />}
        {add && <DecodeBox ins={add} />}
      </Station>

      <Station id="alu" n={8} layer="L2 ALU" title="ALU: 두 수를 더하기" en="arithmetic logic unit">
        <p className="why">
          실행 단계의 클록에서 레지스터 R0의 값과 방금 읽은 둘째 워드(MDR)가 ALU의 두 입력으로 연결되고, 연산 선택 신호가 ADD로 정해집니다. 손으로 하는 덧셈과
          똑같이, 각 자리의 올림이 왼쪽 자리로 넘어갑니다.
        </p>
        {t.alu && <BinaryAdd t={t} />}
      </Station>

      <Station id="adder" n={9} layer="L1 → L0 게이트" title="덧셈기 속: 전가산기 16개와 NAND" en="ripple-carry adder · NAND">
        <p className="why">
          ALU 안의 덧셈기는 전가산기(full adder) 16개를 한 줄로 이은 것입니다. 각 전가산기는 a, b, 아래 자리의 올림(cin)을 받아 합과 올림(cout)을 냅니다. 숫자는 이
          덧셈에서 그 출력이 마지막으로 바뀐 때(게이트 지연 수)입니다. 전가산기를 누르면 그 안의 NAND 15개를 볼 수 있습니다.
        </p>
        {t.alu && <AdderChain t={t} bit={bit} onBit={setBit} />}
        {t.alu && <AdderGates t={t} bit={bit} />}
      </Station>

      <Station id="wb" n={10} layer="L4 CPU" title="되쓰기" en="write-back">
        <p className="why">같은 클록이 끝날 때 ALU의 출력이 R0에 저장되고, 결과에 따라 상태 플래그(Z, C, N, V)도 함께 기록됩니다.</p>
        {add && <WriteBack ins={add} t={t} />}
      </Station>

      <Station id="mem" n={11} layer="L3 메모리" title="메모리에 저장" en="store">
        <p className="why">
          마지막 명령 <b>{t.instrs[t.instrs.length - 1]?.text}</b>가 결과를 result의 자리에 씁니다. 주소 FP − 1도 ALU가 계산합니다: 빼기 대신 −1(1111…1)을 더하는
          2의 보수 덧셈입니다.
        </p>
        <MemoryStore t={t} />
      </Station>

      <Station id="after" n={12} layer="L6 → L7" title="그다음" en="what happens next">
        <p className="why">
          프로그램은 계속 실행되어 print와 print_int가 결과를 글자로 바꿔 직렬 포트와 화면에 씁니다. 이 실행의 실제 출력과 측정값입니다.
        </p>
        <pre className="console-out trace-out">{t.output}</pre>
        <div className="kv trace-kv">
          <span>켜짐 → 이 줄 시작</span>
          <span className="num">
            {t.startInstret.toLocaleString()} 명령 · {t.startCycles.toLocaleString()} 클록 (시작 코드: 스택 준비, 전역 변수 0으로 채우기, main 호출)
          </span>
          <span>이 한 줄</span>
          <span className="num">
            {t.instrs.length} 명령 · {t.instrs.reduce((s, i) => s + i.cycles.length, 0)} 클록
          </span>
          <span>프로그램 전체</span>
          <span className="num">
            {t.totalInstret.toLocaleString()} 명령 · {t.totalCycles.toLocaleString()} 클록 — 8 MHz라면 {((t.totalCycles / 8e6) * 1000).toFixed(2)} ms
          </span>
        </div>
        <div className="toolbar" style={{ marginTop: 14 }}>
          <button className="btn" onClick={() => go('/ide?file=ex:sum.sd')}>
            IDE에서 직접 한 클록씩 실행해 보기 →
          </button>
          <span className="small muted">IDE의 "상수 접기"를 끄면 이 페이지와 같은 기계어가 나옵니다.</span>
        </div>
      </Station>
    </div>
  );
}

function s16(w: number): number {
  return w & 0x8000 ? w - 0x10000 : w;
}

function Station({ id, n, layer, title, en, children }: { id: string; n: number; layer: string; title: string; en: string; children: ReactNode }) {
  return (
    <section className="station" id={'st-' + id}>
      <div className="station-gutter">
        <div className="station-n">{String(n).padStart(2, '0')}</div>
        <div className="station-layer">{layer}</div>
      </div>
      <div className="station-body">
        <h2>
          {title} <span className="station-en">{en}</span>
        </h2>
        {children}
      </div>
    </section>
  );
}

function TokenLine({ line, tokens }: { line: string; tokens: FlagshipTrace['tokens'] }) {
  const indent = line.length - line.trimStart().length;
  const text = line.trim();
  return (
    <div className="tokline">
      <div className="tokline-src">{text}</div>
      <div className="tokline-marks">
        {tokens.map((tk, i) => (
          <div
            key={i}
            className={'tokmark tk-' + tk.kind + (i > 0 && tk.col === tokens[i - 1].col + tokens[i - 1].text.length ? ' low' : '')}
            style={{ left: `${tk.col - 1 - indent}ch`, width: `${Math.max(1, tk.text.length)}ch` }}
          >
            <span className="tokmark-k">{KIND_KO[tk.kind]}</span>
            {tk.kind === 'num' && <span className="tokmark-v">값 {tk.value}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function exprLabel(e: Expr): string {
  switch (e.k) {
    case 'num':
      return String(e.value);
    case 'binary':
      return e.op;
    case 'name':
      return e.name;
    default:
      return e.k;
  }
}

function AstPicture({ stmt }: { stmt: NonNullable<FlagshipTrace['stmt']> }) {
  const init = stmt.init;
  const bin = init && init.k === 'binary' ? init : null;
  const ty = (e: Expr | null | undefined) => (e?.ty ? ': ' + typeStr(e.ty) : '');
  return (
    <svg className="ast-pic" viewBox="0 0 520 230" width="100%" style={{ maxWidth: 520 }} role="img" aria-label="구문 트리">
      <line x1="260" y1="52" x2="260" y2="100" />
      {bin && (
        <>
          <line x1="260" y1="134" x2="140" y2="178" />
          <line x1="260" y1="134" x2="380" y2="178" />
        </>
      )}
      <g transform="translate(160,14)">
        <rect width="200" height="38" />
        <text x="100" y="17">
          변수 선언 let
        </text>
        <text x="100" y="31" className="sub">
          이름 {stmt.name}
        </text>
      </g>
      {init && (
        <g transform="translate(170,100)">
          <rect width="180" height="34" />
          <text x="90" y="15">
            {bin ? '이항 연산' : init.k} {exprLabel(init)}
          </text>
          <text x="90" y="28" className="sub">
            {ty(init)}
          </text>
        </g>
      )}
      {bin &&
        [bin.l, bin.r].map((e, i) => (
          <g key={i} transform={`translate(${i ? 320 : 80},178)`}>
            <rect width="120" height="34" />
            <text x="60" y="15">
              {e.k === 'num' ? '수' : e.k} {exprLabel(e)}
            </text>
            <text x="60" y="28" className="sub">
              {ty(e)}
            </text>
          </g>
        ))}
    </svg>
  );
}

function asmWhy(line: string, t: FlagshipTrace): string {
  const m = line.split(/\s+/)[0].toUpperCase();
  const slot = t.slot ? `[FP${t.slot.offset}]` : '';
  if (m === 'MOV') return '왼쪽 수를 레지스터 R0에 싣습니다';
  if (m === 'ADD') return line.includes('R1') ? '두 레지스터를 더해 R0에 둡니다' : '오른쪽 수는 상수라서 "즉값 더하기" 명령 하나로 더합니다';
  if (m === 'ST') return `결과(R0)를 result의 자리 ${slot}에 씁니다`;
  if (m === 'PUSH' || m === 'POP') return '계산 중간값을 스택에 잠시 맡깁니다';
  return '';
}

const STAGE_KO: Record<string, string> = { F: '인출', D: '해독', E: '실행', M: '메모리', W: '되쓰기', T: '트랩', I: '대기' };

function CycleTable({ ins }: { ins: TraceInstr }) {
  return (
    <table className="grid small cycles trace-cycles">
      <thead>
        <tr>
          <th>클록</th>
          <th>단계</th>
          <th>레지스터 전송 (이 클록에 한 일)</th>
          <th>값</th>
          <th>제어 신호</th>
        </tr>
      </thead>
      <tbody>
        {ins.cycles.map((c, i) => (
          <tr key={i} className={c.stage === 'E' ? 'exec-row' : ''}>
            <td className="num muted">{c.cycle}</td>
            <td>
              <span className={'stage-tag st-' + c.stage}>{c.stage}</span> <span className="small muted">{STAGE_KO[c.stage]}</span>
            </td>
            <td>{c.rtl}</td>
            <td className="num small">
              {c.mem && (
                <div>
                  메모리 [{hex4(c.mem.addr)}] {c.mem.op === 'write' ? '←' : '→'} {hex4(c.mem.val)}
                </div>
              )}
              {c.writes.map((w) => (
                <div key={w.dst}>
                  {w.dst} = {hex4(w.val)}
                </div>
              ))}
            </td>
            <td className="small">
              <div className="chips">
                {c.signals.map((s) => (
                  <span key={s} className="chip">
                    {s}
                  </span>
                ))}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DecodeBox({ ins }: { ins: TraceInstr }) {
  const w = ins.words[0];
  const f = fieldInfo(w);
  return (
    <div className="decode-box">
      <div className="label">해독: IR = {hex4(w)}</div>
      <EncodedWord w={w} />
      <div className="small kr" style={{ marginTop: 6 }}>
        → 종류 <b>{f.major}</b>
        {f.rd ? (
          <>
            {' '}
            · 결과 레지스터 <b>{f.rd}</b>
          </>
        ) : null}{' '}
        · 연산 <b>{f.minor}</b>. 이 비트들이 다음 클록들의 제어 신호(ALU=ADD, LOAD R0 …)를 정합니다.
      </div>
    </div>
  );
}

function BitRow({ v, carries, label, cls }: { v: number; carries?: number; label: ReactNode; cls?: string }) {
  return (
    <div className={'brow ' + (cls ?? '')}>
      {Array.from({ length: 16 }, (_, k) => {
        const i = 15 - k;
        const one = (v >> i) & 1;
        const c = carries !== undefined ? (carries >> i) & 1 : 0;
        return (
          <span key={i} className={'bcell' + (one ? ' one' : '') + (c ? ' carry' : '') + (i % 4 === 0 && i ? ' gap' : '')}>
            {one}
          </span>
        );
      })}
      <span className="blabel">{label}</span>
    </div>
  );
}

function BinaryAdd({ t }: { t: FlagshipTrace }) {
  const { rec, trace } = t.alu!;
  const x = rec.x!.val;
  const y = rec.y!.val;
  // carry INTO each bit (what the hand-written carry row shows)
  let cin = 0;
  trace.bits.forEach((b, i) => (cin |= b.cin << i));
  const fl = rec.aluFlags!;
  return (
    <div className="badd">
      <BitRow v={cin} label="올림" cls="crow" />
      <BitRow v={x} label={`${s16(x)}  ← ${rec.x!.src}`} />
      <BitRow v={y} label={`${s16(y)}  ← ${rec.y!.src} (둘째 워드)`} cls="plus" />
      <BitRow v={rec.z!} label={`${s16(rec.z!)}  → R0`} cls="sum" />
      <div className="small kr muted" style={{ marginTop: 8 }}>
        플래그: Z(0인가)={fl.z} · C(16비트 밖으로 올림)={fl.c} · N(음수인가)={fl.n} · V(부호 넘침)={fl.v} — 연산 {rec.aluName}, 입력 올림 {rec.cin ?? 0}
      </div>
      {fl.v ? (
        <div className="note warn small kr" style={{ marginTop: 8 }}>
          두 양수를 더했는데 맨 왼쪽 비트(부호 비트)가 1이 되었습니다. 16비트 부호 있는 수의 범위(−32768 ~ 32767)를 넘은 것이고, ALU가 V 플래그를 켜서 이를
          알립니다. SEED의 int는 넘침을 검사하지 않으므로 프로그램은 {s16(rec.z!)}을 그대로 출력합니다.
        </div>
      ) : null}
    </div>
  );
}

function AdderChain({ t, bit, onBit }: { t: FlagshipTrace; bit: number; onBit: (b: number) => void }) {
  const { trace } = t.alu!;
  return (
    <div className="fachain">
      {Array.from({ length: 16 }, (_, k) => {
        const i = 15 - k;
        const b = trace.bits[i];
        return (
          <button key={i} className={'fa' + (i === bit ? ' sel' : '')} onClick={() => onBit(i)} title={`자리 ${i}: ${b.a} + ${b.b} + ${b.cin} = 합 ${b.sum}, 올림 ${b.cout}`}>
            <span className="fa-in">
              <i className={b.a ? 'one' : ''}>{b.a}</i>
              <i className={b.b ? 'one' : ''}>{b.b}</i>
            </span>
            <span className="fa-box">
              <span className={'fa-cout' + (b.cout ? ' one' : '')}>{b.cout}</span>
              FA{i}
              <span className={'fa-cin' + (b.cin ? ' one' : '')}>{b.cin}</span>
            </span>
            <span className={'fa-sum' + (b.sum ? ' one' : '')}>{b.sum}</span>
            <span className="fa-t">{b.tCout >= 0 ? `c@${b.tCout}` : '—'}</span>
          </button>
        );
      })}
    </div>
  );
}

const CHIP_KO = (c: string) =>
  c.startsWith('ha1/xor') ? '반가산기1 XOR' : c.startsWith('ha1/and') ? '반가산기1 AND' : c.startsWith('ha2/xor') ? '반가산기2 XOR' : c.startsWith('ha2/and') ? '반가산기2 AND' : c.startsWith('or') ? 'OR' : c;

function AdderGates({ t, bit }: { t: FlagshipTrace; bit: number }) {
  const { gates, topology, outputs, trace } = t.alu!;
  const g = gates[bit];
  const b = trace.bits[bit];
  const changed = g.filter((x) => x.t >= 0).length;
  const story = useMemo(() => {
    if (b.a && b.b) return '두 입력이 모두 1이라, 아래 자리의 올림을 기다리지 않고 바로 올림을 만듭니다 (생성, generate).';
    if (b.a !== b.b) return '입력 하나만 1이라, 아래 자리에서 올림이 와야 올림이 정해집니다 (전달, propagate). 그래서 늦게 안정됩니다.';
    return '두 입력이 모두 0이라 올림을 만들지도 전달하지도 않습니다.';
  }, [b.a, b.b]);
  return (
    <div className="fagates">
      <div className="small kr">
        <b>자리 {bit}</b>: a={b.a}, b={b.b}, cin={b.cin} → 합 {b.sum}, 올림 {b.cout}. {story} 이 전가산기의 NAND 15개 중 {changed}개의 출력이 이 덧셈에서 바뀌었습니다.
      </div>
      <GateGraph
        topology={topology}
        gates={g}
        pins={[
          { name: 'a', value: b.a },
          { name: 'b', value: b.b },
          { name: 'cin', value: b.cin },
        ]}
        outputs={[
          { name: 'sum', gate: outputs.sum },
          { name: 'cout', gate: outputs.cout },
        ]}
        caption={(i) => CHIP_KO(g[i].chip)}
        height={330}
      />
      <div className="small muted kr">
        이 덧셈 하나에 ALU 안의 게이트가 {trace.evaluations.toLocaleString()}번 계산되었고, 입력을 넣은 뒤 {trace.steps} 게이트 지연 만에 회로 전체가 안정되었습니다.
        게이트 위의 t는 출력이 마지막으로 바뀐 때이고, 점(·)은 이번에 바뀌지 않은 게이트입니다. 빨간 선은 1, 회색 선은 0입니다.
      </div>
    </div>
  );
}

function WriteBack({ ins, t }: { ins: TraceInstr; t: FlagshipTrace }) {
  const k = t.alu?.cycle ?? ins.cycles.length - 1;
  const c = ins.cycles[k];
  const names = ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'FP', 'SP'];
  return (
    <div>
      <div className="small" style={{ marginBottom: 6 }}>
        클록 {c.cycle}: <b>{c.rtl}</b>
      </div>
      <table className="grid small num wb-table">
        <thead>
          <tr>
            <th></th>
            {names.map((n) => (
              <th key={n}>{n}</th>
            ))}
            <th>FLAGS</th>
          </tr>
        </thead>
        <tbody>
          {(['before', 'after'] as const).map((when) => (
            <tr key={when}>
              <td className="muted">{when === 'before' ? '전' : '후'}</td>
              {ins[when].r.map((v, i) => (
                <td key={i} className={ins.before.r[i] !== ins.after.r[i] ? 'chg' : ''}>
                  {hex4(v)}
                </td>
              ))}
              <td className={ins.before.flags !== ins.after.flags ? 'chg' : ''}>{flagStr(ins[when].flags)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function flagStr(f: number): string {
  return ['Z', 'C', 'N', 'V'].map((n, i) => (f & (1 << i) ? n : '·')).join('');
}

function MemoryStore({ t }: { t: FlagshipTrace }) {
  const st = t.instrs[t.instrs.length - 1];
  if (!st || !t.store) return null;
  const fp = st.after.r[6];
  const addrCycle = st.cycles.find((c) => c.stage === 'E' && c.aluName === 'ADD');
  const rows = t.stack.words.map((w, i) => ({ ad: (t.stack.addr + i) & 0xffff, w }));
  return (
    <div className="memstore">
      <CycleTable ins={st} />
      {addrCycle && (
        <div className="small kr" style={{ margin: '8px 0' }}>
          주소 계산: FP {hex4(addrCycle.x!.val)} + {hex4(addrCycle.y!.val)} (= −1) = <b>{hex4(addrCycle.z!)}</b>
          {addrCycle.aluFlags?.c ? ' — 16비트 밖으로 넘친 올림(C=1)은 버려집니다' : ''}
        </div>
      )}
      <table className="grid small num memstrip">
        <tbody>
          {rows.map(({ ad, w }) => (
            <tr key={ad} className={ad === t.store!.addr ? 'hl' : ''}>
              <td className="addr">{hex4(ad)}</td>
              <td>{hex4(w)}</td>
              <td className="muted kr">
                {ad === t.store!.addr ? `← result = ${s16(t.store!.val)} (방금 쓴 워드)` : ad === fp ? '← FP가 가리키는 곳 (저장된 옛 FP)' : ad === ((fp + 1) & 0xffff) ? '← 돌아갈 주소' : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
