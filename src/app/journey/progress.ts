/**
 * Journey 진행 상황. 이 브라우저의 localStorage에만 저장합니다 (서버 없음).
 *  - 본 구역(seen): 장의 각 구역이 화면에 나타난 적이 있는가 → "방문함"
 *  - 실습(ex): 시도 횟수, 연 힌트 수, 해답을 본 적, 통과 여부와 마지막 작업
 *  - 깊이(depth)와 마지막으로 본 장(last) → "이어서 하기"
 * "방문함"과 "완료함"은 따로 셉니다: 읽기만 한 장은 완료가 아닙니다.
 */
import { useSyncExternalStore } from 'react';
import { CHAPTERS, exercisesOf, PROVIDERS, type Depth } from './exercises';
import type { Circuit } from '../lib/lab';

export interface ExState {
  attempts: number;
  /** 연 힌트 수 (0–5). */
  hints: number;
  passed?: boolean;
  passedAt?: number;
  /** 해답 넣기를 누른 적이 있음 (통과해도 따로 표시). */
  solutionShown?: boolean;
  /** 마지막 작업: 회로, 코드, 카드 순서, 비트 값. */
  work?: unknown;
  /** 통과했을 때의 작업 (회로는 다음 실습의 부품이 됩니다). */
  passedWork?: unknown;
}

export interface JourneyState {
  v: 1;
  depth: Depth;
  seen: Record<string, number>;
  ex: Record<string, ExState>;
  last?: { chapter: number; at: number };
  /** 처음 연 때. */
  started?: number;
  /** 모두 지우거나 파일에서 가져온 때. 이보다 앞선 기록은 합칠 때 버립니다. */
  resetAt?: number;
}

const KEY = 'fz.journey.v1';
const fresh = (): JourneyState => ({ v: 1, depth: 'beginner', seen: {}, ex: {} });

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** 저장된 글(localStorage나 내보낸 파일)을 읽는다. 진행 상황이 아니면 null. */
export function parseJourney(text: string): JourneyState | null {
  try {
    const j = JSON.parse(text) as JourneyState;
    if (!isRecord(j) || j.v !== 1 || !isRecord(j.ex) || !isRecord(j.seen)) return null;
    if (!Object.values(j.ex).every((e) => isRecord(e) && typeof e.attempts === 'number' && typeof e.hints === 'number')) return null;
    if (j.last !== undefined && !(isRecord(j.last) && CHAPTERS[j.last.chapter])) delete j.last;
    if (!['beginner', 'standard', 'advanced'].includes(j.depth)) j.depth = 'beginner';
    return j;
  } catch {
    return null;
  }
}

function load(): JourneyState {
  try {
    const s = localStorage.getItem(KEY);
    return (s && parseJourney(s)) || fresh();
  } catch {
    return fresh();
  }
}

let state: JourneyState = typeof localStorage === 'undefined' ? fresh() : load();
const listeners = new Set<() => void>();

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* 저장할 수 없으면 이 탭 안에서만 기억합니다 */
  }
}

export function update(f: (s: JourneyState) => JourneyState): void {
  state = f(state);
  save();
  for (const l of listeners) l();
}

export function subscribe(l: () => void): () => void {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      state = load();
      l();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener('storage', onStorage);
  };
}

export function useJourney(): JourneyState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export const getJourney = () => state;

// ── 바꾸기 ───────────────────────────────────────────────────────

export function setDepth(depth: Depth): void {
  update((s) => ({ ...s, depth }));
}

export function markSeen(id: string): void {
  if (state.seen[id]) return;
  update((s) => ({ ...s, seen: { ...s.seen, [id]: Date.now() }, started: s.started ?? Date.now() }));
}

export function markChapter(chapter: number): void {
  if (state.last?.chapter === chapter) return;
  update((s) => ({ ...s, last: { chapter, at: Date.now() }, started: s.started ?? Date.now() }));
}

const exOf = (s: JourneyState, id: string): ExState => s.ex[id] ?? { attempts: 0, hints: 0 };

export function patchEx(id: string, f: (e: ExState) => ExState): void {
  update((s) => ({ ...s, ex: { ...s.ex, [id]: f(exOf(s, id)) } }));
}

export function saveWork(id: string, work: unknown): void {
  patchEx(id, (e) => ({ ...e, work }));
}

export function recordAttempt(id: string, passed: boolean, work: unknown): void {
  patchEx(id, (e) => ({
    ...e,
    attempts: e.attempts + 1,
    work,
    ...(passed ? { passed: true, passedAt: e.passedAt ?? Date.now(), passedWork: work } : {}),
  }));
}

export function openHint(id: string, level: number): void {
  patchEx(id, (e) => ({ ...e, hints: Math.max(e.hints, Math.min(5, level)) }));
}

export function markSolutionShown(id: string): void {
  patchEx(id, (e) => ({ ...e, solutionShown: true }));
}

export function resetExercise(id: string): void {
  patchEx(id, (e) => ({ ...e, work: undefined }));
}

