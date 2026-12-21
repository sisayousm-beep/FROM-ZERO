/**
 * 메모리 탐색기 (L3 · memory explorer).
 *
 * 켜져 있는 가상 컴퓨터(컴퓨터 화면의 그 기계, 웹 워커 안에서 돈다)의 메모리 65,536 낱말을
 * 스냅숏으로 통째로 읽어 온다. 영역 경계(부트 ROM, 커널, 프로그램, 힙, 스택, 화면)는
 * memMap.ts가 커널 변수와 스택 포인터로 계산한다. 칸마다 마지막으로 쓴 때는 기계가 store()에서
 * 남기는 기록(writeStamp = 그 명령의 번호)이다. 값을 고치면 poke 요청으로 실제 기계의 메모리에 쓴다.
 * 이 화면이 보여 주는 값은 모두 기계에서 읽어 온 것이고, 여기서 따로 계산해 지어낸 값은 없다.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { disassembleOne } from '../../core/asm/disassembler';
import { classify, MEM, SCREEN, VEC_NAMES } from '../../core/isa/isa';
import { DEFAULT_PALETTE } from '../../core/machine/devices';
import { Bits } from '../components/ui';
import { VirtualList } from '../components/VirtualList';
import { bin16, chr, hex4, s16 } from '../lib/format';
import { memoryRegions, parseAddress, parseValue, pixels, printable, regionAt, runtimeSymbolNote, searchMemory, SymbolIndex, textCell, type Region } from '../lib/memMap';
import { rgb12css } from '../lib/screen';
import { useVmStarted, vm } from '../lib/vm';
import { useRoute } from '../router';
import type { SnapshotData } from '../worker/protocol';

type Fmt = 'hex' | 'dec' | 'sdec' | 'bin';
const FMTS: [Fmt, string, string][] = [
  ['hex', '16진', '16진수 (hexadecimal): 네 자리가 16비트 한 낱말'],
  ['dec', '10진', '부호 없는 10진수: 0 … 65535'],
  ['sdec', '±10진', '부호 있는 10진수 (2의 보수): −32768 … 32767'],
  ['bin', '2진', '2진수: 낱말 하나 = 비트 16개'],
];
type Follow = 'none' | 'pc' | 'sp';
const ROW_H = 20;
const INTERVAL_MS = 700;

/** 마지막으로 쓴 뒤 지난 명령 수(쓴 기록이 없으면 −1). 기록은 32비트라서 한 바퀴 돌 수 있다. */
function ageOf(stamp: number, instret: number): number {
  return stamp === 0 ? -1 : (instret + 1 - stamp) >>> 0;
}

function cellText(w: number, fmt: Fmt): string {
  switch (fmt) {
    case 'hex':
      return hex4(w);
    case 'dec':
      return String(w).padStart(5, ' ');
    case 'sdec':
      return String(s16(w)).padStart(6, ' ');
    case 'bin': {
      const b = bin16(w);
      return `${b.slice(0, 4)} ${b.slice(4, 8)} ${b.slice(8, 12)} ${b.slice(12)}`;
    }
  }
}

/** "/bin/sh" → "sh" (시스템 프로그램만 기호 표가 있다). */
/** 주소가 속한 이미지: 소스 화면(#/sources?image=&sym=)에 넘길 이름. 실행 중인 프로그램이 없으면 사용자 영역은 없음. */
function imageOf(a: number, snap: SnapshotData): string | null {
  if (a < MEM.ROM_END) return 'rom';
  if (a >= MEM.KERNEL_START && a < MEM.USER_START) return 'kernel';
  if (a >= MEM.USER_START && a < MEM.FB_START) return progKey(snap.kernel.prog) || null;
  return null;
}

function progKey(path: string): string {
  const m = /^\/bin\/([^/]+)$/.exec(path);
  return m ? m[1] : '';
}

/** v가 CALL 바로 다음 주소인가(그러면 스택에 쌓인 그 값은 돌아갈 주소일 가능성이 크다). */
function afterCall(mem: Uint16Array, v: number): boolean {
  if (v < 2 || v >= MEM.FB_START) return false;
  return classify(mem[v - 2]) === 'call' || classify(mem[v - 1]) === 'callr';
}

/** 기계의 메모리를 주기적으로 통째로 읽는다. 바로 앞 스냅숏도 함께 준다(바뀐 칸 표시용). */
function useSnapshots(intervalMs: number, auto: boolean) {
  const [state, setState] = useState<{ cur: SnapshotData | null; prev: SnapshotData | null; n: number }>({ cur: null, prev: null, n: 0 });
  const busy = useRef(false);
  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const s = await vm.snapshot();
      setState((o) => ({ cur: s, prev: o.cur, n: o.n + 1 }));
    } catch {
      /* 아직 준비 중 */
    } finally {
      busy.current = false;
    }
  }, []);
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const tick = async () => {
      await refresh();
      if (alive && auto) timer = window.setTimeout(tick, intervalMs);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [auto, intervalMs, refresh]);
  return { ...state, refresh };
}

