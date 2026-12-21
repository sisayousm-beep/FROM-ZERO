/**
 * 소스 (L5–L8): 가상 컴퓨터를 이루는 모든 소스를 읽는 화면.
 *
 * 부트 ROM부터 게임까지, 기계어 한 워드 한 워드가 어느 파일의 어느 함수에서
 * 나왔는지 보여 줍니다. 개요의 주소와 크기는 지금 이 브라우저에서 빌드한
 * 시스템의 기호 표(가상 컴퓨터 워커)에서 옵니다.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { CodeEditor } from '../components/CodeEditor';
import { useRoute } from '../router';
import { launchProgram, programCommand, useVmStarted } from '../lib/vm';
import { KERNEL_ORIGIN, USER_ORIGIN } from '../../sys/build';
import {
  composition,
  fileOutline,
  footprint,
  imageWhere,
  isDataItem,
  itemAtLine,
  makeImage,
  placements,
  sourceByPath,
  sourceTotals,
  symbolSource,
  SOURCE_FILES,
  SRC_GROUPS,
  type ImageId,
  type ImageInfo,
  type OutlineItem,
  type Segment,
  type SourceFile,
} from '../lib/sources';

const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');
const num = (n: number) => n.toLocaleString('en-US');

type Filter = 'code' | 'data' | 'all';

const KIND_LABEL: Record<OutlineItem['kind'], string> = {
  fn: 'fn',
  label: 'lbl',
  let: 'let',
  const: 'const',
  equ: 'equ',
  struct: 'struct',
  import: 'import',
};

export default function Sources() {
  const route = useRoute();
  // #/sources?file=경로[&sym=이름|&line=줄]  또는  #/sources?image=kernel&sym=이름 (메모리 탐색기에서)
  const viaImage = !route.query.file && route.query.image && route.query.sym ? symbolSource(route.query.image, route.query.sym) : null;
  const f = viaImage?.file ?? sourceByPath(route.query.file) ?? SOURCE_FILES[0];
  const missing = route.query.image && route.query.sym && !viaImage ? route.query.sym : null;
  const st = useVmStarted();
  const ready = st.ready;

  const images = useMemo(() => {
    if (!ready) return null;
    const m = new Map<ImageId, ImageInfo>();
    m.set('rom', makeImage('rom', 'ROM', 0, ready.romWords, ready.bootRomSymbols, ready.romWords));
    m.set('kernel', makeImage('kernel', '커널', KERNEL_ORIGIN, ready.kernelWords, ready.kernelSymbols));
    for (const p of ready.programs) m.set(p.name, makeImage(p.name, p.name, USER_ORIGIN, p.words, ready.programSymbols[p.name] ?? []));
    return m;
  }, [ready]);

  const items = useMemo(() => fileOutline(f), [f]);
  const [pick, setPick] = useState<OutlineItem | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [reveal, setReveal] = useState<{ line: number; n: number } | null>(null);
  const [filter, setFilter] = useState<Filter>('code');
  const revealN = useRef(0);

  const show = useCallback((it: OutlineItem) => {
    setPick(it);
    setReveal({ line: it.line, n: ++revealN.current });
  }, []);

  // 파일이 바뀌거나 주소창에 sym=/line=이 있으면 그곳을 보여 준다
  const { sym, line } = route.query;
  useEffect(() => {
    setCursor(null);
    const it = sym ? items.find((x) => x.name === sym || '_' + x.name === sym) : null;
    if (it) {
      show(it);
      if (isDataItem(it) || it.kind === 'const' || it.kind === 'equ') setFilter('all');
      return;
    }
    setPick(null);
    const ln = Number(line);
    setReveal({ line: ln > 0 ? ln : 1, n: ++revealN.current });
  }, [f, sym, line, items, show]);

  const atCursor = cursor ? itemAtLine(items, cursor) : null;
  const current = atCursor ?? pick;
  const marks = useMemo(() => {
    const it = current;
    if (!it || it.end <= it.line) return { exec: null, linked: it ? [it.line] : [], errors: [] };
    const linked: number[] = [];
    for (let l = it.line; l <= it.end; l++) linked.push(l);
    return { exec: null, linked, errors: [] };
  }, [current]);

  const open = (path: string) => {
    location.hash = '#/sources?file=' + encodeURIComponent(path);
  };

  const totals = useMemo(() => sourceTotals(), []);

  return (
    <div className="src">
      <header className="src-head">
        <div className="src-title">
          <div className="label">L5–L8 · 소스 (sources)</div>
          <h1 className="kr">이 컴퓨터를 이루는 모든 소스</h1>
        </div>
        <p className="kr src-lede">
          가상 컴퓨터의 메모리에 놓이는 기계어는 모두 아래 {totals.files}개 파일에서 나옵니다. 브라우저가 처음 열릴 때 부트 ROM을 어셈블하고 커널과
          프로그램을 컴파일해 디스크 이미지를 만듭니다. 미리 만들어 둔 기계어는 없습니다.
        </p>
        <div className="src-totals">
          <span>
            <b>{num(totals.lines)}</b> 줄
          </span>
          <span>
            SEED <b>{num(totals.seed)}</b>
          </span>
          <span>
            ZASM <b>{num(totals.zasm)}</b>
          </span>
          <span className="muted">
            {ready ? `빌드 ${Math.round(ready.buildMs)} ms (이 브라우저에서 측정)` : st.progress.length ? '빌드하는 중…' : '가상 컴퓨터 준비 중…'}
          </span>
        </div>
      </header>

      <div className="src-main">
        <SourceTree current={f} onOpen={open} />

        <section className="src-code">
          <div className="src-filebar">
            <span className="src-path">{f.repo}</span>
            <span className="pill">{f.lang === 'seed' ? 'SEED' : 'ZASM'}</span>
            <span className="muted">{num(f.lines)}줄</span>
            {f.diskPath && (
              <span
                className="src-diskpath"
                title={
                  `가상 컴퓨터의 디스크에도 이 소스가 ${f.diskPath}에 들어 있습니다. 셸에서 cat ${f.diskPath}` +
                  (f.binPath ? `\n실행 파일: ${f.binPath}` : '') +
                  '\n(화면 글꼴이 8비트 ASCII라서 디스크의 소스에서는 한글 주석이 ?로 보입니다)'
                }
              >
                <span className="muted kr">디스크</span> {f.diskPath}
                {f.binPath && (
                  <>
                    {' · '}
                    {f.binPath}
                  </>
                )}
              </span>
            )}
            <span className="grow" />
            {f.ideId && (
              <a className="btn" href={'#/ide?file=' + encodeURIComponent(f.ideId)} title="IDE에서 컴파일 단계(토큰, AST, 어셈블리, 기계어)와 디버거로 봅니다">
                IDE에서 열기
              </a>
            )}
            {f.program && f.program !== 'sh' && (
              <button className="btn" title={`가상 컴퓨터의 셸에 "${programCommand(f.program)}"를 입력합니다`} onClick={() => launchProgram(f.program!)}>
                컴퓨터에서 실행 ▸
              </button>
            )}
          </div>
          {missing && (
            <div className="src-missing small kr">
              기호 <code>{missing}</code>을(를) 정의한 소스를 찾지 못했습니다 (컴파일러가 만든 이름일 수 있습니다).
            </div>
          )}
          <div className="src-editor">
            <CodeEditor value={f.text} lang={f.lang} readOnly reveal={reveal} marks={marks} onCursorLine={setCursor} />
          </div>
        </section>

        <aside className="src-info">
          <FileInfo f={f} items={items} images={images} onOpen={open} />
          <CurrentItem it={current} f={f} images={images} />
          <Outline items={items} f={f} images={images} current={current} filter={filter} setFilter={setFilter} onPick={show} />
        </aside>
      </div>
    </div>
  );
}

// ── 파일 목록 ─────────────────────────────────────────────────────

function SourceTree({ current, onOpen }: { current: SourceFile; onOpen: (path: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = SOURCE_FILES.indexOf(current);
    const j = Math.max(0, Math.min(SOURCE_FILES.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    onOpen(SOURCE_FILES[j].path);
  };
  // 키보드로 옮긴 뒤에도 포커스가 선택된 파일에 있도록
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLButtonElement>('button.on');
    if (el && ref.current?.contains(document.activeElement)) el.focus();
  }, [current]);
  return (
    <nav className="src-tree" ref={ref} onKeyDown={onKey} aria-label="소스 파일">
      {SRC_GROUPS.map((g) => {
        const files = SOURCE_FILES.filter((x) => x.group === g.id);
        if (!files.length) return null;
        return (
          <div key={g.id} className="src-group">
            <div className="src-group-h">
              <span className="kr">{g.label}</span>
              <span className="muted">{g.en}</span>
              <span className="lvl">{g.layer}</span>
            </div>
            {files.map((x) => (
              <button key={x.path} className={'src-file' + (x === current ? ' on' : '')} onClick={() => onOpen(x.path)} title={x.repo}>
                <span className="src-file-name">{x.path.slice(x.path.indexOf('/') + 1)}</span>
                <span className="src-file-n">{num(x.lines)}</span>
              </button>
            ))}
          </div>
        );
      })}
      <p className="small muted kr src-tree-note">
        런타임 파일은 컴파일러(src/core/seed/runtime.ts)가 이미지마다 덧붙이는 어셈블리입니다. 숫자는 줄 수.
      </p>
    </nav>
  );
}

// ── 파일 정보 ─────────────────────────────────────────────────────

function FileInfo({
  f,
  items,
  images,
  onOpen,
}: {
  f: SourceFile;
  items: OutlineItem[];
  images: Map<ImageId, ImageInfo> | null;
  onOpen: (path: string) => void;
}) {
  const fp = images ? footprint(f, items, images) : [];
  const single = f.images.length === 1 ? images?.get(f.images[0]) : undefined;
  return (
    <div className="panel src-panel">
      <h3>
        <span className="kr">{f.path}</span>
      </h3>
      <p className="kr src-role">{f.role}</p>

      {f.images.length === 0 && (
        <p className="kr small note">
          이 파일은 DAWN 시스템의 어느 이미지에도 들어가지 않습니다. IDE의 &lsquo;운영체제 없이 실행&rsquo; 예제를 컴파일할 때 io 모듈로 쓰입니다.
        </p>
      )}

      {f.images.length === 1 && (
        <>
          <div className="label src-sub">실행되는 곳</div>
          <p className="kr small">{imageWhere(f.images[0])}</p>
          <div className="label src-sub">
            이미지 구성 <span className="muted">· 주소 순서, 폭 = 워드 수</span>
          </div>
          {single ? <ImageBar img={single} current={f} onOpen={onOpen} /> : <p className="small muted kr">기호 표를 기다리는 중…</p>}
        </>
      )}

      {f.images.length > 1 && (
        <>
          <div className="label src-sub">들어간 곳 · 이미지마다 함께 컴파일되고, 쓰지 않는 함수는 빠집니다</div>
          {!images ? (
            <p className="small muted kr">기호 표를 기다리는 중…</p>
          ) : (
            <table className="src-fp">
              <thead>
                <tr>
                  <th>이미지</th>
                  <th className="num">함수</th>
                  <th className="num">코드</th>
                  <th className="num">전역</th>
                  <th className="num">자료</th>
                </tr>
              </thead>
              <tbody>
                {fp.map((r) => (
                  <tr key={r.image} className={r.fns + r.vars === 0 ? 'none' : ''}>
                    <td>{r.image === 'kernel' ? '커널' : '/bin/' + r.image}</td>
                    <td className="num">{r.fns}</td>
                    <td className="num">{num(r.fnWords)}</td>
                    <td className="num">{r.vars}</td>
                    <td className="num">{num(r.varWords)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="small muted kr">단위는 워드(16비트). 크기 = 다음 기호의 주소 − 이 기호의 주소.</p>
        </>
      )}
    </div>
  );
}

interface SourceRow {
  key: string;
  code: number;
  data: number;
  bss: number;
}

const rowName = (key: string) => (key === 'strings' ? '문자열 상수' : key === 'other' ? '기타' : key.slice(key.indexOf('/') + 1));

function ImageBar({ img, current, onOpen }: { img: ImageInfo; current: SourceFile; onOpen: (path: string) => void }) {
  const segs = useMemo(() => composition(img), [img]);
  const total = img.end - img.origin;
  if (!segs.length || total <= 0) return null;
  const codeEnd = img.origin + img.words;
  const byKey = new Map<string, SourceRow>();
  for (const s of segs) {
    const r = byKey.get(s.key) ?? { key: s.key, code: 0, data: 0, bss: 0 };
    const w = s.to - s.from;
    if (s.kind === 'code') r.code += w;
    else if (s.kind === 'bss') r.bss += w;
    else r.data += w;
    byKey.set(s.key, r);
  }
  const rank = (r: SourceRow) => (r.key === current.path ? -Infinity : r.key === 'strings' ? 1e9 : r.key === 'other' ? 2e9 : -(r.code + r.data + r.bss));
  const rows = [...byKey.values()].sort((a, b) => rank(a) - rank(b));
  const swatch = (key: string, kind: Segment['kind']) =>
    'seg-' + (kind === 'code' ? (key === current.path ? 'me' : 'code alt' + (hashKey(key) % 3)) : kind);
  const sum = (k: 'code' | 'data' | 'bss') => rows.reduce((a, r) => a + r[k], 0);
  return (
    <div className="src-image">
      <div className="src-bar" role="img" aria-label={'이미지 구성: ' + rows.map((r) => `${rowName(r.key)} ${r.code + r.data + r.bss}워드`).join(', ')}>
        {segs.map((s, i) => (
          <span
            key={i}
            className={swatch(s.key, s.kind)}
            style={{ flexGrow: s.to - s.from }}
            title={`${rowName(s.key)}${s.kind === 'code' ? '' : s.kind === 'bss' ? ' (BSS)' : ' (자료)'} · ${hex4(s.from)}–${hex4(s.to - 1)} · ${num(s.to - s.from)}워드`}
            onClick={() => s.key.includes('/') && onOpen(s.key)}
          />
        ))}
      </div>
      <div className="src-bar-axis">
        <span>{hex4(img.origin)}</span>
        {codeEnd < img.end && (codeEnd - img.origin) / total < 0.88 && <span style={{ left: `${((codeEnd - img.origin) / total) * 100}%` }}>{hex4(codeEnd)}</span>}
        <span>{hex4(img.end)}</span>
      </div>
      <table className="src-comp">
        <thead>
          <tr>
            <th>출처</th>
            <th className="num">코드</th>
            <th className="num">자료</th>
            <th className="num">BSS</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={r.key === current.path ? 'me' : ''}>
              <td>
                <i className={swatch(r.key, r.code ? 'code' : r.key === 'strings' ? 'strings' : r.data ? 'data' : 'bss')} />
                {r.key.includes('/') && r.key !== current.path ? (
                  <button className="linkish" onClick={() => onOpen(r.key)}>
                    {rowName(r.key)}
                  </button>
                ) : (
                  <span className="kr">{rowName(r.key)}</span>
                )}
              </td>
              <td className="num">{r.code ? num(r.code) : ''}</td>
              <td className="num">{r.data ? num(r.data) : ''}</td>
              <td className="num">{r.bss ? num(r.bss) : ''}</td>
            </tr>
          ))}
          <tr className="sum">
            <td className="kr">합계</td>
            <td className="num">{num(sum('code'))}</td>
            <td className="num">{num(sum('data'))}</td>
            <td className="num">{num(sum('bss'))}</td>
          </tr>
        </tbody>
      </table>
      <p className="small muted kr">
        실행 파일에 담기는 것은 코드와 자료 {num(img.words)}워드({hex4(img.origin)}–{hex4(codeEnd - 1)})
        {codeEnd < img.end ? `이고, BSS ${num(img.end - codeEnd)}워드는 실행할 때 0으로 채웁니다.` : '입니다.'}
      </p>
    </div>
  );
}

function hashKey(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

// ── 지금 보는 항목 ────────────────────────────────────────────────

function CurrentItem({ it, f, images }: { it: OutlineItem | null; f: SourceFile; images: Map<ImageId, ImageInfo> | null }) {
  if (!it) {
    return (
      <div className="panel src-panel src-cur">
        <p className="small muted kr">코드를 누르거나 아래 개요에서 고르면, 그 함수가 메모리의 어디에 몇 워드로 놓였는지 보여 줍니다.</p>
      </div>
    );
  }
  const ps = images ? placements(it, f, images) : [];
  const resident = (id: ImageId) => id === 'rom' || id === 'kernel';
  return (
    <div className="panel src-panel src-cur">
      <h3>
        <span className={'src-kind k-' + it.kind}>{KIND_LABEL[it.kind]}</span>
        <span>{it.name}</span>
        <span className="aside">
          {it.end > it.line ? `${it.line}–${it.end}줄` : `${it.line}줄`}
        </span>
      </h3>
      {it.detail && <div className="src-detail">{it.detail}</div>}
      {(it.kind === 'const' || it.kind === 'equ') && <p className="small muted kr">상수는 컴파일할 때 값으로 바뀌어 명령 안에 들어가므로 메모리에 자리가 없습니다.</p>}
      {it.kind === 'import' && <p className="small muted kr">모듈 {it.name}을(를) 이 컴파일 단위에 함께 넣습니다.</p>}
      {it.kind === 'struct' && <p className="small muted kr">구조체는 필드의 배치(오프셋)만 정하며, 그 자체로는 메모리를 차지하지 않습니다.</p>}
      {images && ps.length === 0 && (it.kind === 'fn' || it.kind === 'label' || it.kind === 'let') && (
        <p className="small muted kr">
          {f.images.length ? '어느 이미지에도 들어가지 않았습니다. 이 함수를 부르는 곳이 없어 컴파일러가 뺐습니다.' : 'DAWN 시스템의 이미지에는 없습니다.'}
        </p>
      )}
      {ps.length > 0 && (
        <table className="src-place">
          <tbody>
            {ps.map((p) => (
              <tr key={p.image}>
                <td>{p.image === 'rom' ? 'ROM' : p.image === 'kernel' ? '커널' : '/bin/' + p.image}</td>
                <td className="addr">
                  {resident(p.image) ? (
                    <a href={`#/memory?addr=${hex4(p.addr)}`} title="메모리 탐색기에서 이 주소를 엽니다">
                      {hex4(p.addr)}
                    </a>
                  ) : (
                    hex4(p.addr)
                  )}
                </td>
                <td className="num">{num(p.words)}워드</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {ps.some((p) => !resident(p.image)) && (
        <p className="small muted kr">프로그램의 주소는 그 프로그램이 실행 중일 때만 메모리에 있습니다.</p>
      )}
    </div>
  );
}

// ── 개요 ──────────────────────────────────────────────────────────

function Outline({
  items,
  f,
  images,
  current,
  filter,
  setFilter,
  onPick,
}: {
  items: OutlineItem[];
  f: SourceFile;
  images: Map<ImageId, ImageInfo> | null;
  current: OutlineItem | null;
  filter: Filter;
  setFilter: (x: Filter) => void;
  onPick: (it: OutlineItem) => void;
}) {
  const shown = items.filter((it) =>
    filter === 'all' ? true : filter === 'code' ? (it.kind === 'fn' || it.kind === 'label') && !isDataItem(it) : it.kind !== 'fn' && (it.kind !== 'label' || isDataItem(it)),
  );
  const counts = {
    code: items.filter((it) => (it.kind === 'fn' || it.kind === 'label') && !isDataItem(it)).length,
    data: items.filter((it) => it.kind !== 'fn' && (it.kind !== 'label' || isDataItem(it))).length,
  };
  const multi = f.images.length > 1;
  const listRef = useRef<HTMLDivElement>(null);
  // 고른 항목이 목록 안에서 보이도록 (목록만 굴린다: 오른쪽 칸 전체가 움직이면 위의 정보가 가려진다)
  useEffect(() => {
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>('.on');
    if (!list || !el) return;
    const top = el.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + el.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + el.offsetHeight - list.clientHeight;
  }, [current, filter]);
  return (
    <div className="panel src-panel src-outline">
      <h3>
        개요 <span className="muted">outline</span>
        <span className="aside">
          <span className="seg small">
            <button className={filter === 'code' ? 'on' : ''} onClick={() => setFilter('code')}>
              코드 {counts.code}
            </button>
            <button className={filter === 'data' ? 'on' : ''} onClick={() => setFilter('data')}>
              자료 {counts.data}
            </button>
            <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
              전부
            </button>
          </span>
        </span>
      </h3>
      {multi && images && (
        <p className="small muted kr src-strip-cap">
          칸마다 이미지 하나: 채워진 칸 = 그 이미지에 들어감. 순서 {f.images.map((id) => (id === 'kernel' ? '커널' : id)).join(' · ')}
        </p>
      )}
      <div className="src-ol" ref={listRef}>
        {shown.length === 0 && <p className="small muted kr">없음</p>}
        {shown.map((it) => {
          const ps = images ? placements(it, f, images) : [];
          return (
            <button key={it.kind + it.name + it.line} className={'src-oi' + (current === it ? ' on' : '') + (images && ps.length === 0 && (it.kind === 'fn' || it.kind === 'let') && f.images.length ? ' pruned' : '')} onClick={() => onPick(it)}>
              <span className={'src-kind k-' + it.kind}>{KIND_LABEL[it.kind]}</span>
              <span className="src-oi-name">{it.name}</span>
              {multi ? (
                <span className="src-strip" title={ps.map((p) => `${p.image}: ${hex4(p.addr)} · ${p.words}워드`).join('\n') || '들어간 이미지 없음'}>
                  {f.images.map((id) => (
                    <i key={id} className={ps.some((p) => p.image === id) ? 'in' : ''} />
                  ))}
                </span>
              ) : ps.length ? (
                <span className="src-oi-addr">
                  <span className="addr">{hex4(ps[0].addr)}</span>
                  <span className="num">{num(ps[0].words)}</span>
                </span>
              ) : (
                <span className="src-oi-addr muted">{it.kind === 'const' || it.kind === 'equ' ? it.detail.slice(0, 14) : ''}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
