import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CodeEditor } from '../components/CodeEditor';
import { MachineScreen } from '../components/MachineScreen';
import { AsmView, AstView, BuildInfoView, MachineCodeView, SourceMapView, SymbolsView, TokensView, type StageProps } from '../components/ide/StageViews';
import { CallStackPanel, CyclesPanel, HistoryPanel, MemoryPanel, RegistersPanel, StatusPanel, WatchPanel } from '../components/ide/DebugPanels';
import { Bench, type StopReason } from '../lib/bench';
import { DEFAULT_OPTIONS, ideCompile, systemFor, type BuildOptions, type IdeBuild } from '../lib/ideBuild';
import { BUILTIN_FILES, NEW_SEED, NEW_ZASM, createUserFile, deleteUserFile, isEdited, loadEdit, saveEdit, userFiles, type IdeFile } from '../lib/ideFiles';
import { programImage } from '../../sys/build';
import { vm } from '../lib/vm';
import { go } from '../router';
import type { RegSnapshot } from '../../core/machine/machine';

const TABS = [
  ['tokens', '토큰', TokensView],
  ['ast', '구문 트리', AstView],
  ['symbols', '기호표', SymbolsView],
  ['asm', '어셈블리', AsmView],
  ['code', '기계어', MachineCodeView],
  ['map', '대응표', SourceMapView],
  ['info', '빌드', BuildInfoView],
] as const;
type TabId = (typeof TABS)[number][0];

const SPEEDS: { id: string; label: string; rate: number }[] = [
  { id: '1', label: '1/초', rate: 1 },
  { id: '10', label: '10/초', rate: 10 },
  { id: '100', label: '100/초', rate: 100 },
  { id: '10k', label: '1만/초', rate: 10_000 },
  { id: 'max', label: '최대', rate: 0 },
];

const TARGET_KO: Record<string, string> = {
  bare: '기계에서 바로 실행',
  asm: '기계에서 바로 실행',
  dawn: 'DAWN 프로그램 → 가상 컴퓨터',
  kernel: '커널 → 시스템 전체 부팅',
  rom: '부트 ROM → 시스템 전체 부팅',
  lib: '라이브러리 (읽기 전용)',
};

/** The Z16's nominal clock: idle time in the debugger passes at this rate. */
const NOMINAL_HZ = 8_000_000;

const ls = {
  get: (k: string, d: string) => {
    try {
      return localStorage.getItem(k) ?? d;
    } catch {
      return d;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* ignore */
    }
  },
};

