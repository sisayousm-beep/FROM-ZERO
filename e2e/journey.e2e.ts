/**
 * The whole course in a real browser, in order (spec §32): one learner goes
 * through chapters 0–8 at the deepest level and does all exercises.
 *
 * For every exercise: checking the untouched start must fail and say why,
 * the five hints open one at a time, and the finished work must pass. Seven
 * exercises are done the way a learner does them (clicking bits and dots,
 * wiring, typing words and code, typing in the shell); the others use the
 * "insert the answer" button. The grading always happens in the page, on
 * the real engines. Results go to docs/results/journey.md.
 *
 * This checks that the course works. It does not show that a beginner
 * understands it: no beginner has tried it yet.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { CHAPTERS, EXERCISES, exercisesOf, type AsmEx, type CircuitEx, type Exercise, type PixelEx, type RamEx, type ShellEx, type WordsEx } from '../src/app/journey/exercises';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const { chromium } = createRequire(import.meta.url)('playwright') as { chromium: Any };
const BASE = process.env.FZ_E2E_URL ?? 'http://127.0.0.1:4173/';
let browser: Any;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

/** Do the exercise by hand, the way a learner would. */
const BY_HAND: Partial<Record<string, (page: Any, box: Any, e: Exercise) => Promise<void>>> = {
  'ch0.13': async (_p, box) => {
    for (const place of [8, 4, 1]) await box.locator(`.bit[title$="(자리 값 ${place})"]`).click();
  },
  'ch0.pixels': async (_p, box, e) => {
    const rows = (e as PixelEx).rows;
    for (let y = 0; y < 8; y++) for (let b = 7; b >= 0; b--) if ((rows[y] >> b) & 1) await box.locator(`button[aria-label="${y + 1}번째 줄, 자리 값 ${1 << b}"]`).click();
  },
  'ch1.not': async (page, box, e) => {
    // put a NAND on the board and drag the three wires
    const c = e as CircuitEx;
    await box.locator('.jr-palette .pal-item', { hasText: 'NAND' }).first().click();
    const pin = (part: string, side: 'in' | 'out', n: number) => box.locator(`[data-pin="${part}:${side}:${n}"]`);
    const g = await box.locator('[data-part]').evaluateAll((els: Element[], fixed: string[]) => els.map((x) => x.getAttribute('data-part')!).find((id) => !fixed.includes(id)), c.start.parts.map((p) => p.id));
    for (const [from, to] of [
      [pin('i_a', 'out', 0), pin(g, 'in', 0)],
      [pin('i_a', 'out', 0), pin(g, 'in', 1)],
      [pin(g, 'out', 0), pin('o_y', 'in', 0)],
    ]) {
      const [a, b] = [await from.boundingBox(), await to.boundingBox()];
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
      await page.mouse.up();
    }
  },
  'ch3.ram': async (_p, box, e) => {
    const x = e as RamEx;
    const at = [0, 0, 0]; // address, data, WE
    const put = async (label: string, i: number, bits: number, v: number) => {
      for (let b = 0; b < bits; b++) if (((at[i] ^ v) >> b) & 1) await box.locator(`.bit[title="${label} ${b}번 비트"]`).click();
      at[i] = v;
    };
    await put('WE (쓰기)', 2, 1, 1);
    for (const [a, v] of Object.entries(x.cells)) {
      await put('주소', 0, 3, +a);
      await put('데이터', 1, 4, v);
      await box.getByRole('button', { name: '클록 한 번' }).click();
    }
    await put('WE (쓰기)', 2, 1, 0);
    await put('주소', 0, 3, x.read);
  },
  'ch4.words': async (_p, box, e) => {
    await box.locator('textarea').fill((e as WordsEx).solution);
  },
  'ch5.sum3': async (page, box, e) => {
    await box.locator('.cm-content').click();
    await page.keyboard.press('Control+A');
    await page.keyboard.insertText((e as AsmEx).solution);
  },
  'ch7.shell': async (page, box, e) => {
    await box.locator('.vm-screen').click();
    for (const line of (e as ShellEx).solution) {
      await page.keyboard.type(line);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(300);
    }
  },
};