function useHeight<T extends Element>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [h, setH] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.getBoundingClientRect().height));
    ro.observe(el);
    setH(el.getBoundingClientRect().height);
    return () => ro.disconnect();
  }, []);
  return [ref, h];
}

export default function MemoryExplorer() {
  const st = useVmStarted();
  const ready = st.ready;
  const [auto, setAuto] = useState(true);
  const { cur: snap, prev, n: snapNo, refresh } = useSnapshots(INTERVAL_MS, auto);

  // 이 화면으로 곧장 들어와도 비어 있는 메모리가 아니라 돌아가는 기계를 보도록 (페이지당 한 번)
  useEffect(() => {
    if (ready && snap) vm.autoPowerOn(snap.powered);
  }, [ready, snap]);

  const progPath = snap?.kernel.prog ?? '';
  const key = progKey(progPath);
  const syms = useMemo(() => {
    if (!ready) return null;
    const progList = key ? ready.programSymbols[key] : undefined;
    return new SymbolIndex([
      { syms: ready.bootRomSymbols, lo: MEM.ROM_START, hi: MEM.ROM_END },
      { syms: ready.kernelSymbols, lo: MEM.KERNEL_START, hi: MEM.USER_START },
      ...(progList ? [{ syms: progList, lo: MEM.USER_START, hi: MEM.FB_START }] : []),
    ]);
  }, [ready, key]);
  const kernelSyms = useMemo(() => new Map(ready?.kernelSymbols ?? []), [ready]);
  const progSyms = useMemo(() => {
    const list = key && ready ? ready.programSymbols[key] : undefined;
    return list ? new Map(list) : null;
  }, [ready, key]);
  const regions = useMemo(
    () => (snap ? memoryRegions({ mem: snap.mem, usp: snap.regs.usp, ksp: snap.regs.ksp, kernelSyms, progSyms, progName: progPath }) : []),
    [snap, kernelSyms, progSyms, progPath],
  );

  // 지난 스냅숏 뒤로 쓴 칸(같은 값을 다시 쓴 것 포함)과 값이 바뀐 칸
  const activity = useMemo(() => {
    if (!snap || !prev) return null;
    const span = (snap.instret - prev.instret) >>> 0;
    const blocks = new Uint16Array(256);
    let wrote = 0;
    let changed = 0;
    const { mem, stamps, instret } = snap;
    for (let a = 0; a < 0x10000; a++) {
      const s = stamps[a];
      if (s === 0) continue;
      const age = (instret + 1 - s) >>> 0;
      if (age <= span) {
        wrote++;
        blocks[a >> 8]++;
        if (mem[a] !== prev.mem[a]) changed++;
      }
    }
    // 쓴 기록 없이 바뀐 칸(전원을 다시 켠 경우 등)도 센다
    if (snap.instret < prev.instret) changed = -1;
    return { span, blocks, wrote, changed };
  }, [snap, prev]);

  const [fmt, setFmt] = useState<Fmt>('hex');
  const perRow = fmt === 'bin' ? 4 : 8;
  const [sel, setSel] = useState<number>(MEM.ROM_START);
  const [scrollReq, setScrollReq] = useState({ addr: 0, n: 0 });
  const [follow, setFollow] = useState<Follow>('none');
  const [view, setView] = useState({ start: 0, end: 0 });

  const reveal = useCallback((a: number) => setScrollReq((r) => ({ addr: a, n: r.n + 1 })), []);
  const go = useCallback(
    (a: number) => {
      a = Math.max(0, Math.min(0xffff, a));
      setSel(a);
      setFollow('none');
      reveal(a);
    },
    [reveal],
  );

  // 다른 화면에서 #/memory?addr=1234 로 들어오면 그 주소를 연다 (16진수)
  const route = useRoute();
  const addrQ = route.query.addr;
  useEffect(() => {
    if (!addrQ) return;
    const a = parseInt(addrQ, 16);
    if (Number.isFinite(a) && a >= 0 && a <= 0xffff) go(a);
  }, [addrQ, go]);

  const pc = snap ? snap.regs.pc : -1;
  const sp = snap ? snap.regs.r[7] : -1;
  useEffect(() => {
    if (follow === 'none' || !snap) return;
    const a = follow === 'pc' ? snap.regs.pc : snap.regs.r[7];
    setSel(a);
    reveal(a);
  }, [follow, snap, reveal]);

  const onView = useCallback((f: number, l: number) => setView({ start: f * perRow, end: l * perRow }), [perRow]);

  // ── 찾기 ──
  const [q, setQ] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [hitNo, setHitNo] = useState(0);
  const found = useMemo(() => (snap && searchQ ? searchMemory(snap.mem, searchQ) : null), [snap, searchQ]);
  const hitMask = useMemo(() => {
    if (!found) return null;
    const m = new Uint8Array(0x10000);
    for (const h of found.hits) for (let j = 0; j < found.pattern.length; j++) m[(h + j) & 0xffff] = 1;
    return m;
  }, [found]);
  const doSearch = () => {
    const t = q.trim();
    setSearchQ(t);
    setHitNo(0);
    const r = snap && t ? searchMemory(snap.mem, t) : null;
    if (r && r.hits.length) go(r.hits[0]);
  };
  const stepHit = (d: number) => {
    if (!found || !found.hits.length) return;
    const n = (((hitNo + d) % found.hits.length) + found.hits.length) % found.hits.length;
    setHitNo(n);
    go(found.hits[n]);
  };

  // ── 주소로 가기 ──
  const [gotoText, setGotoText] = useState('');
  const [gotoErr, setGotoErr] = useState(false);
  const doGoto = () => {
    const t = gotoText.trim();
    const a = syms?.byName.get(t) ?? parseAddress(t, syms ?? undefined);
    if (a === null || a === undefined) {
      setGotoErr(true);
      return;
    }
    setGotoErr(false);
    go(a);
  };
  const symNames = useMemo(() => (syms ? [...syms.byName.keys()].sort() : []), [syms]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -perRow,
      ArrowDown: perRow,
      PageUp: -perRow * 16,
      PageDown: perRow * 16,
    };
    const d = steps[e.key];
    if (d === undefined) return;
    e.preventDefault();
    go(sel + d);
  };
  const onCellClick = (e: MouseEvent<HTMLDivElement>) => {
    const t = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null;
    if (!t) return;
    setSel(Number(t.dataset.a));
    setFollow('none');
  };

  const setFormat = (f: Fmt) => {
    setFmt(f);
    reveal(sel);
  };

  if (!snap || !ready || !syms) {
    return (
      <div className="mem page-wide">
        <Head />
        <div className="mem-wait kr">
          <p>가상 컴퓨터를 준비하는 중입니다. 시스템(커널, 셸, 앱)을 소스에서 컴파일하고 디스크를 엽니다.</p>
          <pre className="small muted">{st.progress.slice(-6).join('\n') || '…'}</pre>
          {st.fatal && <p className="err">{st.fatal}</p>}
        </div>
      </div>
    );
  }

  const mem = snap.mem;
  const span = activity ? activity.span : -1;
  const curRegion = regionAt(regions, sel);
  const rows = 0x10000 / perRow;

  const renderRow = (i: number): ReactNode => {
    const a0 = i * perRow;
    const reg = regionAt(regions, a0);
    const inText = a0 >= MEM.TEXT_START && a0 < MEM.TEXT_START + MEM.TEXT_WORDS;
    const cells: ReactNode[] = [];
    let asc = '';
    for (let j = 0; j < perRow; j++) {
      const a = a0 + j;
      const w = mem[a];
      let cls = 'mc';
      if (w === 0) cls += ' z';
      if (prev && prev.mem[a] !== w) cls += ' chg';
      else if (span >= 0 && snap.stamps[a] && ageOf(snap.stamps[a], snap.instret) <= span) cls += ' wr';
      if (hitMask && hitMask[a]) cls += ' hit';
      if (a === pc) cls += ' pc';
      if (a === sp) cls += ' sp';
      if (a === sel) cls += ' sel';
      if (syms.byAddr.has(a)) cls += ' sym';
      cells.push(
        <span key={j} className={cls} data-a={a}>
          {cellText(w, fmt)}
        </span>,
      );
      asc += inText ? chr(w) : printable(w);
    }
    const names = syms.inRange(a0, a0 + perRow);
    return (
      <div className="mrow" key={i}>
        <span className={'mgut rk-' + (reg?.kind ?? 'free')} title={reg?.name} />
        <span className="ma">{hex4(a0)}</span>
        <span className="mcs">{cells}</span>
        <span className="masc" style={{ width: perRow + 'ch' }}>
          {asc}
        </span>
        <span className="msym" title={names.map((n) => `${hex4(n.addr)} ${n.name}`).join('\n')}>
          {names.map((n) => n.name).join(' ')}
        </span>
      </div>
    );
  };

  const status = snap.powered ? (snap.regs.state === 'halted' ? '멈춤 (HALT)' : snap.regs.state === 'waiting' ? '켜짐 · 입력 기다림 (WAIT)' : '켜짐 · 실행 중') : '꺼짐';

  return (
    <div className="mem page-wide">
      <Head />

      <div className="mem-bar">
        <span className={'led ' + (snap.powered ? (snap.regs.state === 'halted' ? 'halt' : snap.regs.state === 'waiting' ? 'wait' : 'run') : '')} />
        <span className="kr">{status}</span>
        {!snap.powered && (
          <button
            className="btn primary small"
            onClick={() => {
              vm.send({ type: 'power', on: true });
              window.setTimeout(() => void refresh(), 400);
            }}
          >
            전원 켜기
          </button>
        )}
        <span className="sep" />
        <span className="num">
          명령 <b>{snap.instret.toLocaleString()}</b>개 실행한 시점
        </span>
        <span className="sep" />
        <span className="kr">
          실행 중인 프로그램: <b className="num">{progPath || (snap.powered ? (pc < MEM.ROM_END ? '부트 ROM' : '커널') : '—')}</b>
        </span>
        <span className="grow" />
        <label className="mem-check kr" title={`${INTERVAL_MS} ms마다 기계의 메모리 전체(65,536 낱말)와 쓰기 기록을 새로 읽습니다`}>
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> 자동으로 다시 읽기
        </label>
        <button className="btn small" onClick={() => void refresh()}>
          지금 읽기
        </button>
        <a className="btn small ghost" href="#/computer">
          컴퓨터 화면 →
        </a>
      </div>

      <div className="mem-grid">
        <aside className="mem-left">
          <MapBar regions={regions} pc={pc} usp={snap.regs.usp} ksp={snap.regs.ksp} sel={sel} view={view} blocks={activity?.blocks ?? null} onPick={go} />
          <div className="mem-regions">
            <div className="label">메모리 지도 · 영역 {regions.length}개</div>
            <ol>
              {regions.map((r) => (
                <li key={r.start} className={curRegion === r ? 'on' : ''} onClick={() => go(r.start)} title={r.desc}>
                  <span className={'swatch rk-' + r.kind} />
                  <span className="rn kr">{r.name}</span>
                  <span className="rr num">
                    {hex4(r.start)}–{hex4(r.end - 1)}
                  </span>
                  <span className="rs num">{(r.end - r.start).toLocaleString()} 낱말</span>
                </li>
              ))}
            </ol>
          </div>
        </aside>

        <section className="mem-center">
          <div className="toolbar mem-tools">
            <form
              className="mem-form"
              onSubmit={(e) => {
                e.preventDefault();
                doGoto();
              }}
            >
              <input
                className={'field' + (gotoErr ? ' bad' : '')}
                value={gotoText}
                onChange={(e) => {
                  setGotoText(e.target.value);
                  setGotoErr(false);
                }}
                placeholder="주소나 이름: 6000, 0x410, main"
                list="mem-syms"
                aria-label="주소로 가기"
                style={{ width: 210 }}
              />
              <datalist id="mem-syms">
                {symNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              <button className="btn small" type="submit">
                가기
              </button>
            </form>
            <span className="sep" />
            <form
              className="mem-form"
              onSubmit={(e) => {
                e.preventDefault();
                doSearch();
              }}
            >
              <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder='찾기: 값 0x1F41 · 글자 "DAWN"' aria-label="찾기" style={{ width: 200 }} />
              <button className="btn small" type="submit">
                찾기
              </button>
              {found && (
                <>
                  <button className="btn small ghost" type="button" onClick={() => stepHit(-1)} disabled={!found.hits.length} aria-label="이전 찾은 곳">
                    ◀
                  </button>
                  <button className="btn small ghost" type="button" onClick={() => stepHit(1)} disabled={!found.hits.length} aria-label="다음 찾은 곳">
                    ▶
                  </button>
                  <span className="small num">
                    {found.hits.length ? `${Math.min(hitNo + 1, found.hits.length)} / ${found.hits.length}${found.hits.length >= 2000 ? '+' : ''}곳` : '없음'}
                  </span>
                </>
              )}
              {searchQ && !found && <span className="small err">찾을 값을 읽을 수 없습니다</span>}
            </form>
          </div>
          <div className="toolbar mem-tools">
            <span className="label">표기</span>
            <span className="seg" title="값을 어떻게 적을지">
              {FMTS.map(([f, l, t]) => (
                <button key={f} className={fmt === f ? 'on' : ''} onClick={() => setFormat(f)} title={t}>
                  {l}
                </button>
              ))}
            </span>
            <span className="label" style={{ marginLeft: 10 }}>
              따라가기
            </span>
            <span className="seg" title="새로 읽을 때마다 그 주소로 따라가기">
              <button className={follow === 'none' ? 'on' : ''} onClick={() => setFollow('none')}>
                안 함
              </button>
              <button className={follow === 'pc' ? 'on' : ''} onClick={() => setFollow('pc')} title="다음에 실행할 명령의 주소 (프로그램 카운터)">
                PC
              </button>
              <button className={follow === 'sp' ? 'on' : ''} onClick={() => setFollow('sp')} title="지금 쓰는 스택의 맨 위 (스택 포인터)">
                SP
              </button>
            </span>
            <span className="grow" />
            <span className="small muted kr">칸을 누르면 오른쪽에 풀이 · 화살표 키로 이동</span>
          </div>

          <div className={'mem-view f-' + fmt} tabIndex={0} onKeyDown={onKey} onClick={onCellClick} aria-label="메모리 낱말들. 화살표 키로 칸을 옮깁니다.">
            <div className="mrow mhead">
              <span className="mgut" />
              <span className="ma">주소</span>
              <span className="mcs">
                {Array.from({ length: perRow }, (_, j) => (
                  <span key={j} className="mc">
                    {cellText(0, fmt).replace(/./g, ' ').slice(0, -2) + '+' + j}
                  </span>
                ))}
              </span>
              <span className="masc" style={{ width: perRow + 'ch' }}>
                글자
              </span>
              <span className="msym">이름</span>
            </div>
            <VirtualList count={rows} rowHeight={ROW_H} render={renderRow} scrollTo={Math.floor(scrollReq.addr / perRow)} scrollKey={scrollReq.n} onView={onView} className="mem-list" />
          </div>
          <div className="mem-legend small">
            <span>
              <i className="lg chg" /> 지난번에 읽은 뒤 값이 바뀐 칸
            </span>
            <span>
              <i className="lg wr" /> 같은 값으로 다시 쓴 칸
            </span>
            <span>
              <i className="lg pc" /> PC
            </span>
            <span>
              <i className="lg sp" /> SP
            </span>
            <span>
              <i className="lg sym" /> 이름이 붙은 주소
            </span>
            <span className="grow" />
            <span className="num muted">
              {activity
                ? activity.changed < 0
                  ? '기계를 다시 켰습니다'
                  : `지난번 뒤로 명령 ${activity.span.toLocaleString()}개 · 쓴 칸 ${activity.wrote.toLocaleString()} · 바뀐 칸 ${activity.changed.toLocaleString()}`
                : `스냅숏 #${snapNo}`}
            </span>
          </div>
        </section>

        <aside className="mem-right">
          <Inspector snap={snap} prev={prev} sel={sel} region={curRegion} regions={regions} syms={syms} onPick={go} onWritten={() => void refresh()} />
          <StackPanel snap={snap} syms={syms} onPick={go} sel={sel} />
        </aside>
      </div>
    </div>
  );
}

