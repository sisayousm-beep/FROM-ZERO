/**
 * Journey 화면 쪽 점검:
 *  - 본문에 쓴 용어(<T k>)는 모두 용어집에 있다
 *  - 본문, 실습, 용어집의 앱 안 링크(#/...)는 모두 실제로 있는 곳을 가리킨다
 *  - 진행 상황: '방문함'과 '완료'는 다르고, 깊이를 바꾸면 완료 기준도 바뀐다
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHAPTERS, EXERCISES, exercisesOf } from '../src/app/journey/exercises';
import { TERM, TERMS } from '../src/app/journey/glossary';
import {
  chapterProgress,
  getJourney,
  markChapter,
  exportJourney,
  importJourney,
  markSeen,
  mergeJourney,
  parseJourney,
  markSolutionShown,
  recordAttempt,
  resetAll,
  SECTION_KINDS,
  sectionId,
  setDepth,
} from '../src/app/journey/progress';
import { LAB_EXAMPLES } from '../src/app/lib/labExamples';
import { sourceByPath, symbolSource } from '../src/app/lib/sources';

const read = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const CONTENT = ['src/app/journey/chaptersA.tsx', 'src/app/journey/chaptersB.tsx'];
const LINKED = [...CONTENT, 'src/app/journey/exercises.ts', 'src/app/journey/glossary.ts', 'src/app/journey/parts.tsx', 'src/app/screens/Journey.tsx'];
const ROUTES = new Set(['/', '/journey', '/lab', '/alu', '/cpu', '/memory', '/ide', '/computer', '/trace', '/sources']);

describe('journey content', () => {
  it('every term used in the chapters is in the glossary', () => {
    const used = new Set<string>();
    for (const f of CONTENT) for (const m of read(f).matchAll(/<T k="([a-z0-9]+)"/g)) used.add(m[1]);
    expect(used.size).toBeGreaterThan(40);
    expect([...used].filter((k) => !TERM.has(k))).toEqual([]);
  });

  it('every glossary term is introduced in the text of its chapter or an earlier one', () => {
    // 용어집의 '처음 나오는 장'이 본문과 맞는지: 그 장까지의 본문에 <T k>로 나와야 합니다.
    const firstUse = new Map<string, number>();
    const src = CONTENT.map(read).join('\n');
    for (const m of src.matchAll(/export function Chapter(\d)\(\)[\s\S]*?(?=export function Chapter|$)/g)) {
      const n = Number(m[1]);
      for (const t of m[0].matchAll(/<T k="([a-z0-9]+)"/g)) if (!firstUse.has(t[1])) firstUse.set(t[1], n);
    }
    expect(firstUse.size).toBeGreaterThan(40);
    const wrong = TERMS.filter((t) => firstUse.has(t.k) && firstUse.get(t.k)! > t.ch).map((t) => `${t.k}: 용어집 ${t.ch}장, 본문 ${firstUse.get(t.k)}장`);
    expect(wrong).toEqual([]);
  });

  it('every in-app link points to something that exists', () => {
    const bad: string[] = [];
    let n = 0;
    for (const f of LINKED) {
      for (const m of read(f).matchAll(/#\/[A-Za-z0-9_\-/.?=&%]*/g)) {
        const href = m[0];
        if (href.includes('${')) continue; // 템플릿으로 만든 링크는 아래에서 따로
        n++;
        const [path, q = ''] = href.slice(1).split('?');
        const query = Object.fromEntries(q.split('&').filter(Boolean).map((kv) => kv.split('=').map(decodeURIComponent)));
        const parts = path.split('/').filter(Boolean);
        const top = '/' + (parts[0] ?? '');
        if (!ROUTES.has(top)) bad.push(`${f}: ${href} (없는 화면)`);
        if (top === '/journey' && parts[1] && parts[1] !== 'glossary' && !(Number(parts[1]) >= 0 && Number(parts[1]) < CHAPTERS.length)) bad.push(`${f}: ${href}`);
        if (top === '/journey' && parts[1] === 'glossary' && query.k && !TERM.has(query.k)) bad.push(`${f}: ${href} (없는 용어)`);
        if (top === '/lab' && query.ex && !LAB_EXAMPLES.some((x) => x.id === query.ex)) bad.push(`${f}: ${href} (없는 예제)`);
        if (top === '/sources' && query.file && !sourceByPath(query.file)) bad.push(`${f}: ${href} (없는 소스 파일)`);
        if (top === '/sources' && query.image && query.sym && !symbolSource(query.image as never, query.sym)) bad.push(`${f}: ${href} (없는 기호)`);
        if (top === '/memory' && query.addr && !/^[0-9A-Fa-f]{1,4}$/.test(query.addr)) bad.push(`${f}: ${href} (주소)`);
      }
    }
    expect(n).toBeGreaterThan(30);
    expect(bad).toEqual([]);
  });

  it('exercise links (from the definitions) resolve', () => {
    const bad = EXERCISES.filter((e) => e.link && !e.link.href.startsWith('#/')).map((e) => e.id);
    expect(bad).toEqual([]);
  });
});

