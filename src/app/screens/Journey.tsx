/**
 * Journey 모드: 컴퓨터가 태어나는 과정을 0장(비트)부터 8장(응용 프로그램)까지.
 *   #/journey             개요 (깊이, 이어서 하기, 장 목록과 진행 상황)
 *   #/journey/3           3장 (?sec=practice 로 구역, ?resume=1 로 처음 안 본 구역)
 *   #/journey/glossary    용어집 (?k=nand 로 그 용어)
 * 장 본문의 데모와 실습은 Sandbox·Explorer 화면과 같은 엔진(게이트 시뮬레이터, CPU, 어셈블러, 컴파일러, DAWN)을 씁니다.
 */
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { useRoute } from '../router';
import { AutosaveControls } from '../journey/AutosaveBanner';
import { CHAPTERS, DEPTHS, EXERCISES, exercisesOf } from '../journey/exercises';
import { TERMS, type Term } from '../journey/glossary';
import {
  chapterProgress,
  exportJourney,
  importJourney,
  parseJourney,
  markChapter,
  resetAll,
  SECTION_KINDS,
  SECTION_TITLES,
  sectionId,
  setDepth,
  useJourney,
  type JourneyState,
  type SectionKind,
} from '../journey/progress';
import { Chapter0, Chapter1, Chapter2, Chapter3, Chapter4 } from '../journey/chaptersA';
import { Chapter5, Chapter6, Chapter7, Chapter8 } from '../journey/chaptersB';

const BODIES: ComponentType[] = [Chapter0, Chapter1, Chapter2, Chapter3, Chapter4, Chapter5, Chapter6, Chapter7, Chapter8];

export default function Journey() {
  const route = useRoute();
  const sub = route.parts[1];
  if (sub === 'glossary') return <Glossary k={route.query.k} />;
  const n = sub === undefined ? NaN : Number(sub);
  if (Number.isInteger(n) && n >= 0 && n < CHAPTERS.length) return <ChapterPage n={n} sec={route.query.sec} resume={route.query.resume === '1'} />;
  return <Overview />;
}

// ── 공통 ─────────────────────────────────────────────────────────

function DepthPicker({ compact }: { compact?: boolean }) {
  const j = useJourney();
  const cur = DEPTHS.find((d) => d.id === j.depth)!;
  return (
    <div className={'jr-depthpick' + (compact ? ' compact' : '')}>
      <span className="label kr">깊이</span>
      <div className="seg" role="radiogroup" aria-label="깊이">
        {DEPTHS.map((d) => (
          <button key={d.id} role="radio" aria-checked={j.depth === d.id} className={'kr' + (j.depth === d.id ? ' on' : '')} onClick={() => setDepth(d.id)} title={d.desc}>
            {d.label}
            {!compact && <span className="jr-depthpick-en"> {d.en}</span>}
          </button>
        ))}
      </div>
      {!compact && <span className="small muted kr">{cur.desc}</span>}
    </div>
  );
}

/** 다섯 구역을 다섯 비트처럼: 본 구역은 1(주홍), 아직은 0. */
function SectionBits({ s, n }: { s: JourneyState; n: number }) {
  return (
    <span className="jr-secbits" aria-label={`${SECTION_KINDS.filter((k) => s.seen[sectionId(n, k)]).length} / 5 구역을 봄`}>
      {SECTION_KINDS.map((k) => (
        <i key={k} className={s.seen[sectionId(n, k)] ? 'on' : ''} title={SECTION_TITLES[k] + (s.seen[sectionId(n, k)] ? ': 봄' : ': 아직')} />
      ))}
    </span>
  );
}

function statusOf(s: JourneyState, n: number): { text: string; cls: string } {
  const p = chapterProgress(s, n);
  if (p.completed) return { text: '완료', cls: 'done' };
  if (p.visited) return { text: '방문함', cls: 'visited' };
  return { text: '', cls: '' };
}

