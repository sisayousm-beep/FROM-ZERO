/**
 * 장 본문이 함께 쓰는 틀: 실습 목록, 정리, 데모 상자.
 */
import { lazy, Suspense, type ReactNode } from 'react';
import { CHAPTERS, EXERCISES, exercisesOf, showsAt } from './exercises';
import { useJourney } from './progress';
import { ExerciseView } from './tasks';
import { Sec } from './ui';

const LayerDemo = lazy(() => import('../screens/home/LayerDemos'));

/** 실습 번호는 깊이와 상관없이 장 안에서 고정 (예: 2.3). */
export const exNo = (id: string) => {
  const e = EXERCISES.find((x) => x.id === id)!;
  const inCh = EXERCISES.filter((x) => x.chapter === e.chapter);
  return `${e.chapter}.${inCh.indexOf(e) + 1}`;
};

export function Practice({ n, children }: { n: number; children?: ReactNode }) {
  const j = useJourney();
  const all = exercisesOf(n);
  const list = all.filter((e) => showsAt(e.depth, j.depth));
  const hidden = all.length - list.length;
  return (
    <Sec n={n} kind="practice" title="직접 만들기">
      {children && <div className="prose kr">{children}</div>}
      {list.map((e) => (
        <ExerciseView key={e.id} ex={e} no={exNo(e.id)} />
      ))}
      {hidden > 0 && (
        <p className="small muted kr jr-hidden">
          이 장에는 실습이 {hidden}개 더 있습니다. 위쪽의 깊이를 {j.depth === 'beginner' ? '보통이나 깊이' : '깊이'}로 바꾸면 보입니다.
        </p>
      )}
    </Sec>
  );
}

/** 해 보기: 홈 화면의 그 층 데모를 그대로 씁니다 (같은 엔진). */
export function Demo({ n, layer, children, extra }: { n: number; layer: number; children?: ReactNode; extra?: ReactNode }) {
  return (
    <Sec n={n} kind="try" title="해 보기">
      {children && <div className="prose kr">{children}</div>}
      <div className="jr-demo">
        <Suspense fallback={<p className="small muted kr">데모를 불러오는 중…</p>}>
          <LayerDemo layer={layer} />
        </Suspense>
      </div>
      {extra}
    </Sec>
  );
}

export function Recap({ n, points, more }: { n: number; points: ReactNode[]; more: { text: string; href: string }[] }) {
  const next = CHAPTERS[n + 1];
  const prev = CHAPTERS[n - 1];
  return (
    <Sec n={n} kind="recap" title="정리">
      <ul className="jr-recap kr">
        {points.map((p, i) => (
          <li key={i}>{p}</li>
        ))}
      </ul>
      <div className="jr-more kr">
        <span className="label">이 컴퓨터에서 더 보기</span>
        {more.map((m) => (
          <a key={m.href} href={m.href}>
            {m.text} →
          </a>
        ))}
      </div>
      <nav className="jr-pager kr">
        {prev ? (
          <a href={`#/journey/${prev.n}`} className="btn ghost">
            ← {prev.n}장 {prev.title}
          </a>
        ) : (
          <a href="#/journey" className="btn ghost">
            ← 여정 처음
          </a>
        )}
        <span className="grow" />
        {next ? (
          <a href={`#/journey/${next.n}`} className="btn primary">
            {next.n}장 {next.title} →
          </a>
        ) : (
          <a href="#/journey" className="btn primary">
            여정 돌아보기 →
          </a>
        )}
      </nav>
    </Sec>
  );
}