/** 내보내기 파일의 내용. */
export const exportJourney = (): string => JSON.stringify(state, null, 2);

/** 지금의 진행 상황을 파일에서 읽은 것으로 바꾼다. */
export function importJourney(next: JourneyState): void {
  update(() => ({ ...next, resetAt: Date.now() }));
}

function mergeEx(a: ExState, b: ExState): ExState {
  const [main, other] = b.attempts > a.attempts ? [b, a] : [a, b];
  const out: ExState = { ...main, hints: Math.max(a.hints, b.hints) };
  if (a.solutionShown || b.solutionShown) out.solutionShown = true;
  if (a.passed || b.passed) {
    out.passed = true;
    out.passedAt = Math.min(a.passedAt ?? Infinity, b.passedAt ?? Infinity);
    out.passedWork = main.passedWork ?? other.passedWork;
  }
  return out;
}

/**
 * 두 기록(이 브라우저, 자동 저장 파일)을 합친다. 한쪽에서 통과했거나 본 것은 남는다.
 * honourReset이면, 다른 쪽에서 모두 지운 뒤의 기록이 그보다 앞선 기록을 대신한다.
 */
export function mergeJourney(mine: JourneyState, theirs: JourneyState, honourReset: boolean): JourneyState {
  const r1 = mine.resetAt ?? 0;
  const r2 = theirs.resetAt ?? 0;
  if (honourReset && r1 !== r2) return r1 > r2 ? mine : theirs;
  const seen = { ...theirs.seen };
  for (const [k, t] of Object.entries(mine.seen)) seen[k] = Math.min(t, seen[k] ?? Infinity);
  const ex = { ...theirs.ex };
  for (const [k, e] of Object.entries(mine.ex)) ex[k] = ex[k] ? mergeEx(e, ex[k]) : e;
  const out: JourneyState = { ...theirs, ...mine, depth: mine.started ? mine.depth : theirs.depth, seen, ex };
  const last = (mine.last?.at ?? 0) >= (theirs.last?.at ?? 0) ? mine.last : theirs.last;
  if (last) out.last = last;
  const started = Math.min(mine.started ?? Infinity, theirs.started ?? Infinity);
  if (started !== Infinity) out.started = started;
  if (r1 || r2) out.resetAt = Math.max(r1, r2);
  return out;
}

export function resetAll(): void {
  update(() => ({ ...fresh(), resetAt: Date.now() }));
}

// ── 읽기 ─────────────────────────────────────────────────────────

/** 학습자가 통과시킨 부품 회로 (실습 id → 회로). */
export function passedCircuits(s: JourneyState): Record<string, Circuit | undefined> {
  const out: Record<string, Circuit | undefined> = {};
  for (const e of PROVIDERS) {
    const x = s.ex[e.id];
    if (x?.passed && x.passedWork && typeof x.passedWork === 'object') out[e.id] = x.passedWork as Circuit;
  }
  return out;
}

export interface ChapterProgress {
  /** 본 구역 수 / 전체 구역 수. */
  seen: number;
  sections: number;
  /** 이 깊이의 실습 중 통과한 수. */
  passed: number;
  total: number;
  visited: boolean;
  completed: boolean;
  /** 남은 시간 (분, 읽기 + 남은 실습). */
  minutesLeft: number;
  minutesTotal: number;
}

/** 장마다 같은 다섯 구역: 왜 → 개념 → 해 보기 → 실습 → 정리. */
export const SECTION_KINDS = ['why', 'concept', 'try', 'practice', 'recap'] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];
export const SECTION_TITLES: Record<SectionKind, string> = { why: '왜', concept: '개념', try: '해 보기', practice: '실습', recap: '정리' };
export const sectionId = (n: number, k: SectionKind) => `ch${n}.${k}`;
const SECTION_IDS: Record<number, string[]> = Object.fromEntries(CHAPTERS.map((c) => [c.n, SECTION_KINDS.map((k) => sectionId(c.n, k))]));

export function chapterProgress(s: JourneyState, n: number): ChapterProgress {
  const meta = CHAPTERS[n];
  const exs = exercisesOf(n, s.depth);
  const passed = exs.filter((e) => s.ex[e.id]?.passed).length;
  const ids = SECTION_IDS[n] ?? [];
  const seen = ids.filter((id) => s.seen[id]).length;
  const anySeen = Object.keys(s.seen).some((k) => k.startsWith(`ch${n}.`));
  const reading = meta.reading[s.depth];
  const readLeft = ids.length ? Math.round(reading * (1 - seen / ids.length)) : anySeen ? 0 : reading;
  const exLeft = exs.filter((e) => !s.ex[e.id]?.passed).reduce((t, e) => t + e.minutes, 0);
  const exTotal = exs.reduce((t, e) => t + e.minutes, 0);
  return {
    seen,
    sections: ids.length,
    passed,
    total: exs.length,
    visited: anySeen || s.last?.chapter === n,
    completed: exs.length > 0 && passed === exs.length,
    minutesLeft: readLeft + exLeft,
    minutesTotal: reading + exTotal,
  };
}
