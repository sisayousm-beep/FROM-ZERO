/**
 * 홈: 계층 지도.
 *
 * L0(비트)부터 L8(응용·게임)까지를 분해도처럼 쌓아 그린다. 층을 고르면 그 층이 무엇이고 아래 층으로
 * 어떻게 만들어지는지, 그리고 그 층의 실제 엔진으로 돌아가는 작은 시연이 나온다(시연은 따로 불러온다:
 * 게이트 시뮬레이터, CPU, 어셈블러, 컴파일러는 이 첫 화면을 열 때 필요하지 않다).
 */
import { lazy, Suspense, useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useRoute } from '../router';

const LayerDemo = lazy(() => import('./home/LayerDemos'));
const SelfCheck = lazy(() => import('./home/SelfCheck'));

interface Layer {
  code: string;
  name: string;
  en: string;
  /** 쌓기 그림 옆의 한 줄. */
  line: string;
  /** 무엇인가. */
  what: string;
  /** 아래 층으로 어떻게 만드나. */
  how: string;
  links: { href: string; label: string }[];
}

export const LAYERS: Layer[] = [
  {
    code: 'L0',
    name: '비트',
    en: 'bit',
    line: '0 또는 1',
    what: '컴퓨터가 다루는 모든 것은 0과 1의 묶음입니다. Z16 컴퓨터는 비트 16개를 한 낱말(word)로 묶어 읽고 씁니다. 메모리에는 이런 낱말이 65,536개 있습니다.',
    how: '같은 16비트를 숫자로도, 글자로도, 명령으로도, 화면의 색으로도 읽을 수 있습니다. 메모리는 어느 뜻인지 적어 두지 않습니다. 그 낱말을 가져가는 쪽이 뜻을 정합니다.',
    links: [
      { href: '#/memory', label: '메모리 탐색기에서 실제 낱말 보기' },
      { href: '#/journey/0', label: '여정 0장: 비트' },
    ],
  },
  {
    code: 'L1',
    name: '논리 게이트',
    en: 'logic gate',
    line: 'NAND 하나로 모든 논리를',
    what: 'NAND 게이트는 두 입력이 모두 1일 때만 0을 내고, 나머지는 1을 냅니다. 이 컴퓨터의 ALU, 레지스터, 메모리 회로는 모두 이 NAND 하나만으로 짓습니다.',
    how: 'NAND의 두 입력을 묶으면 NOT, NAND 뒤에 NOT을 붙이면 AND. 이런 식으로 OR, XOR, 멀티플렉서까지 NAND만으로 만듭니다. 아래 표의 NAND 개수는 회로를 실제로 만들어 센 값입니다.',
    links: [
      { href: '#/lab', label: '회로 실험실에서 직접 배선하기' },
      { href: '#/journey/1', label: '여정 1장: 게이트' },
    ],
  },
  {
    code: 'L2',
    name: '조합 논리 · ALU',
    en: 'combinational logic · ALU',
    line: '게이트를 엮어 더하고 비교한다',
    what: 'ALU(산술 논리 장치)는 CPU의 계산기입니다. 덧셈, 뺄셈, AND·OR·XOR, 시프트를 하고 결과가 0인지(Z), 자리올림이 났는지(C), 음수인지(N), 넘쳤는지(V)를 플래그로 알려 줍니다.',
    how: '반가산기 → 전가산기 → 전가산기 16개를 이은 덧셈기. 자리올림이 아래 자리에서 위 자리로 차례로 전해지므로 시간이 걸립니다. 여기에 논리·시프트 회로와 결과를 고르는 멀티플렉서를 붙이면 ALU가 됩니다.',
    links: [
      { href: '#/alu', label: 'ALU 벤치: 게이트 지연 하나하나 보기' },
      { href: '#/journey/2', label: '여정 2장: 덧셈기와 ALU' },
    ],
  },
  {
    code: 'L3',
    name: '순차 논리 · 메모리',
    en: 'sequential logic · memory',
    line: '되먹임으로 기억한다',
    what: '게이트의 출력을 다시 입력으로 돌리면 값을 붙잡아 둘 수 있습니다(래치). 클록 신호가 0에서 1로 오르는 순간에만 새 값을 받는 회로가 플립플롭입니다.',
    how: '플립플롭 16개 = 16비트 레지스터. 레지스터 여러 개에 주소를 붙여 하나를 골라 읽고 쓰게 하면 메모리(RAM)입니다. CPU의 레지스터와 프로그램 카운터(PC)도 이렇게 만듭니다.',
    links: [
      { href: '#/lab', label: '회로 실험실: 래치와 플립플롭' },
      { href: '#/journey/3', label: '여정 3장: 기억하는 회로' },
    ],
  },
  {
    code: 'L4',
    name: 'CPU',
    en: 'central processing unit',
    line: '클록마다 제어 장치가 신호를 켠다',
    what: 'CPU는 메모리에서 명령을 하나 가져와(fetch) 풀이하고(decode) 실행하기(execute)를 끝없이 되풀이합니다. 클록 한 번마다 레지스터 하나가 값을 버스에 싣고, ALU가 계산하고, 결과가 다른 레지스터에 들어갑니다.',
    how: '레지스터와 ALU를 버스로 잇고, 제어 장치(마이크로코드)가 클록마다 어느 신호를 켤지 정합니다. 정밀 모드의 ALU 계산은 NAND 게이트 시뮬레이션으로 합니다. 레지스터와 메모리의 값은 속도를 위해 배열에 둡니다.',
    links: [
      { href: '#/cpu', label: 'CPU 관측실: 데이터 경로와 신호' },
      { href: '#/journey/4', label: '여정 4장: CPU' },
    ],
  },
  {
    code: 'L5',
    name: '명령어 집합 · 어셈블러',
    en: 'instruction set · assembler',
    line: '명령은 16비트 숫자다',
    what: 'Z16의 명령은 16비트 낱말 하나(값이 따라오면 하나 더)입니다. 위 4비트가 명령의 종류, 다음 3비트씩이 레지스터 두 개, 아래 6비트가 세부 연산입니다.',
    how: '어셈블러는 "ADD R0, R1" 같은 글을 이 숫자로 바꾸고, 이름표(label)를 주소로 바꿉니다. 역어셈블러는 거꾸로 숫자를 글로 되돌립니다.',
    links: [
      { href: '#/ide?file=ex:count.asm', label: 'IDE에서 어셈블리 프로그램 실행' },
      { href: '#/journey/5', label: '여정 5장: 명령어와 어셈블리' },
    ],
  },
  {
    code: 'L6',
    name: '고급 언어 · 컴파일러',
    en: 'high-level language · compiler',
    line: 'SEED를 어셈블리로 옮긴다',
    what: 'SEED는 이 컴퓨터를 위해 만든 언어입니다. 변수, 함수, 조건문, 반복문, 포인터, 구조체가 있습니다. 커널, 셸, 앱, 게임을 모두 SEED로 썼습니다.',
    how: '컴파일러는 글자를 토큰으로 자르고(어휘 분석), 구문 트리를 만들고(구문 분석), 타입과 이름을 검사하고(의미 분석), 어셈블리를 냅니다. 그다음은 어셈블러가 기계어로 바꿉니다.',
    links: [
      { href: '#/trace', label: '13 + 7: 한 줄이 전기 신호가 되기까지' },
      { href: '#/ide?file=ex:sum.sd', label: 'IDE에서 단계마다 보기' },
      { href: '#/journey/6', label: '여정 6장: 언어와 컴파일러' },
    ],
  },
  {
    code: 'L7',
    name: '운영체제',
    en: 'operating system',
    line: '부팅, 셸, 파일, 프로그램 실행',
    what: '전원을 켜면 CPU는 0번지의 부트 ROM부터 실행합니다. 부트 ROM은 디스크에서 DAWN 커널을 읽어 0410번지에 싣고, 커널이 파일 시스템과 장치를 준비한 뒤 첫 프로그램으로 셸을 띄웁니다.',
    how: '커널은 SEED로 쓴 프로그램입니다. 프로그램은 시스템 호출(SYS 명령)로 커널에 파일 읽기, 화면 출력, 키보드 입력을 부탁합니다. 사용자 모드의 프로그램은 커널 메모리를 건드릴 수 없습니다.',
    links: [
      { href: '#/computer', label: '가상 컴퓨터 켜기' },
      { href: '#/memory', label: '메모리 지도로 보기' },
      { href: '#/journey/7', label: '여정 7장: 운영체제' },
    ],
  },
  {
    code: 'L8',
    name: '응용 프로그램 · 게임',
    en: 'applications · games',
    line: '같은 기계 위의 프로그램들',
    what: '계산기, 글 편집기, 수학 프로그램, 그리고 게임 두 개(실시간 뱀 장르 게임 서펀트, 벽돌 깨기 장르 게임 브릭스)가 있습니다.',
    how: '모두 SEED로 써서 컴파일러가 기계어로 바꾸고, 커널이 디스크에서 읽어 6000번지에 실은 뒤, CPU가 한 명령씩 실행합니다. 자바스크립트로 따로 만든 게임이 아닙니다.',
    links: [
      { href: '#/sources', label: '게임과 운영체제의 소스 코드' },
      { href: '#/computer', label: '컴퓨터에서 실행하기' },
      { href: '#/journey/8', label: '여정 8장: 프로그램과 게임' },
    ],
  },
];