describe('journey progress', () => {
  it('visited and completed are different things, and follow the chosen depth', () => {
    resetAll();
    expect(chapterProgress(getJourney(), 2)).toMatchObject({ visited: false, completed: false, seen: 0, passed: 0 });

    // 읽기만 하면: 방문함, 완료 아님
    markChapter(2);
    for (const k of SECTION_KINDS) markSeen(sectionId(2, k));
    let p = chapterProgress(getJourney(), 2);
    expect(p).toMatchObject({ visited: true, completed: false, seen: 5, sections: 5 });

    // 처음 깊이의 실습을 모두 통과하면 완료
    const beginner = exercisesOf(2, 'beginner');
    for (const e of beginner) recordAttempt(e.id, true, null);
    p = chapterProgress(getJourney(), 2);
    expect(p.completed).toBe(true);
    expect(p.passed).toBe(beginner.length);
    expect(p.minutesLeft).toBe(0);

    // 깊이를 올리면 실습이 늘어 다시 완료가 아님
    setDepth('advanced');
    p = chapterProgress(getJourney(), 2);
    expect(p.total).toBe(exercisesOf(2, 'advanced').length);
    expect(p.total).toBeGreaterThan(beginner.length);
    expect(p.completed).toBe(false);
    expect(p.minutesLeft).toBeGreaterThan(0);
    setDepth('beginner');
  });

  it('a failed attempt is counted but does not pass; the solution flag is kept separately', () => {
    resetAll();
    const id = exercisesOf(0, 'beginner')[0].id;
    recordAttempt(id, false, 12);
    expect(getJourney().ex[id]).toMatchObject({ attempts: 1, work: 12 });
    expect(getJourney().ex[id].passed).toBeUndefined();
    markSolutionShown(id);
    recordAttempt(id, true, 13);
    expect(getJourney().ex[id]).toMatchObject({ attempts: 2, passed: true, solutionShown: true, passedWork: 13 });
    resetAll();
    expect(getJourney().ex[id]).toBeUndefined();
  });

  it('exported progress can be imported again; other files are refused', () => {
    resetAll();
    const id = exercisesOf(0, 'beginner')[0].id;
    recordAttempt(id, true, 13);
    const file = exportJourney();
    resetAll();
    importJourney(parseJourney(file)!);
    expect(getJourney().ex[id]).toMatchObject({ attempts: 1, passed: true, passedWork: 13 });
    for (const bad of ['', 'null', '[]', '{"v":2,"ex":{},"seen":{}}', '{"v":1,"ex":[],"seen":{}}', '{"v":1,"ex":{"ch0.13":null},"seen":{}}']) {
      expect(parseJourney(bad), bad).toBeNull();
    }
    resetAll();
  });

  it('merging with the autosave file keeps what either side did; a reset is not undone', () => {
    const a = { v: 1 as const, depth: 'advanced' as const, started: 10, seen: { 'ch0.why': 20 }, ex: { x: { attempts: 1, hints: 2, work: 1 } } };
    const b = { v: 1 as const, depth: 'beginner' as const, started: 5, seen: { 'ch0.why': 15, 'ch1.why': 30 }, ex: { x: { attempts: 3, hints: 0, work: 2, passed: true, passedAt: 40, passedWork: 2 }, y: { attempts: 1, hints: 0 } } };
    const m = mergeJourney(a, b, true);
    expect(m).toMatchObject({ depth: 'advanced', started: 5, seen: { 'ch0.why': 15, 'ch1.why': 30 } });
    expect(m.ex.x).toMatchObject({ attempts: 3, hints: 2, work: 2, passed: true, passedAt: 40, passedWork: 2 });
    expect(m.ex.y).toBeDefined();
    const wiped = { v: 1 as const, depth: 'beginner' as const, seen: {}, ex: {}, resetAt: 100 };
    expect(mergeJourney(wiped, b, true).ex).toEqual({});
    expect(mergeJourney(b, wiped, true).ex).toEqual({});
    expect(mergeJourney(wiped, b, false).ex.x).toBeDefined(); // picking a file by hand never drops it
  });

  it('time estimates add up per chapter', () => {
    resetAll();
    for (const c of CHAPTERS) {
      const p = chapterProgress(getJourney(), c.n);
      const ex = exercisesOf(c.n, 'beginner').reduce((t, e) => t + e.minutes, 0);
      expect(p.minutesTotal).toBe(c.reading.beginner + ex);
      expect(p.minutesLeft).toBe(p.minutesTotal);
    }
  });
});
