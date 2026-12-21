/**
 * 실습 하나의 틀: 목표 → 작업 → 확인하기 → 결과(사례별) → 힌트(다섯 단계) /
 * 처음으로 / 해답 넣기. 시도 횟수, 연 힌트, 해답을 본 적은 진행 기록에 남습니다.
 */
import { useState, type ReactNode } from 'react';
import type { CaseResult } from './grade';
import type { Exercise } from './exercises';
import { markSolutionShown, openHint, recordAttempt, useJourney } from './progress';
import { DepthTag } from './ui';

export interface GradeView {
  ok: boolean;
  summary: string;
  problems: string[];
  cases: (CaseResult & { show?: () => void })[];
  /** 결과 아래에 붙일 것 (실행 기록, 화면 등). */
  extra?: ReactNode;
  /** 채점에 걸린 시간 (ms, 이 브라우저에서 잰 값). */
  ms?: number;
}

export interface ShellProps {
  ex: Exercise;
  no: string;
  /** 작업 영역 (회로 판, 편집기 등). */
  children: ReactNode;
  /** 채점: 학습자의 지금 작업을 실제 엔진으로 돌려 본다. */
  check: () => GradeView | Promise<GradeView>;
  /** 지금 작업 (통과하면 그대로 저장되어 다음 실습에 쓰임). */
  work: () => unknown;
  reset: () => void;
  solve: () => void;
  /** 확인 버튼 옆의 설명 (예: '256가지 입력을 모두 시험합니다'). */
  checkNote?: ReactNode;
  wide?: boolean;
}

export function ExerciseShell({ ex, no, children, check, work, reset, solve, checkNote, wide }: ShellProps) {
  const j = useJourney();
  const st = j.ex[ex.id] ?? { attempts: 0, hints: 0 };
  const [result, setResult] = useState<GradeView | null>(null);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);

  const run = async () => {
    setBusy(true);
    // 채점이 무거울 수 있으니(컴퓨터를 켜서 실행) 먼저 "채점 중"을 그린다
    await new Promise((r) => setTimeout(r, 20));
    const t0 = performance.now();
    let g: GradeView;
    try {
      g = await check();
    } catch (e) {
      g = { ok: false, summary: '채점 중에 오류가 났습니다.', problems: [String((e as Error)?.message ?? e)], cases: [] };
    }
    g.ms = performance.now() - t0;
    recordAttempt(ex.id, g.ok, work());
    setResult(g);
    setStale(false);
    setBusy(false);
  };

  const hints = ex.hints.slice(0, st.hints);
  const status = st.passed ? (st.solutionShown ? '통과 (해답을 본 뒤)' : '통과') : st.attempts ? `시도 ${st.attempts}번` : '아직 시도하지 않음';

  return (
    <article className={'jr-ex' + (st.passed ? ' passed' : '') + (wide ? ' wide' : '')} id={'ex-' + ex.id}>
      <header className="jr-ex-head">
        <span className="jr-ex-no num">실습 {no}</span>
        <h3 className="kr">{ex.title}</h3>
        <DepthTag d={ex.depth} />
        <span className="jr-ex-min kr">약 {ex.minutes}분</span>
        <span className="grow" />
        <span className={'jr-ex-status kr' + (st.passed ? ' ok' : '')}>{status}</span>
      </header>
      <p className="jr-ex-goal kr">{ex.goal}</p>
      {ex.link && (
        <p className="jr-ex-link small kr">
          이 컴퓨터에서: <a href={ex.link.href}>{ex.link.text}</a>
        </p>
      )}
      <div className="jr-ex-work" onInput={() => result && setStale(true)} onPointerUp={() => result && setStale(true)}>
        {children}
      </div>
      <div className="jr-ex-bar">
        <button className="btn primary" onClick={run} disabled={busy}>
          {busy ? '채점 중…' : '확인하기'}
        </button>
        {checkNote && <span className="small muted kr">{checkNote}</span>}
        <span className="grow" />
        <button className="btn" onClick={() => openHint(ex.id, st.hints + 1)} disabled={st.hints >= 5} title="힌트는 방향 → 핵심 생각 → 거의 답 순서로 열립니다">
          힌트 {st.hints}/5{st.hints < 5 ? ' 더 보기' : ''}
        </button>
        <button
          className="btn ghost"
          onClick={() => {
            if (confirm('처음 상태로 되돌릴까요? 지금 작업은 사라집니다.')) {
              reset();
              setResult(null);
            }
          }}
        >
          처음으로
        </button>
        <button
          className="btn ghost"
          onClick={() => {
            if (!st.solutionShown && !confirm('해답을 넣을까요? 지금 작업 대신 해답이 들어가고, 진행 기록에 "해답을 봄"이 남습니다.')) return;
            markSolutionShown(ex.id);
            solve();
            setResult(null);
          }}
        >
          해답 넣기
        </button>
      </div>
      {hints.length > 0 && (
        <ol className="jr-hints kr">
          {hints.map((h, i) => (
            <li key={i}>
              <span className="jr-hint-lv num">{i + 1}</span>
              {h}
            </li>
          ))}
        </ol>
      )}
      {result && <ResultView g={result} stale={stale} hintsLeft={5 - st.hints} />}
    </article>
  );
}

function ResultView({ g, stale, hintsLeft }: { g: GradeView; stale: boolean; hintsLeft: number }) {
  const bad = g.cases.filter((c) => !c.ok).length;
  return (
    <div className={'jr-result' + (stale ? ' stale' : '')} aria-live="polite">
      <div className={'note ' + (g.ok ? 'good' : 'bad')}>
        <b>{g.ok ? '통과했습니다.' : '아직 맞지 않습니다.'}</b> {g.summary}
        {g.ms !== undefined && <span className="small muted num"> · 채점 {g.ms < 10 ? g.ms.toFixed(1) : Math.round(g.ms)} ms</span>}
        {stale && <span className="small kr"> · 확인한 뒤에 작업이 바뀌었습니다</span>}
      </div>
      {g.problems.length > 0 && (
        <ul className="jr-problems kr">
          {g.problems.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      )}
      {g.cases.length > 0 && (
        <table className="grid jr-cases">
          <thead>
            <tr>
              <th />
              <th className="kr">시험</th>
              <th className="kr">기대</th>
              <th className="kr">결과</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {g.cases.map((c, i) => (
              <tr key={i} className={c.ok ? 'ok' : 'no'}>
                <td className="jr-mark">{c.ok ? '✓' : '✗'}</td>
                <td className="kr">{c.label}</td>
                <td className="num kr">{c.expected}</td>
                <td className="num kr">{c.actual}</td>
                <td>
                  {c.show && (
                    <button className="btn small ghost" onClick={c.show}>
                      판에서 보기
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!g.ok && (
        <p className="small muted kr jr-next">
          {bad > 0 ? `틀린 ${bad}개의 사례를 보고, 그 경우에 무엇이 달라야 하는지 생각해 보세요.` : '위의 문제를 먼저 고치세요.'}
          {hintsLeft > 0 ? ' 막히면 힌트를 하나 더 여세요.' : ' 힌트를 모두 열었습니다. 해답을 넣고 한 줄씩 따라가 봐도 됩니다.'}
        </p>
      )}
      {g.extra}
    </div>
  );
}