const MODES = [
  {
    id: 'Journey',
    ko: '배우기',
    href: '#/journey',
    text: '0장(비트)부터 8장(게임)까지 차례로. 장마다 직접 만들어 보고, 기계가 결과를 확인해 줍니다.',
  },
  {
    id: 'Sandbox',
    ko: '만들기',
    href: '#/lab',
    text: '회로 실험실에서 게이트를 배선하고, IDE에서 SEED·어셈블리를 써서 실행하고, 가상 컴퓨터에 설치합니다.',
  },
  {
    id: 'Explorer',
    ko: '들여다보기',
    href: '#/cpu',
    text: '완성된 컴퓨터의 속: 클록마다의 CPU, 메모리 지도, 13 + 7의 전체 실행 기록, 운영체제 소스.',
  },
];

export function Home() {
  const route = useRoute();
  const q = Number(route.query.layer);
  const [sel, setSel] = useState(Number.isInteger(q) && q >= 0 && q <= 8 ? q : 0);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    if (Number.isInteger(q) && q >= 0 && q <= 8) setSel(q);
  }, [q]);

  const pick = (i: number) => {
    setSel(i);
    history.replaceState(null, '', '#/?layer=' + i);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowUp') pick(Math.min(8, sel + 1));
    else if (e.key === 'ArrowDown') pick(Math.max(0, sel - 1));
    else return;
    e.preventDefault();
  };
  const L = LAYERS[sel];

  return (
    <div className="home page-inner">
      <header className="home-hero">
        <div className="small muted">FROM ZERO · The Birth of a Computer</div>
        <h1>
          한 개의 비트에서
          <br />
          하나의 세계까지
        </h1>
        <p className="home-en">From a single bit to an entire world.</p>
        <p className="lede kr home-lede">
          이 페이지 안에는 NAND 게이트에서 시작해 ALU, CPU, 어셈블러, 컴파일러, 운영체제, 게임까지 차례로 쌓아 올린 컴퓨터가 있습니다. 위 층은 아래 층을
          통해서만 움직입니다. 게임 화면의 점 하나도 CPU 명령이 메모리에 써서 그린 것입니다.
        </p>
      </header>

      <section className="home-stack">
        <div className="home-stack-fig" tabIndex={0} onKeyDown={onKey} aria-label="계층 쌓기 그림. 위아래 화살표로 층을 고릅니다.">
          <StackFigure sel={sel} hover={hover} onPick={pick} onHover={setHover} />
          <div className="small muted kr home-stack-hint">층을 누르거나 ↑ ↓ 키로 고르세요</div>
        </div>
        <article className="home-layer" aria-live="polite">
          <div className="home-layer-head">
            <span className="home-code">{L.code}</span>
            <div>
              <h2 className="kr">{L.name}</h2>
              <div className="small muted">{L.en}</div>
            </div>
          </div>
          <p className="kr home-p">{L.what}</p>
          <p className="kr home-p home-how">
            <span className="label">아래 층으로 만드는 법</span>
            <br />
            {L.how}
          </p>
          <div className="home-demo">
            <div className="label">직접 해 보기 · 이 층의 실제 엔진으로 계산합니다</div>
            <Suspense fallback={<div className="small muted">시연을 불러오는 중…</div>}>
              <LayerDemo layer={sel} />
            </Suspense>
          </div>
          <div className="home-links">
            {L.links.map((k) => (
              <a key={k.href + k.label} href={k.href} className="kr">
                {k.label} →
              </a>
            ))}
          </div>
        </article>
      </section>

      <section className="home-modes">
        <div className="label">세 가지 방식, 하나의 엔진</div>
        <div className="home-modes-row">
          {MODES.map((m) => (
            <a key={m.id} href={m.href} className="home-mode">
              <span className="home-mode-id">
                {m.id} <span className="kr">{m.ko}</span>
              </span>
              <span className="kr small">{m.text}</span>
            </a>
          ))}
        </div>
      </section>

      <section className="home-check">
        <Suspense fallback={null}>
          <SelfCheck />
        </Suspense>
      </section>
    </div>
  );
}

