/**
 * End-to-end tests: the built app in headless Chromium, driven the way a
 * person uses it — clicking, typing on the virtual keyboard, reading what the
 * screens show. Run with `npm run test:e2e` (needs Playwright and its
 * Chromium: `npm i -D playwright && npx playwright install chromium`).
 *
 * Every check reads a result the machine computed in the page: the shell's
 * output comes from DAWN running on the CPU in a web worker, the IDE's output
 * from the compiled program, the truth table from the gate simulator.
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Playwright is loaded with require so that it can come from a global install.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const { chromium } = createRequire(import.meta.url)('playwright') as { chromium: Any };

const BASE = process.env.FZ_E2E_URL ?? 'http://127.0.0.1:4173/';
let browser: Any;
const problems: string[] = [];

async function open(route: string, viewport = { width: 1440, height: 900 }): Promise<Any> {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.on('pageerror', (e: Error) => problems.push(`${route}: page error: ${e.message}`));
  page.on('console', (m: Any) => {
    if (m.type() === 'error') problems.push(`${route}: console error: ${m.text()}`);
  });
  page.on('dialog', (d: Any) => d.accept());
  await page.goto(BASE + '#' + route);
  return page;
}

const mirror = (page: Any): Promise<string> => page.locator('.vm-mirror').textContent().then((s: string | null) => s ?? '');

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
});

/** Each screen's own page title (h1). The previous screen can stay in the page for a moment, so wait for this one. */
const TITLES: Record<string, RegExp> = {
  '/': /한 개의 비트에서/,
  '/journey': /컴퓨터가 태어나는 과정/,
  '/journey/0': /비트/,
  '/journey/3': /기억하는 회로/,
  '/journey/4': /CPU/,
  '/journey/8': /응용 프로그램/,
  '/journey/glossary': /용어집/,
  '/lab': /회로 실험실/,
  '/alu': /ALU/,
  '/memory': /메모리/,
  '/cpu': /Z16 CPU/,
  '/ide': /IDE/,
  '/trace': /let result = 13 \+ 7;/,
  '/computer': /가상 컴퓨터/,
  '/sources': /소스/,
};