it('walks chapters 0 to 8 in order, fails, asks for hints and passes every exercise', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(String(e)));
  page.on('console', (m: Any) => m.type() === 'error' && errors.push(m.text()));
  page.on('dialog', (d: Any) => d.accept());
  const t0 = Date.now();
  await page.goto(BASE + '#/journey');
  await page.getByRole('radio', { name: /깊이/ }).click();
  await page.getByRole('link', { name: '0장 비트부터 →' }).click();

  const rows: string[] = [];
  for (const ch of CHAPTERS) {
    await page.locator('h1', { hasText: ch.title }).waitFor();
    for (const kind of ['why', 'concept', 'try', 'practice', 'recap']) {
      await page.locator(`[id="ch${ch.n}.${kind}"]`).scrollIntoViewIfNeeded();
      await page.locator(`[id="ch${ch.n}.${kind}"]`).evaluate((el: Element) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(80);
    }
    await expect.poll(() => page.locator('.jr-rail-secs .seen').count(), { timeout: 10_000 }).toBe(5);

    for (const e of exercisesOf(ch.n)) {
      const box = page.locator(`[id="ex-${e.id}"]`);
      await box.scrollIntoViewIfNeeded();
      if (e.kind === 'shell') await expect.poll(async () => />\s*$/.test((await box.locator('.vm-mirror').textContent().catch(() => '')) ?? ''), { timeout: 25_000 }).toBe(true);
      const check = async () => {
        await box.getByRole('button', { name: '확인하기' }).click();
        await box.locator('.jr-ex-bar .btn.primary', { hasText: '확인하기' }).waitFor({ timeout: 60_000 });
        await box.locator('.jr-result').waitFor();
      };

      // 1. the untouched start fails, with a reason
      await check();
      expect(await box.locator('.jr-result .note.bad').count(), `${e.id}: the start must not pass`).toBe(1);
      const problem = (await box.locator('.jr-problems li').allTextContents())[0];
      const bad = await box.locator('.jr-cases tr.no').first();
      const why: string = problem ?? ((await bad.count()) ? (await bad.locator('td').allTextContents()).slice(1, 4).join(' / ') : '');
      expect(why.length, `${e.id}: a reason is shown`).toBeGreaterThan(5);

      // 2. hints open one at a time
      for (let k = 1; k <= 5; k++) {
        await box.locator('.jr-ex-bar .btn', { hasText: '힌트' }).click();
        expect(await box.locator('.jr-hints li').count(), `${e.id}: hint ${k}`).toBe(k);
      }

      // 3. do it
      const hand = BY_HAND[e.id];
      if (hand) await hand(page, box, e);
      else await box.getByRole('button', { name: '해답 넣기' }).click();
      await check();
      for (let i = 0; e.kind === 'shell' && i < 10 && !(await box.locator('.jr-result .note.good').count()); i++) {
        await page.waitForTimeout(500);
        await check();
      }
      const result = (await box.locator('.jr-result').textContent()) ?? '';
      expect(await box.locator('.jr-result .note.good').count(), `${e.id}: ${result.slice(0, 300)}`).toBe(1);
      const status = (await box.locator('.jr-ex-status').textContent()) ?? '';
      expect(status, e.id).toBe(hand ? '통과' : '통과 (해답을 본 뒤)');
      const ms = /채점 ([\d.]+) ms/.exec(result)?.[1] ?? '-';
      rows.push(`| ${e.id} | ${e.title} | ${e.depth} | ${why.replace(/\s+/g, ' ').replace(/\|/g, '\\|').slice(0, 90)} | ${hand ? 'by hand' : 'answer inserted'} | ${ms} ms |`);
    }

    // chapter 4 shows the CPU built with the learner's own adder
    if (ch.n === 4) {
      await page.getByRole('button', { name: 'CPU 켜고 실행' }).click();
      expect(await page.locator('.jr-mine').textContent()).toMatch(/여러분이 만든 전가산기/);
      expect(await page.locator('.jr-mine-out .jr-readout').textContent()).toMatch(/20 \(0014\)/);
    }
    if (ch.n < 8) await page.locator('.jr-pager a.primary').click();
  }

  // the overview counts everything, also after a reload
  await page.locator('.jr-pager a.primary').click();
  await page.reload();
  const foot = (await page.locator('.jr-toc tfoot').textContent()) ?? '';
  expect(foot).toContain('45 / 45');
  expect(foot).toContain(`${EXERCISES.length} / ${EXERCISES.length}`);
  expect(await page.locator('.jr-toc tbody .jr-toc-st.done').count()).toBe(9);
  expect(errors).toEqual([]);
  const wall = (Date.now() - t0) / 1000;
  await ctx.close();

  const hands = Object.keys(BY_HAND).length;
  mkdirSync('docs/results', { recursive: true });
  writeFileSync(
    'docs/results/journey.md',
    [
      '# The course, walked from chapter 0 to chapter 8',
      '',
      `Written by \`npm run test:e2e\` (e2e/journey.e2e.ts) on ${new Date().toISOString().slice(0, 10)}, headless Chromium ${browser.version()}, depth "깊이" (every exercise is shown).`,
      '',
      `- Chapters: ${CHAPTERS.length} of ${CHAPTERS.length}, all 45 sections seen, all ${EXERCISES.length} exercises passed, ${wall.toFixed(1)} s`,
      `- Every exercise was first checked untouched: it failed and gave the reason in the table. Then five hints were opened one at a time.`,
      `- ${hands} exercises were done by hand (clicking, wiring, typing); the other ${EXERCISES.length - hands} with the "해답 넣기" button. All were graded in the page on the real engines.`,
      '- Errors in the browser console: 0',
      '',
      'This shows that the course works from start to end. It does not show that a beginner understands it: no beginner has tried it.',
      '',
      '| Exercise | Title | Depth | What the first check said | Finished | Grading |',
      '|---|---|---|---|---|---:|',
      ...rows,
      '',
    ].join('\n'),
  );
});