// ───────────────────────────── 쌓기 그림 ─────────────────────────────

const A = 116; // 윗면 마름모의 가로 반지름
const B = 32; // 세로 반지름 (낮은 각도에서 본 판: 위층이 아래층 윗면의 뒤쪽 끝만 가린다)
const T = 10; // 판 두께
const GAP = 58; // 층 간격
const CX = 140;
const BASE = 8 * GAP + B + 14; // L0 윗면 중심의 y

/** 판 윗면의 (u, v) ∈ [0,100]² 좌표를 화면으로 보내는 변환: 왼쪽 꼭짓점이 (0,0), 위가 (100,0), 아래가 (0,100). */
const faceMatrix = (cx: number, cy: number) => `matrix(${A / 100} ${-B / 100} ${A / 100} ${B / 100} ${cx - A} ${cy})`;

function StackFigure({ sel, hover, onPick, onHover }: { sel: number; hover: number | null; onPick: (i: number) => void; onHover: (i: number | null) => void }) {
  const plates = LAYERS.map((L, i) => {
    const on = i === sel;
    const hv = i === hover;
    const cx = CX + (on ? -16 : 0);
    const cy = BASE - i * GAP;
    const top = `M${cx - A} ${cy} L${cx} ${cy - B} L${cx + A} ${cy} L${cx} ${cy + B} Z`;
    const left = `M${cx - A} ${cy} L${cx} ${cy + B} L${cx} ${cy + B + T} L${cx - A} ${cy + T} Z`;
    const right = `M${cx} ${cy + B} L${cx + A} ${cy} L${cx + A} ${cy + T} L${cx} ${cy + B + T} Z`;
    const lx = CX + A + 26;
    return (
      <g
        key={L.code}
        className={'plate' + (on ? ' on' : '') + (hv ? ' hv' : '')}
        onClick={() => onPick(i)}
        onMouseEnter={() => onHover(i)}
        onMouseLeave={() => onHover(null)}
        role="button"
        aria-label={`${L.code} ${L.name}`}
        aria-pressed={on}
      >
        <path d={left} className="pl-side l" />
        <path d={right} className="pl-side r" />
        <path d={top} className="pl-top" />
        <g transform={faceMatrix(cx, cy)} className="pl-motif">
          <Motif i={i} />
        </g>
        <line x1={cx + A} y1={cy} x2={lx - 4} y2={cy} className="pl-lead" />
        <text x={lx} y={cy - 2} className="pl-code">
          {L.code}
        </text>
        <text x={lx + 30} y={cy - 2} className="pl-name">
          {L.name}
        </text>
        <text x={lx + 30} y={cy + 14} className="pl-line">
          {L.line}
        </text>
      </g>
    );
  });
  // 위에서 내려다보므로 위층이 앞에 있다: 아래(L0)부터 차례로 그린다
  return (
    <svg className="stack-svg" viewBox={`0 0 520 ${BASE + B + T + 10}`} role="img" aria-label="L0부터 L8까지의 계층">
      <line x1={CX} y1={BASE - 8 * GAP - B} x2={CX} y2={BASE + B} className="pl-axis" />
      {plates}
    </svg>
  );
}