function Head() {
  return (
    <header className="alu-head">
      <div>
        <div className="small muted">L3 · 메모리 · 메모리 탐색기 (memory explorer)</div>
        <h1>65,536칸의 메모리</h1>
      </div>
      <p className="lede kr">
        메모리는 번호(주소)가 붙은 칸들이고, 칸마다 16비트 낱말이 하나씩 들어 있습니다. 아래는 컴퓨터 화면에서 돌아가는 그 가상 컴퓨터의 메모리를 그대로
        읽어 온 것입니다. 부트 ROM, 커널, 실행 중인 프로그램, 스택, 화면이 어느 주소에 있는지, 지금 어느 칸이 바뀌고 있는지 보세요.
      </p>
    </header>
  );
}

// ─────────────────────────────── 메모리 지도 막대 ───────────────────────────────

function MapBar({
  regions,
  pc,
  usp,
  ksp,
  sel,
  view,
  blocks,
  onPick,
}: {
  regions: Region[];
  pc: number;
  usp: number;
  ksp: number;
  sel: number;
  view: { start: number; end: number };
  blocks: Uint16Array | null;
  onPick: (a: number) => void;
}) {
  const [ref, h] = useHeight<SVGSVGElement>();
  const T = 8;
  const H = Math.max(100, h - 2 * T);
  const y = (a: number) => T + (a / 0x10000) * H;
  const X = 40; // 막대 왼쪽
  const W = 34; // 막대 폭
  const ticks: ReactNode[] = [];
  for (let a = 0; a <= 0x10000; a += 0x1000) {
    const major = a % 0x4000 === 0 || a === 0x6000 || a === 0xe000 || a === 0xf000;
    ticks.push(<line key={'t' + a} x1={X - (major ? 6 : 3)} x2={X} y1={y(a)} y2={y(a)} className="mm-tick" />);
    if (major) {
      ticks.push(
        <text key={'l' + a} x={X - 8} y={y(a) + 3.5} className="mm-lbl" textAnchor="end">
          {a === 0x10000 ? 'FFFF' : hex4(a)}
        </text>,
      );
    }
  }
  const marks: [string, number, string][] = [
    ['PC', pc, 'pc'],
    ['USP', usp, 'sp'],
    ['KSP', ksp, 'sp'],
  ];
  // 표지 글자가 겹치지 않게 아래로 민다
  const labelled = marks
    .filter(([, a]) => a >= 0)
    .map(([n, a, c]) => ({ n, a, c, ly: y(a) }))
    .sort((p, q) => p.ly - q.ly);
  for (let i = 1; i < labelled.length; i++) if (labelled[i].ly < labelled[i - 1].ly + 11) labelled[i].ly = labelled[i - 1].ly + 11;
  const pick = (e: MouseEvent<SVGSVGElement>) => {
    const r = ref.current!.getBoundingClientRect();
    onPick(Math.floor(((e.clientY - r.top - T) / H) * 0x10000));
  };
  let maxBlock = 1;
  if (blocks) for (const b of blocks) if (b > maxBlock) maxBlock = b;
  return (
    <svg ref={ref} className="mem-mapbar" onClick={pick} role="img" aria-label="64K 메모리 지도: 위가 0번지, 아래가 FFFF번지">
      {ticks}
      {regions.map((r) => (
        <rect key={r.start} className={'rk-' + r.kind} x={X} width={W} y={y(r.start)} height={Math.max(0.8, y(r.end) - y(r.start))}>
          <title>{`${hex4(r.start)}–${hex4(r.end - 1)} ${r.name}`}</title>
        </rect>
      ))}
      <rect x={X} width={W} y={T} height={H} className="mm-frame" />
      {blocks &&
        Array.from(blocks, (b, i) =>
          b ? <rect key={i} x={X + W + 3} width={6} y={y(i * 256)} height={Math.max(1, H / 256)} className="mm-act" opacity={0.35 + (0.65 * b) / maxBlock} /> : null,
        )}
      {view.end > view.start && <rect x={X - 2} width={W + 4} y={y(view.start)} height={Math.max(3, y(view.end) - y(view.start))} className="mm-view" />}
      <line x1={X - 4} x2={X + W + 4} y1={y(sel) + 0.5} y2={y(sel) + 0.5} className="mm-sel" />
      {labelled.map(({ n, a, c, ly }) => (
        <g key={n} className={'mm-mark ' + c}>
          <path d={`M${X + W + 11} ${y(a)} l6 -4 l0 8 Z`} />
          <text x={X + W + 20} y={ly + 3.5}>
            {n}
          </text>
        </g>
      ))}
    </svg>
  );
}

