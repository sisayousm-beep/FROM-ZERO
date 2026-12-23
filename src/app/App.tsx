import { lazy, Suspense, useEffect } from 'react';
import { useRoute } from './router';
import { Home } from './screens/Home';

const Journey = lazy(() => import('./screens/Journey'));
const CircuitLab = lazy(() => import('./screens/CircuitLab'));
const AluBench = lazy(() => import('./screens/AluBench'));
const CpuRoom = lazy(() => import('./screens/CpuRoom'));
const MemoryExplorer = lazy(() => import('./screens/MemoryExplorer'));
const Ide = lazy(() => import('./screens/Ide'));
const Computer = lazy(() => import('./screens/Computer'));
const Trace = lazy(() => import('./screens/Trace'));
const Sources = lazy(() => import('./screens/Sources'));
const AutosaveBanner = lazy(() => import('./journey/AutosaveBanner'));

interface NavItem {
  path: string;
  label: string;
  lvl?: string;
  title: string;
  mode: 'journey' | 'sandbox' | 'explorer';
}

export const NAV: NavItem[] = [
  { path: '/', label: '계층', title: '0과 1에서 응용 프로그램까지: 계층 지도', mode: 'explorer' },
  { path: '/journey', label: '여정', title: 'Journey: 컴퓨터가 태어나는 과정을 차례로 배웁니다', mode: 'journey' },
  { path: '/lab', label: '회로 실험실', lvl: 'L0–3', title: 'Circuit Lab: 게이트를 놓고 연결합니다', mode: 'sandbox' },
  { path: '/alu', label: 'ALU', lvl: 'L2', title: '게이트로 만든 16비트 ALU와 자리올림 전파', mode: 'sandbox' },
  { path: '/cpu', label: 'CPU', lvl: 'L4', title: 'CPU 관측실: 클록마다 마이크로 연산과 신호', mode: 'explorer' },
  { path: '/memory', label: '메모리', lvl: 'L3', title: '메모리 탐색기', mode: 'explorer' },
  { path: '/ide', label: 'IDE', lvl: 'L5–6', title: 'SEED / ZASM 개발 환경과 디버거', mode: 'sandbox' },
  { path: '/computer', label: '컴퓨터', lvl: 'L7–8', title: '가상 컴퓨터: DAWN OS를 켭니다', mode: 'sandbox' },
  { path: '/trace', label: '13 + 7', title: '한 줄의 코드가 전기 신호가 되기까지 (실제 실행 기록)', mode: 'explorer' },
  { path: '/sources', label: '소스', title: '부트 ROM, 커널, 셸, 프로그램, 게임의 소스 코드', mode: 'explorer' },
];

const MODES: { id: NavItem['mode']; label: string; home: string; title: string }[] = [
  { id: 'journey', label: 'Journey', home: '/journey', title: '안내를 따라 배우기' },
  { id: 'sandbox', label: 'Sandbox', home: '/lab', title: '자유롭게 만들기' },
  { id: 'explorer', label: 'Explorer', home: '/', title: '완성된 컴퓨터 속 들여다보기' },
];

function Screen({ path }: { path: string }) {
  const top = '/' + (path.split('/')[1] ?? '');
  switch (top) {
    case '/journey':
      return <Journey />;
    case '/lab':
      return <CircuitLab />;
    case '/alu':
      return <AluBench />;
    case '/cpu':
      return <CpuRoom />;
    case '/memory':
      return <MemoryExplorer />;
    case '/ide':
      return <Ide />;
    case '/computer':
      return <Computer />;
    case '/trace':
      return <Trace />;
    case '/sources':
      return <Sources />;
    default:
      return <Home />;
  }
}

export function App() {
  const route = useRoute();
  const top = '/' + (route.parts[0] ?? '');
  const current = NAV.find((n) => n.path === top) ?? NAV[0];
  useEffect(() => {
    document.title = `${current.label} · FROM ZERO`;
  }, [current]);
  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#/" title="FROM ZERO — The Birth of a Computer">
          <span className="brand-mark" aria-hidden>
            <i />
            <i className="on" />
            <i className="on" />
            <i />
          </span>
          FROM ZERO
        </a>
        <nav className="nav">
          {NAV.map((n) => (
            <a key={n.path} href={'#' + n.path} className={n.path === current.path ? 'active' : ''} title={n.title}>
              {n.label}
              {n.lvl && <span className="lvl">{n.lvl}</span>}
            </a>
          ))}
        </nav>
        <div className="modes" title="세 가지 방식, 하나의 엔진">
          <div className="seg">
            {MODES.map((m) => (
              <button key={m.id} className={current.mode === m.id ? 'on' : ''} title={m.title} onClick={() => (location.hash = '#' + m.home)}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </header>
      <Suspense fallback={null}>
        <AutosaveBanner />
      </Suspense>
      <main className="page" id="page">
        <Suspense fallback={<div className="page-inner muted">불러오는 중…</div>}>
          <Screen path={route.path} />
        </Suspense>
      </main>
    </div>
  );
}