const scrollToSection = (n: number, k: SectionKind) => document.getElementById(sectionId(n, k))?.scrollIntoView({ block: 'start' });

// ── 개요 ─────────────────────────────────────────────────────────

function Overview() {
  const j = useJourney();
  const rows = CHAPTERS.map((c) => ({ c, p: chapterProgress(j, c.n) }));
  const passed = rows.reduce((t, r) => t + r.p.passed, 0);
  const total = rows.reduce((t, r) => t + r.p.total, 0);
  const seen = rows.reduce((t, r) => t + r.p.seen, 0);
  const left = rows.reduce((t, r) => t + r.p.minutesLeft, 0);
  const all = rows.reduce((t, r) => t + r.p.minutesTotal, 0);
  const withSolution = EXERCISES.filter((e) => j.ex[e.id]?.passed && j.ex[e.id]?.solutionShown).length;
  const last = j.last ? CHAPTERS[j.last.chapter] : undefined;
  const firstOpen = rows.find((r) => !r.p.completed)?.c;
  return (
    <div className="page-inner jr-page">
      <header className="jr-hero">
        <span className="label">Journey · 여정</span>
        <h1 className="kr">컴퓨터가 태어나는 과정</h1>
        <p className="jr-hero-en" lang="en">
          From a single bit to an entire world.
        </p>
        <p className="jr-hero-lede kr">
          아홉 장에 걸쳐 0과 1에서 출발해 게이트, 덧셈기, 기억 소자, CPU, 기계어, 컴파일러, 운영체제, 응용 프로그램까지 차례로 올라갑니다. 장마다 직접 만들고, 만든 것은 이 컴퓨터의 진짜 부품과
          프로그램으로 돌려서 채점합니다.
        </p>
      </header>

      <section className="jr-start">
        <div className="jr-start-main">
          {last ? (
            <>
              <span className="label kr">이어서 하기</span>
              <a className="btn primary jr-resume" href={`#/journey/${last.n}?resume=1`}>
                {last.n}장 {last.title} →
              </a>
              <span className="small muted kr">마지막으로 본 장입니다. 아직 안 본 구역부터 엽니다.</span>
            </>
          ) : (
            <>
              <span className="label kr">시작하기</span>
              <a className="btn primary jr-resume" href="#/journey/0">
                0장 비트부터 →
              </a>
              <span className="small muted kr">어느 장이든 바로 가도 됩니다. 잠긴 장은 없습니다.</span>
            </>
          )}
          {last && firstOpen && firstOpen.n !== last.n && (
            <a className="small kr" href={`#/journey/${firstOpen.n}`}>
              아직 다 하지 않은 첫 장: {firstOpen.n}장 {firstOpen.title}
            </a>
          )}
        </div>
        <DepthPicker />
      </section>

      <table className="grid jr-toc">
        <thead>
          <tr>
            <th className="kr">장</th>
            <th className="kr">제목</th>
            <th className="kr">이 장의 질문</th>
            <th className="kr">구역</th>
            <th className="kr">실습</th>
            <th className="kr r">남은 시간</th>
            <th className="kr">상태</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ c, p }) => {
            const st = statusOf(j, c.n);
            const sol = exercisesOf(c.n, j.depth).filter((e) => j.ex[e.id]?.passed && j.ex[e.id]?.solutionShown).length;
            return (
              <tr key={c.n} className={st.cls} onClick={() => (location.hash = `#/journey/${c.n}`)}>
                <td className="num jr-toc-n">
                  {c.n} <span className="muted">{c.layer}</span>
                </td>
                <td>
                  <a className="kr jr-toc-title" href={`#/journey/${c.n}`} onClick={(e) => e.stopPropagation()}>
                    {c.title}
                  </a>
                  <span className="jr-toc-en" lang="en">
                    {c.en}
                  </span>
                </td>
                <td className="kr jr-toc-q">{c.question}</td>
                <td>
                  <SectionBits s={j} n={c.n} />
                </td>
                <td className="num">
                  {p.passed} / {p.total}
                  {sol > 0 && <span className="small muted kr"> (해답 {sol})</span>}
                </td>
                <td className="num r kr">{p.minutesLeft > 0 ? `약 ${p.minutesLeft}분` : '—'}</td>
                <td className={'kr jr-toc-st ' + st.cls}>{st.text}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <td />
            <td className="kr">모두</td>
            <td className="small muted kr">이 깊이({DEPTHS.find((d) => d.id === j.depth)!.label})에서 보이는 실습 기준</td>
            <td className="num">
              {seen} / {CHAPTERS.length * 5}
            </td>
            <td className="num">
              {passed} / {total}
              {withSolution > 0 && <span className="small muted kr"> (해답 {withSolution})</span>}
            </td>
            <td className="num r kr">
              약 {left}분 <span className="muted">/ {all}분</span>
            </td>
            <td />
          </tr>
        </tfoot>
      </table>

      <div className="jr-how">
        <section>
          <h2 className="kr">진행 방식</h2>
          <ol className="prose kr">
            <li>장마다 다섯 구역입니다: 왜 → 개념 → 해 보기 → 실습 → 정리. 구역이 화면에 나타나면 "본 구역"으로 기록됩니다 (위 표의 칸 다섯 개).</li>
            <li>
              "방문함"과 "완료"는 다릅니다. 읽기만 한 장은 방문함이고, 그 깊이의 실습을 모두 통과해야 완료입니다. 해답 넣기로 통과한 실습은 통과로 세되 따로 표시합니다.
            </li>
            <li>실습은 모양이 아니라 동작으로 채점합니다. 회로는 모든 입력이나 정해진 시험 순서로, 프로그램은 CPU와 운영체제에서 실제로 실행해서 결과를 봅니다.</li>
            <li>
              쌓아 올리기: 1–3장에서 통과한 회로는 다음 실습의 부품 상자에 "내 것"으로 들어가고, 실제로 여러분의 회로로 시뮬레이션됩니다. 아직 통과하지 않은 부품은 "기준"이라고 표시된 기준
              칩으로 대신합니다. 그래서 어느 장부터 시작해도 됩니다.
            </li>
            <li>막히면 힌트를 한 단계씩 여세요. 다섯 단계이고, 방향 → 핵심 생각 → 거의 답 순서입니다.</li>
          </ol>
        </section>
        <section>
          <h2 className="kr">다른 두 모드</h2>
          <p className="prose kr">
            Journey, Sandbox, Explorer는 같은 엔진의 세 창입니다. 여기서 만든 게이트를 시뮬레이션하는 시뮬레이터가 <a href="#/lab">회로 실험실</a>(Sandbox)의 것이고, 실습 프로그램을 돌리는
            CPU와 운영체제가 <a href="#/computer">가상 컴퓨터</a>와 <a href="#/">계층 지도</a>(Explorer)의 것입니다.
          </p>
          <p className="prose kr">
            모르는 낱말은 <a href="#/journey/glossary">용어집</a>에 한국어와 영어 원어로 모아 두었습니다 ({TERMS.length}개).
          </p>
        </section>
        <section>
          <h2 className="kr">알려 둘 것</h2>
          <ul className="prose kr jr-honest">
            <li>남은 시간은 글의 양과 실습 수로 정한 예상치입니다. 사람이 실제로 걸린 시간을 잰 값이 아닙니다.</li>
            <li>이 과정은 아직 실제 초심자를 대상으로 한 사용자 테스트를 거치지 않았습니다. 설명이 어렵거나 막히는 곳이 있을 수 있습니다.</li>
            <li>진행 상황은 이 브라우저(localStorage)에 자동으로 저장되고 어디로도 보내지 않습니다.</li>
          </ul>
        </section>
        <section>
          <h2 className="kr">진행 상황 옮기기</h2>
          <p className="prose kr">
            파일로 내보내 두면 사이트 데이터를 지운 뒤에도, 다른 기기나 브라우저에서도 가져와 이어 할 수 있습니다. 파일에는 본 구역, 실습 기록, 만든 회로와 코드가 들어갑니다. IDE의 파일과 가상 컴퓨터의
            디스크는 들어가지 않습니다.
          </p>
          <AutosaveControls />
          <ProgressFile />
          <ResetAll />
        </section>
      </div>
    </div>
  );
}