// ─────────────────────────────── 선택한 칸 ───────────────────────────────

function Inspector({
  snap,
  prev,
  sel,
  region,
  regions,
  syms,
  onPick,
  onWritten,
}: {
  snap: SnapshotData;
  prev: SnapshotData | null;
  sel: number;
  region: Region | undefined;
  regions: Region[];
  syms: SymbolIndex;
  onPick: (a: number) => void;
  onWritten: () => void;
}) {
  const w = snap.mem[sel];
  const old = prev ? prev.mem[sel] : undefined;
  const near = syms.near(sel);
  const age = ageOf(snap.stamps[sel], snap.instret);
  const palette = snap.palette.length === 16 ? snap.palette : DEFAULT_PALETTE;
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    setText('');
    setMsg(null);
  }, [sel]);
  const isRom = sel < MEM.ROM_END;
  const parsed = text.trim() ? parseValue(text, w, syms) : null;

  const write = async () => {
    if (parsed === null) {
      setMsg({ ok: false, text: "값을 읽을 수 없습니다. 예: 0x1F41, 65, -1, 0b1010, 'A'" });
      return;
    }
    try {
      await vm.poke(sel, parsed);
      setMsg({ ok: true, text: `${hex4(sel)}번지에 ${hex4(parsed)}를 썼습니다.` });
      setText('');
      onWritten();
    } catch (e) {
      setMsg({ ok: false, text: String((e as Error).message ?? e) });
    }
  };

  const strSym = near && /^__str\d+$/.test(near.name) ? near : null;
  let meaning: ReactNode = null;
  if (strSym) {
    const start = sel - strSym.off;
    let str = '';
    let a = start;
    for (; a < 0x10000 && snap.mem[a] !== 0 && str.length < 160; a++) {
      const c = snap.mem[a];
      str += c === 10 ? '\\n' : c >= 32 && c < 127 ? String.fromCharCode(c) : `\\x${c.toString(16)}`;
    }
    meaning = (
      <div className="mi-block">
        <div className="label">문자열 상수 · 낱말 하나에 글자 하나, 끝은 0</div>
        <div className="mi-str num">"{str}"</div>
        <p className="small kr muted">
          {hex4(start)}번지부터 {(a - start).toLocaleString()}글자{a < 0x10000 && snap.mem[a] === 0 ? `, ${hex4(a)}번지의 0에서 끝납니다` : ''}. 이 칸은 그중{' '}
          {strSym.off + 1}번째 글자입니다.
        </p>
      </div>
    );
  } else if (region && (region.kind === 'code' || region.kind === 'rom')) {
    const d = disassembleOne(w, snap.mem[(sel + 1) & 0xffff], sel, syms.byAddr);
    meaning = (
      <div className="mi-block">
        <div className="label">명령으로 읽으면</div>
        <div className="mi-asm num">
          {d.text}
          <span className="muted"> · {d.words.length}낱말</span>
        </div>
        <p className="small kr muted">
          {sel === snap.regs.pc
            ? 'CPU가 다음에 실행할 명령입니다 (PC가 이 주소를 가리킴).'
            : '이 칸에서 명령이 시작한다면 이렇게 읽힙니다. 데이터(문자열, 숫자)이거나 다른 명령의 둘째 낱말일 수도 있습니다.'}
        </p>
      </div>
    );
  } else if (region && region.kind === 'table') {
    const n = sel - MEM.IVT_BASE;
    const target = syms.near(w);
    meaning = (
      <div className="mi-block">
        <div className="label">인터럽트 벡터 {n}</div>
        <p className="small kr">
          {VEC_NAMES[n] ? <b className="num">{VEC_NAMES[n]}</b> : '쓰지 않는 번호'} 사건이 일어나면 CPU는 이 칸의 값{' '}
          <button className="linkish num" onClick={() => onPick(w)}>
            {hex4(w)}
          </button>
          {target && w ? ` (${target.name}${target.off ? '+' + target.off : ''})` : ''}로 뜁니다.
        </p>
      </div>
    );
  } else if (sel >= MEM.TEXT_START && sel < MEM.TEXT_START + MEM.TEXT_WORDS) {
    const i = sel - MEM.TEXT_START;
    const c = textCell(w);
    meaning = (
      <div className="mi-block">
        <div className="label">
          글자 화면 칸 · {Math.floor(i / SCREEN.COLS)}행 {i % SCREEN.COLS}열
        </div>
        <div className="mi-text">
          <span className="mi-glyph" style={{ background: rgb12css(palette[c.bg]), color: rgb12css(palette[c.fg]) }}>
            {c.ch}
          </span>
          <span className="small kr">
            아래 8비트 <b className="num">{hex4(w & 0xff).slice(2)}</b> = 글자 {c.ch === '·' ? '(보이지 않는 글자)' : `'${c.ch}'`}
            <br />
            비트 8–11 = 글자색 {c.fg} <span className="swatch" style={{ background: rgb12css(palette[c.fg]) }} /> · 비트 12–15 = 배경색 {c.bg}{' '}
            <span className="swatch" style={{ background: rgb12css(palette[c.bg]) }} />
          </span>
        </div>
      </div>
    );
  } else if (sel >= MEM.FB_START && sel < MEM.FB_START + MEM.FB_WORDS) {
    const i = sel - MEM.FB_START;
    const px = pixels(w);
    const x0 = (i % (SCREEN.W / 4)) * 4;
    const yy = Math.floor(i / (SCREEN.W / 4));
    meaning = (
      <div className="mi-block">
        <div className="label">
          그림 화면 · ({x0}…{x0 + 3}, {yy})의 점 4개
        </div>
        <div className="mi-px">
          {px.map((p, k) => (
            <span key={k} className="mi-pxc">
              <span className="mi-pxs" style={{ background: rgb12css(palette[p]) }} />
              <span className="small num">{p}</span>
            </span>
          ))}
        </div>
        <p className="small kr muted">점마다 4비트 색 번호. 왼쪽 점이 위 4비트입니다. 색 번호는 팔레트(16색)에서 실제 색을 찾습니다.</p>
      </div>
    );
  } else if (w >= MEM.ROM_END) {
    const r = regionAt(regions, w);
    const t = syms.near(w);
    if (r && r.kind !== 'free' && (t || r.kind === 'stack' || r.kind === 'heap' || r.kind === 'video')) {
      meaning = (
        <div className="mi-block">
          <div className="label">주소로 읽으면</div>
          <p className="small kr">
            <button className="linkish num" onClick={() => onPick(w)}>
              {hex4(w)}
            </button>{' '}
            → {r.name}
            {t ? (
              <>
                {' '}
                · <b className="num">{t.name}</b>
                {t.off ? `+${t.off}` : ''}
              </>
            ) : null}
            {afterCall(snap.mem, w) ? ' · CALL 바로 다음 자리 (돌아갈 주소일 수 있음)' : ''}
          </p>
          <p className="small kr muted">값이 우연히 주소처럼 보일 수도 있습니다. 메모리는 값에 종류를 적어 두지 않습니다.</p>
        </div>
      );
    }
  }

  return (
    <section className="panel mem-insp">
      <h3>
        선택한 칸 <span className="aside">화살표 키로 옮기기</span>
      </h3>
      <div className="mi-addr">
        <span className="num">{hex4(sel)}</span>
        <span className="small muted num">{sel.toLocaleString()}번지</span>
      </div>
      {region && (
        <div className="mi-region">
          <span className={'swatch rk-' + region.kind} /> <span className="kr">{region.name}</span>
          <span className="small muted"> · {region.en}</span>
        </div>
      )}
      {near && (
        <div className="small">
          이름: <b className="num">{near.name}</b>
          {near.off ? <span className="num"> + {near.off}</span> : ' (이 주소에서 시작)'}
          {imageOf(sel, snap) && !/^__str\d+$/.test(near.name) && (
            <>
              {' · '}
              <a href={`#/sources?image=${imageOf(sel, snap)}&sym=${encodeURIComponent(near.name)}`} title="이 기호를 정의한 소스 코드를 엽니다">
                소스 →
              </a>
            </>
          )}
          {runtimeSymbolNote(near.name) && <div className="small kr muted">{runtimeSymbolNote(near.name)}</div>}
        </div>
      )}
      <div className="mi-vals num">
        <span className="muted">16진</span>
        <span>0x{hex4(w)}</span>
        <span className="muted">10진</span>
        <span>{w}</span>
        <span className="muted">부호 있는</span>
        <span>{s16(w)}</span>
        <span className="muted">글자</span>
        <span>{w < 0x100 && w >= 32 && w < 127 ? `'${String.fromCharCode(w)}'` : '—'}</span>
      </div>
      <div className="mi-bits">
        <Bits value={w} prev={old} />
        <div className="small muted num mi-bitno">
          <span>15</span>
          <span>0</span>
        </div>
      </div>
      {old !== undefined && old !== w && (
        <div className="small kr">
          지난번에 읽었을 때: <span className="num">0x{hex4(old)}</span> (바뀐 비트는 테두리)
        </div>
      )}
      {meaning}
      <div className="small kr mi-age">
        마지막으로 쓴 때:{' '}
        {age < 0 ? (
          <span className="muted">전원을 켠 뒤로 쓴 적 없음{isRom ? ' (ROM)' : ''}</span>
        ) : age === 0 ? (
          <b>지금 (이 시점의 명령 또는 직접 고침)</b>
        ) : (
          <span>
            명령 <b className="num">{age.toLocaleString()}</b>개 전 (명령 #{(snap.instret - age).toLocaleString()})
          </span>
        )}
      </div>

      <div className="mi-edit">
        <div className="label">값 고치기</div>
        {isRom ? (
          <p className="small kr muted">ROM(읽기 전용 메모리)은 쓸 수 없습니다. 실제 기계에서도 이 영역에 쓰는 명령은 아무것도 바꾸지 못합니다.</p>
        ) : (
          <>
            <form
              className="mem-form"
              onSubmit={(e) => {
                e.preventDefault();
                void write();
              }}
            >
              <input className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder={`지금 값 0x${hex4(w)}`} aria-label="새 값" style={{ width: 150 }} />
              <button className="btn small primary" type="submit" disabled={parsed === null}>
                쓰기
              </button>
              <span className="small num muted">{text.trim() ? (parsed === null ? '?' : `→ 0x${hex4(parsed)} (${parsed})`) : ''}</span>
            </form>
            <p className="small kr muted">
              실행 중인 기계의 메모리를 바로 바꿉니다. 커널이나 프로그램 코드를 고치면 기계가 엉뚱하게 움직일 수 있습니다. 컴퓨터 화면에서 리셋하면 디스크에서 다시
              읽어 옵니다. 글자 화면 칸에 <code className="inline">'A'</code>처럼 쓰면 색은 그대로 두고 글자만 바꿉니다.
            </p>
          </>
        )}
        {msg && <p className={'small kr ' + (msg.ok ? 'ok' : 'err')}>{msg.text}</p>}
      </div>
    </section>
  );
}

