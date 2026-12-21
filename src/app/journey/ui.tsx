/**
 * Journey 본문에서 쓰는 작은 부품:
 *  <T k="bit">비트</T>   용어 (영어 원어를 함께 보여 주고 용어집으로 이어짐)
 *  <Sec n={0} kind="why">  장의 한 구역 (화면에 나타나면 '본 구역'으로 기록)
 *  <Depth min="standard">  선택한 깊이 이상에서만 보이는 내용
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { TERM } from './glossary';
import { markSeen, SECTION_TITLES, sectionId, useJourney, type SectionKind } from './progress';
import { DEPTHS, showsAt, type Depth as DepthId } from './exercises';

/** 용어: 한국어 낱말 뒤에 영어 원어를 작게. 장마다 처음 나올 때 씁니다. */
export function T({ k, children }: { k: string; children?: ReactNode }) {
  const t = TERM.get(k);
  if (!t) return <>{children}</>;
  return (
    <a className="jr-term" href={`#/journey/glossary?k=${k}`} title={`${t.ko} (${t.en}): ${t.def}`}>
      {children ?? t.ko}
      <span className="jr-term-en" lang="en">
        {t.en}
      </span>
    </a>
  );
}

const KIND_NO: Record<SectionKind, number> = { why: 1, concept: 2, try: 3, practice: 4, recap: 5 };

/** 장의 한 구역. 화면 위쪽 60% 안으로 들어오면 본 것으로 기록합니다. */
export function Sec({ n, kind, title, children }: { n: number; kind: SectionKind; title?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const id = sectionId(n, kind);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          markSeen(id);
          io.disconnect();
        }
      },
      { rootMargin: '0px 0px -40% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [id]);
  return (
    <section ref={ref} id={id} className={'jr-sec jr-' + kind}>
      <div className="sec">
        <span className="sec-no">
          {n}.{KIND_NO[kind]}
        </span>
        <h2 className="kr">{title ?? SECTION_TITLES[kind]}</h2>
        <span className="sec-aside kr">{SECTION_TITLES[kind]}</span>
      </div>
      {children}
    </section>
  );
}

/** 선택한 깊이가 min 이상일 때만 보이는 내용. 표시를 붙여 어느 깊이의 내용인지 알립니다. */
export function Depth({ min, children, inline }: { min: DepthId; children: ReactNode; inline?: boolean }) {
  const j = useJourney();
  if (!showsAt(min, j.depth)) return null;
  if (min === 'beginner') return <>{children}</>;
  const d = DEPTHS.find((x) => x.id === min)!;
  if (inline) return <>{children}</>;
  return (
    <div className={'jr-depth jr-depth-' + min}>
      <span className="jr-depth-tag kr">{d.label}</span>
      {children}
    </div>
  );
}

export function DepthTag({ d }: { d: DepthId }) {
  const x = DEPTHS.find((y) => y.id === d)!;
  return <span className={'jr-dtag jr-dtag-' + d + ' kr'}>{x.label}</span>;
}

/** 실제 컴퓨터의 다른 화면으로 가는 링크 (본문 안). */
export function Go({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="jr-go" href={href}>
      {children} <span aria-hidden>→</span>
    </a>
  );
}

/** 본문 옆 작은 도표/숫자 상자. */
export function Fig({ caption, children }: { caption?: ReactNode; children: ReactNode }) {
  return (
    <figure className="jr-fig">
      {children}
      {caption && <figcaption className="kr">{caption}</figcaption>}
    </figure>
  );
}