function ProgressFile() {
  const [message, setMessage] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const save = () => {
    const url = URL.createObjectURL(new Blob([exportJourney()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `from-zero-progress-${new Date().toLocaleDateString('sv')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage(`${a.download} 파일로 내보냈습니다.`);
  };
  const open = async (file: File) => {
    const next = parseJourney(await file.text());
    if (!next) return setMessage('FROM ZERO의 진행 상황 파일이 아닙니다. 아무것도 바꾸지 않았습니다.');
    if (!confirm('이 브라우저의 진행 상황을 파일의 내용으로 바꿀까요? 지금 기록은 사라집니다.')) return;
    importJourney(next);
    setMessage('가져왔습니다.');
  };
  return (
    <p className="small">
      <button className="btn small" onClick={save}>
        내보내기
      </button>{' '}
      <button className="btn small" onClick={() => input.current?.click()}>
        가져오기
      </button>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void open(file);
        }}
      />{' '}
      <span className="kr" role="status">
        {message}
      </span>
    </p>
  );
}

function ResetAll() {
  const [done, setDone] = useState(false);
  return (
    <p className="small">
      <button
        className="btn small ghost"
        onClick={() => {
          if (confirm('여정의 진행 상황(본 구역, 실습 기록, 만든 회로와 코드)을 모두 지울까요? 되돌릴 수 없습니다.')) {
            resetAll();
            setDone(true);
          }
        }}
      >
        진행 상황 모두 지우기
      </button>
      {done && <span className="muted kr"> 지웠습니다.</span>}
    </p>
  );
}

// ── 장 ───────────────────────────────────────────────────────────

function ChapterPage({ n, sec, resume }: { n: number; sec?: string; resume: boolean }) {
  const j = useJourney();
  const meta = CHAPTERS[n];
  const Body = BODIES[n];
  const p = chapterProgress(j, n);
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => markChapter(n), [n]);

  // 장을 열면: 요청한 구역(sec) → 이어서 하기(처음 안 본 구역) → 맨 위.
  // resume은 처음 연 순간의 기록으로 정합니다 (열자마자 '본 구역'이 바뀌므로).
  const seenAtOpen = useMemo(() => ({ ...j.seen }), [n]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const kind = (SECTION_KINDS as readonly string[]).includes(sec ?? '')
      ? (sec as SectionKind)
      : resume
        ? SECTION_KINDS.find((k) => !seenAtOpen[sectionId(n, k)])
        : undefined;
    const t = window.setTimeout(() => {
      if (kind && kind !== 'why') scrollToSection(n, kind);
      else top.current?.closest('.page')?.scrollTo({ top: 0 });
    }, 30);
    return () => clearTimeout(t);
  }, [n, sec, resume, seenAtOpen]);

  return (
    <div className="page-inner jr-page jr-chapter">
      <nav className="jr-rail kr" aria-label="장 목록">
        <a className="jr-rail-home" href="#/journey">
          ← 여정 개요
        </a>
        <ol>
          {CHAPTERS.map((c) => {
            const st = statusOf(j, c.n);
            return (
              <li key={c.n} className={(c.n === n ? 'cur ' : '') + st.cls}>
                <a href={`#/journey/${c.n}`}>
                  <span className="num jr-rail-n">{c.n}</span>
                  <span className="jr-rail-t">{c.title}</span>
                  <span className={'jr-rail-st ' + st.cls} aria-label={st.text}>
                    {st.cls === 'done' ? '●' : st.cls === 'visited' ? '◐' : ''}
                  </span>
                </a>
                {c.n === n && (
                  <ul className="jr-rail-secs">
                    {SECTION_KINDS.map((k, i) => (
                      <li key={k} className={j.seen[sectionId(n, k)] ? 'seen' : ''}>
                        <button onClick={() => scrollToSection(n, k)}>
                          <span className="num">
                            {n}.{i + 1}
                          </span>{' '}
                          {SECTION_TITLES[k]}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
        <a className="jr-rail-gl" href="#/journey/glossary">
          용어집
        </a>
        <p className="small muted jr-rail-legend">● 완료 · ◐ 방문함</p>
      </nav>

      <main className="jr-main">
        <div ref={top} />
        <header className="jr-ch-head">
          <span className="label">
            {n}장 · {meta.layer} · {meta.en}
          </span>
          <h1 className="kr">{meta.title}</h1>
          <p className="jr-ch-q kr">{meta.question}</p>
          <div className="jr-ch-meta">
            <span className="small kr">
              읽기 약 {meta.reading[j.depth]}분 · 실습 {p.total}개 ({p.passed}개 통과) · 남은 약 {p.minutesLeft}분
            </span>
            <SectionBits s={j} n={n} />
            <span className="grow" />
            <DepthPicker compact />
          </div>
        </header>
        <Body />
      </main>
    </div>
  );
}

// ── 용어집 ───────────────────────────────────────────────────────

function Glossary({ k }: { k?: string }) {
  const [q, setQ] = useState('');
  const norm = q.trim().toLowerCase();
  const hit = (t: Term) => !norm || t.ko.toLowerCase().includes(norm) || t.en.toLowerCase().includes(norm) || t.def.toLowerCase().includes(norm);
  const list = TERMS.filter(hit);
  useEffect(() => {
    if (!k) return;
    const t = window.setTimeout(() => document.getElementById('term-' + k)?.scrollIntoView({ block: 'center' }), 30);
    return () => clearTimeout(t);
  }, [k]);
  return (
    <div className="page-inner jr-page jr-glossary">
      <a className="small kr" href="#/journey">
        ← 여정 개요
      </a>
      <header className="jr-ch-head">
        <span className="label">Glossary · 용어집</span>
        <h1 className="kr">용어집</h1>
        <p className="jr-ch-q kr">본문에서 밑줄 친 낱말은 여기로 옵니다. 정의는 이 컴퓨터(Z16 CPU, DAWN 운영체제)에서의 뜻을 기준으로 썼습니다.</p>
        <input className="field jr-gl-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="찾기: 한국어, 영어, 정의" aria-label="용어 찾기" />
      </header>
      {CHAPTERS.map((c) => {
        const ts = list.filter((t) => t.ch === c.n);
        if (!ts.length) return null;
        return (
          <section key={c.n} className="jr-gl-ch">
            <div className="sec">
              <span className="sec-no">{c.n}</span>
              <h2 className="kr">
                <a href={`#/journey/${c.n}`}>{c.title}</a>
              </h2>
              <span className="sec-aside">{c.en}</span>
            </div>
            <dl className="jr-gl">
              {ts.map((t) => (
                <div key={t.k} id={'term-' + t.k} className={'jr-gl-item' + (t.k === k ? ' hl' : '')}>
                  <dt>
                    <span className="kr">{t.ko}</span> <span className="jr-gl-en" lang="en">{t.en}</span>
                  </dt>
                  <dd className="kr">
                    {t.def}
                    {t.see && (
                      <>
                        {' '}
                        <a href={t.see.href}>{t.see.text} →</a>
                      </>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        );
      })}
      {!list.length && <p className="kr muted">"{q}"와 맞는 용어가 없습니다.</p>}
    </div>
  );
}