// ─────────────────────────────── 스택 ───────────────────────────────

function StackPanel({ snap, syms, onPick, sel }: { snap: SnapshotData; syms: SymbolIndex; onPick: (a: number) => void; sel: number }) {
  const user = (snap.regs.flags & 32) !== 0;
  const [which, setWhich] = useState<'user' | 'kernel'>('user');
  const top = which === 'user' ? MEM.USER_STACK_TOP : MEM.KERNEL_STACK_TOP;
  const sp = which === 'user' ? snap.regs.usp : snap.regs.ksp;
  const ok = which === 'user' ? sp > MEM.USER_START && sp <= top : sp > 0x5400 && sp <= top;
  const fp = snap.regs.r[6];
  const depth = ok ? top - sp : 0;
  const shown = Math.min(depth, 40);
  const rows: ReactNode[] = [];
  for (let k = 0; k < shown; k++) {
    const a = sp + k;
    const v = snap.mem[a];
    const ret = afterCall(snap.mem, v);
    const t = ret ? syms.near(v) : null;
    rows.push(
      <div key={a} className={'st-row' + (a === sel ? ' on' : '')} onClick={() => onPick(a)}>
        <span className="st-tag">{a === sp ? 'SP→' : a === fp ? 'FP→' : ''}</span>
        <span className="st-a num">{hex4(a)}</span>
        <span className="st-v num">{hex4(v)}</span>
        <span className="st-n small kr">
          {ret ? (
            <>
              돌아갈 곳 <b className="num">{t ? `${t.name}${t.off ? '+' + t.off : ''}` : hex4(v)}</b>
            </>
          ) : (
            <span className="muted num">{s16(v)}</span>
          )}
        </span>
      </div>,
    );
  }
  return (
    <section className="panel mem-stack">
      <h3>
        스택
        <span className="seg" style={{ marginLeft: 8 }}>
          <button className={which === 'user' ? 'on' : ''} onClick={() => setWhich('user')}>
            사용자
          </button>
          <button className={which === 'kernel' ? 'on' : ''} onClick={() => setWhich('kernel')}>
            커널
          </button>
        </span>
        <span className="aside">{user ? '지금 사용자 모드' : '지금 커널 모드'}</span>
      </h3>
      {ok ? (
        <>
          <p className="small kr muted">
            {which === 'user' ? 'E000' : '6000'}번지에서 아래로 자랍니다. 지금 {depth.toLocaleString()}낱말이 쌓여 있습니다 (SP = {hex4(sp)}).
            {depth > shown ? ` 위의 ${shown}개만 보입니다.` : ''} CALL 바로 다음 자리를 가리키는 값은 함수가 끝나면 돌아갈 주소입니다.
          </p>
          <div className="st-list">{rows}</div>
        </>
      ) : (
        <p className="small kr muted">이 스택은 지금 비어 있습니다.</p>
      )}
    </section>
  );
}