export default function Ide() {
  const [userVer, setUserVer] = useState(0);
  const files = useMemo(() => [...BUILTIN_FILES, ...userFiles()], [userVer]);
  const [fileId, setFileId] = useState(() => {
    const q = new URLSearchParams(location.hash.split('?')[1] ?? '').get('file');
    return q ?? ls.get('fz.ide.current', 'ex:sum.sd');
  });
  const file: IdeFile = files.find((f) => f.id === fileId) ?? files[0];
  const [text, setText] = useState(() => loadEdit(file));
  const [opts, setOpts] = useState<BuildOptions>(DEFAULT_OPTIONS);
  const [build, setBuild] = useState<IdeBuild | null>(null);
  const [tab, setTab] = useState<TabId>(() => ls.get('fz.ide.tab', 'asm') as TabId);
  const [cursorLine, setCursorLine] = useState(1);
  const [select, setSelect] = useState<{ from: number; to: number; n: number } | null>(null);
  const [reveal, setReveal] = useState<{ line: number; n: number } | null>(null);
  const [bpLines, setBpLines] = useState<number[]>([]);
  const [watches, setWatchesState] = useState<string[]>(() => JSON.parse(ls.get('fz.ide.watches', '["result"]')));
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState('max');
  const [ver, setVer] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [bigScreen, setBigScreen] = useState(() => ls.get('fz.ide.big', '0') === '1');
  const bench = useRef(new Bench()).current;
  const prevRegs = useRef<RegSnapshot | null>(null);
  const nonce = useRef(0);

  const setWatches = (w: string[]) => {
    setWatchesState(w);
    ls.set('fz.ide.watches', JSON.stringify(w));
  };

  // links such as #/ide?file=bin:hello open that file even while the IDE is showing
  useEffect(() => {
    const onHash = () => {
      const q = new URLSearchParams(location.hash.split('?')[1] ?? '').get('file');
      if (q && location.hash.startsWith('#/ide')) setFileId(q);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // open a file
  useEffect(() => {
    setText(loadEdit(file));
    setBuild(null);
    setBpLines(JSON.parse(ls.get('fz.ide.bp.' + file.id, '[]')));
    ls.set('fz.ide.current', file.id);
    setRunning(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id]);

  // compile (debounced while typing)
  const builtFrom = useRef<{ file: IdeFile; text: string; opts: BuildOptions } | null>(null);
  const compileNow = (): IdeBuild => {
    builtFrom.current = { file, text, opts };
    const b = ideCompile(file, text, opts);
    setBuild(b);
    return b;
  };
  useEffect(() => {
    const delay = build === null ? 0 : 350;
    const t = window.setTimeout(() => {
      // Run may have compiled exactly this text already; a second build would look like a code change
      const f = builtFrom.current;
      if (f && f.file === file && f.text === text && f.opts === opts) return;
      compileNow();
    }, delay);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, text, opts]);
  /** The build of exactly the text in the editor: Run right after typing must not run the previous build. */
  const currentBuild = (): IdeBuild | null => {
    const f = builtFrom.current;
    return build && f && f.file === file && f.text === text && f.opts === opts ? build : compileNow();
  };

  const bump = useCallback(() => setVer((v) => v + 1), []);

  // breakpoint lines → addresses of the build loaded in the bench
  const lineToAddr = useCallback((b: IdeBuild | null, line: number): number | null => {
    const a = b?.asm;
    if (!a) return null;
    const map = a.srcLines.size ? a.srcLines : a.asmLines;
    let best: number | null = null;
    for (const [addr, l] of map) if (l.file === b!.srcFile && l.line === line && (best === null || addr < best)) best = addr;
    return best;
  }, []);

  const applyBreakpoints = useCallback(
    (lines: number[]) => {
      bench.breakpoints.clear();
      const b = bench.b ?? build;
      for (const l of lines) {
        const a = lineToAddr(b, l);
        if (a !== null) bench.breakpoints.add(a);
      }
    },
    [bench, build, lineToAddr],
  );

  const toggleBreakpoint = (line: number) => {
    let target = line;
    if (!bpLines.includes(line)) {
      // snap to the next line that produced code
      const b = bench.b ?? build;
      let found = false;
      for (let l = line; l < line + 15; l++) {
        if (lineToAddr(b, l) !== null) {
          target = l;
          found = true;
          break;
        }
      }
      if (!found) {
        setFlash(`${line}줄에는 명령이 없어 정지점을 걸 수 없습니다`);
        return;
      }
    }
    const next = bpLines.includes(target) ? bpLines.filter((l) => l !== target) : [...bpLines, target].sort((a, b) => a - b);
    setBpLines(next);
    ls.set('fz.ide.bp.' + file.id, JSON.stringify(next));
    applyBreakpoints(next);
  };

  const canDebug = file.target === 'bare' || file.target === 'asm' || file.target === 'rom' || file.target === 'kernel';
  const loaded = bench.b?.fileId === file.id;
  const stale = loaded && bench.b !== build;

  const load = async (): Promise<boolean> => {
    const b = currentBuild();
    if (!b?.ok || !canDebug) return false;
    if (file.target === 'rom' || file.target === 'kernel') {
      setBusy('시스템 전체를 소스에서 만드는 중…');
      await new Promise((r) => setTimeout(r, 30));
      const { rom, disk } = systemFor(file, b);
      bench.loadSystem(b, rom, disk);
      setBusy(null);
    } else bench.loadProgram(b);
    prevRegs.current = null;
    applyBreakpoints(bpLines);
    bump();
    return true;
  };

  const ensure = async () => (bench.b === build || (bench.b && loaded) ? true : load());

  const before = () => {
    prevRegs.current = bench.m.regs();
    bench.markInstret = bench.m.instret;
  };

  const after = (stop: StopReason | null) => {
    if (stop && stop !== 'step') setRunning(false);
    const loc = bench.locOf(bench.m.pc);
    if (loc && loc.file === bench.b?.srcFile) setReveal({ line: loc.line, n: ++nonce.current });
    bump();
  };

  const act = async (fn: () => StopReason | null | void) => {
    setRunning(false);
    if (!(await ensure())) return;
    before();
    const s = fn();
    after(s ?? null);
  };

  // run loop
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let lastUi = 0;
    const rate = SPEEDS.find((s) => s.id === speed)!.rate;
    const frame = (now: number) => {
      let stop: StopReason | null = null;
      // idle (WAIT) time advances at the nominal 8 MHz clock, never faster than real time
      const idleUntil = bench.m.cycles + Math.min(now - last, 50) * (NOMINAL_HZ / 1000);
      if (rate === 0) {
        stop = bench.run(3_000_000, 12, idleUntil);
        last = now;
      } else {
        acc += ((now - last) / 1000) * rate;
        last = now;
        if (rate <= 100) {
          while (acc >= 1 && !stop) {
            acc -= 1;
            const s = bench.stepInstruction();
            if (s !== 'step') stop = s;
            else if (bench.breakpoints.has(bench.m.pc)) stop = bench.stop = 'breakpoint';
          }
        } else {
          const n = Math.floor(acc);
          acc -= n;
          if (n > 0) stop = bench.run(n, 12, idleUntil);
        }
      }
      if (stop) {
        setRunning(false);
        after(stop);
        return;
      }
      if (now - lastUi > (rate && rate <= 100 ? 0 : 120)) {
        lastUi = now;
        if (rate && rate <= 100) {
          const loc = bench.locOf(bench.m.pc);
          if (loc && loc.file === bench.b?.srcFile) setReveal({ line: loc.line, n: ++nonce.current });
        }
        bump();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [running, speed, bench, bump]);

  const start = async () => {
    if (running) {
      setRunning(false);
      bench.stop = 'paused';
      bump();
      return;
    }
    if (!(await ensure())) return;
    if (!bench.alive) {
      await load();
    }
    before();
    setRunning(true);
  };

  const restart = async () => {
    setRunning(false);
    await load();
  };

  const install = async () => {
    const b = currentBuild();
    if (!b?.ok || !b.asm) return;
    const name = file.name.replace(/^.*\//, '').replace(/\.sd$/, '').replace(/^dawn_/, '').slice(0, 12).toLowerCase();
    const image = programImage(b.asm, 0x6000);
    setBusy('가상 컴퓨터의 디스크에 쓰는 중…');
    try {
      await vm.install(
        [
          { path: `/bin/${name}`, words: Array.from(image) },
          { path: `/src/${name}.sd`, text },
        ],
        name,
      );
      go('/computer');
    } catch (e) {
      setFlash('설치 실패: ' + String((e as Error).message ?? e));
    } finally {
      setBusy(null);
    }
  };

  // keyboard shortcuts
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === 'F5') {
        e.preventDefault();
        void start();
      } else if (e.key === 'F10') {
        e.preventDefault();
        void act(() => bench.stepLine());
      } else if (e.key === 'F11') {
        e.preventDefault();
        void act(() => (e.shiftKey ? bench.stepOut() : bench.stepInstruction()));
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  });

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 3500);
    return () => clearTimeout(t);
  }, [flash]);

  // ── derived view state ──
  const pc = loaded ? bench.here : null;
  const pcLoc = loaded ? bench.locOf(bench.here) : undefined;
  const execLine = !running || speed !== 'max' ? (pcLoc && pcLoc.file === build?.srcFile ? pcLoc.line : null) : null;
  const errorLines = (build?.errors ?? []).filter((e) => e.file === build?.srcFile).map((e) => e.line);
  const marks = useMemo(() => ({ exec: execLine, linked: [] as number[], errors: errorLines }), [execLine, errorLines.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const stageProps: StageProps | null = build
    ? {
        build: loaded && bench.b ? bench.b : build,
        cursorLine,
        pc,
        select: (from, to) => setSelect({ from, to, n: ++nonce.current }),
        selectLine: (line) => {
          const lines = text.split('\n');
          let pos = 0;
          for (let i = 0; i < line - 1 && i < lines.length; i++) pos += lines[i].length + 1;
          setSelect({ from: pos, to: pos + (lines[line - 1]?.length ?? 0), n: ++nonce.current });
        },
      }
    : null;
  const pickLoc = (line: number, f: string) => {
    if (f === build?.srcFile) stageProps?.selectLine(line);
  };
  const Stage = TABS.find((t) => t[0] === tab)![2];
  const serial = loaded ? String.fromCharCode(...bench.m.dev.serialOut.slice(-3000)) : '';
  const groups = [...new Set(files.map((f) => f.group))];

  return (
    <div className="ide">
      <h1 className="sr-only">IDE: SEED·ZASM 개발 환경과 디버거</h1>
      <div className="ide-bar">
        <select className="field" value={file.id} onChange={(e) => setFileId(e.target.value)} aria-label="파일" style={{ maxWidth: 260 }}>
          {groups.map((g) => (
            <optgroup key={g} label={g}>
              {files
                .filter((f) => f.group === g)
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                    {isEdited(f) ? ' •' : ''} — {f.title}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        <span className="pill" title="이 파일을 어떻게 실행하는지">
          {TARGET_KO[file.target]}
        </span>
        <button
          className="btn small ghost"
          onClick={() => {
            const lang = confirm('SEED 언어로 만들까요? (취소하면 ZASM 어셈블리)') ? 'seed' : 'zasm';
            const name = prompt('파일 이름 (영문, 숫자). DAWN 프로그램으로 만들려면 dawn_ 으로 시작하세요.', lang === 'seed' ? 'my.sd' : 'my.asm');
            if (!name) return;
            const n = name.replace(/[^A-Za-z0-9_.]/g, '').slice(0, 24) || 'my';
            const fname = /\.(sd|asm)$/.test(n) ? n : n + (lang === 'seed' ? '.sd' : '.asm');
            const f = createUserFile(fname, lang, lang === 'seed' ? NEW_SEED : NEW_ZASM);
            setUserVer((v) => v + 1);
            setFileId(f.id);
          }}
        >
          새 파일
        </button>
        {file.group === '내 파일' ? (
          <button
            className="btn small ghost"
            onClick={() => {
              if (!confirm(`${file.name}을(를) 지울까요?`)) return;
              deleteUserFile(file);
              setUserVer((v) => v + 1);
              setFileId('ex:sum.sd');
            }}
          >
            지우기
          </button>
        ) : (
          text !== file.original && (
            <button
              className="btn small ghost"
              onClick={() => {
                if (!confirm('고친 내용을 버리고 원래 파일로 되돌릴까요?')) return;
                setText(file.original);
                saveEdit(file, file.original);
              }}
            >
              원래대로
            </button>
          )
        )}
        <span className="sep" />
        <label className="opt" title="13 + 7 같은 상수 식을 컴파일할 때 미리 계산합니다">
          <input type="checkbox" checked={opts.fold} onChange={(e) => setOpts({ ...opts, fold: e.target.checked })} /> 상수 접기
        </label>
        <label className="opt" title="불필요한 명령을 지우는 엿보기(peephole) 최적화">
          <input type="checkbox" checked={opts.optimize} onChange={(e) => setOpts({ ...opts, optimize: e.target.checked })} /> 최적화
        </label>
        <label className="opt" title="main에서 닿지 않는 함수를 빼냅니다">
          <input type="checkbox" checked={opts.prune} onChange={(e) => setOpts({ ...opts, prune: e.target.checked })} /> 안 쓰는 함수 제거
        </label>
        <span className="ide-buildstat">
          {!build ? (
            <span className="muted">컴파일 중…</span>
          ) : build.ok ? (
            <span className="ok">
              ✓ {build.asm?.size ?? 0}워드 · {build.ms.toFixed(1)} ms
            </span>
          ) : (
            <span className="err">
              오류 {build.errors.length}개{build.seed ? ` (${STAGE_KO[build.seed.stage] ?? build.seed.stage} 단계)` : ''}
            </span>
          )}
        </span>
      </div>

      <div className="ide-bar dbg-bar">
        {file.target === 'dawn' ? (
          <>
            <button className="btn primary" disabled={!build?.ok || !!busy} onClick={install}>
              가상 컴퓨터에 설치하고 실행
            </button>
            <span className="small muted">DAWN 프로그램은 운영체제의 시스템 호출을 쓰므로, 가상 컴퓨터의 /bin에 설치해 셸에서 실행합니다. 소스는 /src에 함께 저장됩니다.</span>
          </>
        ) : file.target === 'lib' ? (
          <span className="small muted">라이브러리는 혼자 실행되지 않습니다. 프로그램이 import하면 함께 컴파일됩니다 (토큰과 구문 트리만 보여 줍니다).</span>
        ) : (
          <>
            <button className="btn primary" onClick={start} disabled={!build?.ok || !!busy} title="F5">
              {running ? '❚❚ 멈춤' : '▶ 실행'}
            </button>
            <button className="btn" onClick={restart} disabled={!build?.ok || !!busy} title="프로그램을 메모리에 다시 싣고 처음부터">
              ↺ 다시 시작
            </button>
            <span className="sep" />
            <button className="btn" onClick={() => act(() => bench.stepLine())} disabled={!build?.ok || running} title="F10: 다음 소스 줄까지 (함수 호출은 한 번에)">
              한 줄
            </button>
            <button className="btn" onClick={() => act(() => bench.stepInstruction())} disabled={!build?.ok || running} title="F11: 명령 하나 (정밀 실행, 클록마다 기록)">
              명령 1개
            </button>
            <button
              className="btn"
              onClick={() =>
                act(() => {
                  bench.stepClock();
                  return bench.stop;
                })
              }
              disabled={!build?.ok || running}
              title="클록 하나 (마이크로 연산 하나)"
            >
              클록 1개
            </button>
            <button className="btn" onClick={() => act(() => bench.stepOut())} disabled={!build?.ok || running} title="Shift+F11: 지금 함수가 돌아갈 때까지">
              함수 밖으로
            </button>
            <span className="sep" />
            <span className="label">속도</span>
            <div className="seg">
              {SPEEDS.map((s) => (
                <button key={s.id} className={speed === s.id ? 'on' : ''} onClick={() => setSpeed(s.id)} title={s.rate && s.rate <= 100 ? '정밀 실행 (마이크로 연산 기록)' : '빠른 실행'}>
                  {s.label}
                </button>
              ))}
            </div>
          </>
        )}
        {busy && <span className="small">{busy}</span>}
        {flash && <span className="small err">{flash}</span>}
      </div>

      <div className="ide-main">
        <section className="ide-left">
          {stale && <div className="note warn small">코드가 바뀌었습니다. 지금은 이전 코드로 실행 중입니다. "다시 시작"을 누르면 새 코드로 실행합니다.</div>}
          <div className="ide-editor">
            <CodeEditor
              value={text}
              lang={file.lang}
              readOnly={file.readOnly}
              onChange={(t) => {
                setText(t);
                saveEdit(file, t);
              }}
              marks={marks}
              breakpoints={bpLines}
              onToggleBreakpoint={toggleBreakpoint}
              onCursorLine={setCursorLine}
              reveal={reveal}
              select={select}
              onRun={start}
            />
          </div>
          {build && build.errors.length > 0 && (
            <div className="ide-errors">
              {build.errors.slice(0, 8).map((e, i) => (
                <div key={i} className="err small" style={{ cursor: 'pointer' }} onClick={() => e.file === build.srcFile && stageProps?.selectLine(e.line)}>
                  {e.file}:{e.line}:{e.col} {e.message}
                </div>
              ))}
            </div>
          )}
          {build && build.warnings.length > 0 && build.errors.length === 0 && (
            <div className="ide-errors">
              {build.warnings.slice(0, 4).map((e, i) => (
                <div key={i} className="small" style={{ color: 'var(--warn)' }}>
                  경고 {e.file}:{e.line} {e.message}
                </div>
              ))}
            </div>
          )}
          {canDebug && (
            <div className={'ide-output' + (bigScreen ? ' big' : '')}>
              <MachineScreen machine={bench.m} version={ver} />
              <div className="ide-console">
                <div className="console-head">
                  <span className="label">직렬 포트 출력</span>
                  <button
                    className="btn small"
                    onClick={() => {
                      setBigScreen(!bigScreen);
                      ls.set('fz.ide.big', bigScreen ? '0' : '1');
                    }}
                  >
                    {bigScreen ? '화면 작게' : '화면 크게'}
                  </button>
                </div>
                <pre className="console-out">{serial || (loaded ? '' : '실행하면 프로그램의 출력이 여기에 나옵니다.')}</pre>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    for (const ch of input) bench.m.dev.typeKey(ch.charCodeAt(0) & 0x7f);
                    bench.m.dev.typeKey(10);
                    setInput('');
                    bump();
                  }}
                >
                  <input className="field" style={{ width: '100%', height: 24 }} value={input} onChange={(e) => setInput(e.target.value)} placeholder="키보드 입력 (Enter로 보냄)" />
                </form>
              </div>
            </div>
          )}
        </section>

        <section className="ide-stages">
          <div className="tabs">
            {TABS.map(([id, label]) => (
              <button
                key={id}
                className={tab === id ? 'on' : ''}
                onClick={() => {
                  setTab(id);
                  ls.set('fz.ide.tab', id);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="stage-body">{stageProps ? <Stage {...stageProps} /> : <div className="stage-empty">컴파일 중…</div>}</div>
        </section>

        <aside className="ide-dbg">
          {canDebug && loaded ? (
            <>
              <StatusPanel bench={bench} running={running} />
              <RegistersPanel bench={bench} prev={prevRegs.current} />
              <CallStackPanel bench={bench} onPick={pickLoc} />
              <WatchPanel bench={bench} watches={watches} setWatches={setWatches} />
              <CyclesPanel cycles={bench.cycles} />
              <MemoryPanel bench={bench} />
              <HistoryPanel bench={bench} onPick={pickLoc} />
            </>
          ) : (
            <div className="small muted" style={{ padding: 12 }}>
              {canDebug ? (
                <>
                  <p>
                    <b>디버거</b> — "▶ 실행"이나 "명령 1개"를 누르면 프로그램을 작업대의 기계 메모리에 싣고 실행합니다.
                  </p>
                  <p>왼쪽 편집기의 줄 번호 옆을 누르면 정지점(●)이 생깁니다.</p>
                  <p>단축키: F5 실행·멈춤, F10 한 줄, F11 명령 1개, Shift+F11 함수 밖으로, Ctrl+Enter 실행.</p>
                </>
              ) : (
                <p>이 파일은 이 화면에서 직접 실행하지 않습니다. 가운데에서 컴파일 단계별 결과를 볼 수 있습니다.</p>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

const STAGE_KO: Record<string, string> = { lex: '어휘 분석', parse: '구문 분석', sema: '의미 분석', codegen: '코드 생성', asm: '어셈블', done: '완료' };