async function show(page: Any, route: string): Promise<void> {
  await page.goto(BASE + '#' + route);
  await page.locator('h1', { hasText: TITLES[route] }).first().waitFor({ state: 'attached', timeout: 20_000 });
  // two animation frames: the screen has been laid out and painted
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

describe('the app in a browser', () => {
  it('every screen opens and shows its title, without errors', async () => {
    const page = await open('/');
    for (const r of ['/', '/journey', '/journey/0', '/journey/4', '/journey/8', '/journey/glossary', '/lab', '/alu', '/memory', '/cpu', '/ide', '/trace', '/computer', '/sources']) {
      await show(page, r);
      expect(await page.locator('h1').count(), r).toBeGreaterThan(0);
    }
    expect(problems).toEqual([]);
  });

  it('the computer boots DAWN to the shell, and a command typed on its keyboard runs', async () => {
    const page = await open('/computer');
    await expect.poll(() => mirror(page), { timeout: 90_000, interval: 500 }).toContain('/home>');
    await page.locator('.vm-screen').click();
    await page.keyboard.type('fib 10');
    await page.keyboard.press('Enter');
    await expect.poll(() => mirror(page), { timeout: 60_000, interval: 300 }).toContain('F(10) = 55');
    // ls lists the real directory on the disk
    await page.keyboard.type('ls /bin');
    await page.keyboard.press('Enter');
    await expect.poll(() => mirror(page), { timeout: 30_000, interval: 300 }).toMatch(/serpent/);
    expect(problems).toEqual([]);
  });

  it('two tabs: the first keeps the saved disk, the second runs a copy in memory and says so', async () => {
    const prompt = /\/home>\s*$/;
    const run = async (page: Any, cmd: string, until: RegExp) => {
      await page.locator('.vm-screen').click();
      await page.keyboard.type(cmd);
      await page.keyboard.press('Enter');
      await expect.poll(() => mirror(page), { timeout: 30_000, interval: 300 }).toMatch(until);
    };
    const saveState = (page: Any) => page.locator('.disk-save').getAttribute('data-unsaved');

    const a = await open('/computer');
    await expect.poll(() => mirror(a), { timeout: 90_000, interval: 500 }).toMatch(prompt);
    const b = await a.context().newPage();
    b.on('pageerror', (e: Error) => problems.push(`second tab: page error: ${e.message}`));
    await b.goto(BASE + '#/computer');
    await expect.poll(() => mirror(b), { timeout: 90_000, interval: 500 }).toMatch(prompt);
    expect(await saveState(b)).toBe('memory');
    expect(await b.locator('.disk-save').textContent()).toContain('저장되지 않습니다');
    expect(await saveState(a)).not.toBe('memory');

    await run(b, 'echo written in b > b.txt', /> b\.txt\n\/home>\s*$/);
    await run(a, 'echo written in a > a.txt', /> a\.txt\n\/home>\s*$/);
    await expect.poll(() => saveState(a), { timeout: 20_000, interval: 200 }).toBe('0');

    // Close the first tab; the second, reloaded, now owns the disk and finds only what the first saved.
    await a.close();
    await b.reload();
    await expect.poll(() => mirror(b), { timeout: 90_000, interval: 500 }).toMatch(prompt);
    expect(await saveState(b)).not.toBe('memory');
    await run(b, 'cat a.txt', /written in a\n\/home>\s*$/);
    await run(b, 'cat b.txt', /b\.txt: no such file or directory\n\/home>\s*$/);
    expect(problems).toEqual([]);
  });

  it('the IDE compiles a SEED program and runs it on the CPU', async () => {
    const page = await open('/ide?file=ex:fib.sd');
    await page.getByRole('button', { name: '▶ 실행' }).click();
    await expect
      .poll(() => page.locator('.console-out').textContent(), { timeout: 60_000, interval: 300 })
      .toContain('fib(14) = 377');
    expect(problems).toEqual([]);
  });

  it('the circuit lab computes a NAND circuit: XOR truth table, a switch lights the lamp, a ring oscillator is reported', async () => {
    const page = await open('/lab?ex=xor4');
    await page.getByRole('button', { name: '진리표 만들기' }).click();
    const rows: string[][] = await page
      .locator('table.tt tbody tr')
      .evaluateAll((trs: Element[]) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? '')));
    expect(rows.length).toBe(4);
    for (const [a, b, y] of rows) expect(+y, `${a} xor ${b}`).toBe(+a ^ +b);

    const lampOn = () => page.locator('[data-part="y"]').evaluate((e: Element) => !!e.querySelector('.on'));
    expect(await lampOn()).toBe(false);
    await page.locator('[data-part="a"]').click();
    await expect.poll(lampOn, { timeout: 5_000 }).toBe(true);
    await page.locator('[data-part="b"]').click();
    await expect.poll(lampOn, { timeout: 5_000 }).toBe(false);

    const ring = await open('/lab?ex=ring');
    await ring.getByText('진동: 안정되지 않는 되먹임 고리').waitFor({ timeout: 10_000 });
    expect(problems).toEqual([]);
  });

  it('13 + 7: the trace compiles, runs and prints 20; a new sum is recompiled and rerun', async () => {
    const page = await open('/trace');
    await expect.poll(() => page.locator('.trace-out').textContent(), { timeout: 60_000, interval: 300 }).toContain('13 + 7 = 20');
    await page.fill('input[aria-label="왼쪽 수"]', '30000');
    await page.fill('input[aria-label="오른쪽 수"]', '30000');
    await page.getByRole('button', { name: '컴파일하고 다시 실행' }).click();
    // 16비트 부호 있는 덧셈: 60000은 표현할 수 없어 -5536이 된다 (V 플래그)
    await expect
      .poll(() => page.locator('.trace-out').textContent(), { timeout: 60_000, interval: 300 })
      .toContain('30000 + 30000 = -5536');
    expect(problems).toEqual([]);
  });

  it('Journey: an exercise is graded by what the answer does, and the result is kept', async () => {
    const page = await open('/journey/0?sec=practice');
    const ex = page.locator('[id="ex-ch0.13"]');
    await ex.scrollIntoViewIfNeeded();
    await ex.locator('[title^="3번 비트"]').click(); // 8
    await ex.locator('[title^="2번 비트"]').click(); // + 4 = 12
    await ex.getByRole('button', { name: '확인하기' }).click();
    await ex.locator('.jr-result').getByText('아직 맞지 않습니다.').waitFor({ timeout: 10_000 });
    await ex.locator('[title^="0번 비트"]').click(); // + 1 = 13
    await ex.getByRole('button', { name: '확인하기' }).click();
    await ex.locator('.jr-result').getByText('통과했습니다.').waitFor({ timeout: 10_000 });

    await page.reload();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('fz.journey.v1') ?? '{}').ex?.['ch0.13']);
    expect(saved).toMatchObject({ attempts: 2, passed: true, work: 13 });
    await page.goto(BASE + '#/journey');
    await page.locator('.jr-toc').waitFor();
    expect(await page.locator('.jr-toc').textContent()).toContain('방문함');
    expect(problems).toEqual([]);
  });

  it('Journey: progress is exported to a file and imported after it was cleared', async () => {
    const page = await open('/journey/0?sec=practice');
    const ex = page.locator('[id="ex-ch0.13"]');
    for (const bit of [3, 2, 0]) await ex.locator(`[title^="${bit}번 비트"]`).click();
    await ex.getByRole('button', { name: '확인하기' }).click();
    await ex.locator('.jr-result').getByText('통과했습니다.').waitFor({ timeout: 10_000 });
    await page.goto(BASE + '#/journey');
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '내보내기' }).click()]);
    const file = await download.path();
    const passed = () => page.evaluate(() => JSON.parse(localStorage.getItem('fz.journey.v1') ?? '{}').ex?.['ch0.13']?.passed);
    await page.getByRole('button', { name: '진행 상황 모두 지우기' }).click();
    expect(await passed()).toBeUndefined();
    await page.locator('input[type="file"]').setInputFiles(file);
    await page.getByText('가져왔습니다.').waitFor();
    expect(await passed()).toBe(true);
    expect(problems).toEqual([]);
  });

  it('Journey: progress is written to the chosen file by itself, and read back from it', async () => {
    const page = await open('/journey/0?sec=practice');
    // The system file dialogs cannot be driven from a test: hand out a file in the browser's private storage instead.
    await page.addInitScript(() => {
      const file = async () => (await navigator.storage.getDirectory()).getFileHandle('p.json', { create: true });
      Object.assign(window, { showSaveFilePicker: file, showOpenFilePicker: async () => [await file()] });
      Object.assign(FileSystemFileHandle.prototype, { queryPermission: async () => 'granted', requestPermission: async () => 'granted' });
    });
    await page.goto(BASE + '#/journey');
    await page.reload();
    const inFile = () =>
      page.evaluate(async () => {
        const h = await (await navigator.storage.getDirectory()).getFileHandle('p.json', { create: true });
        return JSON.parse((await (await h.getFile()).text()) || '{}').ex?.['ch0.13'];
      });
    await page.getByRole('button', { name: '새 파일에 자동 저장' }).click();
    await page.getByText('자동 저장 중').waitFor();
    await page.goto(BASE + '#/journey/0?sec=practice');
    const ex = page.locator('[id="ex-ch0.13"]');
    for (const bit of [3, 2, 0]) await ex.locator(`[title^="${bit}번 비트"]`).click();
    await ex.getByRole('button', { name: '확인하기' }).click();
    await expect.poll(async () => (await inFile())?.passed).toBe(true);
    // The browser's own copy is lost; the chosen file brings it back.
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('fz.journey.v1') ?? '{}').ex?.['ch0.13']?.passed))
      .toBe(true);
    expect((await inFile()).passed).toBe(true);
    expect(problems).toEqual([]);
  });

  it('a narrow window (760 px) does not scroll sideways on the main screens', async () => {
    const page = await open('/', { width: 760, height: 900 });
    for (const r of ['/', '/journey', '/journey/3', '/lab', '/computer', '/trace']) {
      await show(page, r);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(over, r).toBeLessThanOrEqual(0);
    }
  });
});