/** 판 윗면에 새긴 그림(100×100 좌표, 판의 평면에 그려짐). */
function Motif({ i }: { i: number }) {
  const s = { vectorEffect: 'non-scaling-stroke' as const };
  switch (i) {
    case 0: {
      const bits = [0, 1, 0, 0, 0, 0, 0, 1];
      return (
        <g>
          {bits.map((b, k) => (
            <rect key={k} x={14 + k * 9.5} y={40} width={7} height={20} className={b ? 'm-fill' : 'm-line'} style={s} />
          ))}
        </g>
      );
    }
    case 1:
      return (
        <g className="m-line" style={s}>
          <path d="M34 30 L52 30 A20 20 0 0 1 52 70 L34 70 Z" style={s} />
          <circle cx={76} cy={50} r={4} style={s} />
          <path d="M18 40 L34 40 M18 60 L34 60 M80 50 L92 50" style={s} />
        </g>
      );
    case 2:
      return (
        <g className="m-line" style={s}>
          <path d="M26 22 L74 36 L74 64 L26 78 L26 56 L34 50 L26 44 Z" style={s} />
          <path d="M12 33 L26 33 M12 67 L26 67 M74 50 L90 50" style={s} />
        </g>
      );
    case 3:
      return (
        <g>
          {Array.from({ length: 12 }, (_, k) => (
            <rect key={k} x={18 + (k % 4) * 17} y={26 + Math.floor(k / 4) * 17} width={13} height={13} className={k === 5 ? 'm-fill' : 'm-line'} style={s} />
          ))}
        </g>
      );
    case 4:
      return (
        <g className="m-line" style={s}>
          <rect x={30} y={30} width={40} height={40} style={s} />
          {[36, 44, 52, 60].map((p) => (
            <path key={p} d={`M${p} 30 L${p} 22 M${p} 70 L${p} 78 M30 ${p} L22 ${p} M70 ${p} L78 ${p}`} style={s} />
          ))}
        </g>
      );
    case 5: {
      // ADD R0, R1 = 0001 000 001 000001: 종류 4비트 | rd 3 | rs 3 | 세부 6
      const bits = '0001000001000001';
      const gapAt = [4, 7, 10];
      let u = 8;
      const cells: ReactNode[] = [];
      for (let k = 0; k < 16; k++) {
        if (gapAt.includes(k)) u += 3;
        cells.push(<rect key={k} x={u} y={42} width={3.6} height={16} className={bits[k] === '1' ? 'm-fill' : 'm-line'} style={s} />);
        u += 4.6;
      }
      return <g>{cells}</g>;
    }
    case 6:
      // 구문 트리
      return (
        <g className="m-line" style={s}>
          <path d="M50 26 L30 52 M50 26 L70 52 M70 52 L58 78 M70 52 L82 78" style={s} />
          {[
            [50, 26],
            [30, 52],
            [70, 52],
            [58, 78],
            [82, 78],
          ].map(([x, y]) => (
            <circle key={x + '-' + y} cx={x} cy={y} r={4.5} className="m-node" style={s} />
          ))}
        </g>
      );
    case 7:
      return (
        <g>
          <rect x={18} y={24} width={64} height={52} className="m-line" style={s} />
          <path d="M18 34 L82 34 M24 48 L44 48 M24 60 L36 60" className="m-line" style={s} />
          <rect x={39} y={55} width={6} height={9} className="m-fill" style={s} />
        </g>
      );
    default:
      return (
        <g>
          <path d="M16 68 L34 68 L34 52 L56 52 L56 38" className="m-snake" style={s} />
          {[0, 1, 2, 3].map((k) => (
            <rect key={k} x={60 + (k % 2) * 13} y={60 + Math.floor(k / 2) * 9} width={11} height={7} className="m-fill" style={s} />
          ))}
        </g>
      );
  }
}
