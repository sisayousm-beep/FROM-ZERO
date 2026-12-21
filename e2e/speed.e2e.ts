/**
 * Performance in a real browser (§15): the built app in headless Chromium.
 * Run with `npm run test:e2e`; results go to docs/results/performance-browser.md.
 *
 * Every number comes from the page itself:
 *  - the home screen's self-check, which runs the engines in the page and
 *    times them with performance.now();
 *  - the Computer screen's statistics, which the virtual computer's worker
 *    measures over one-second windows of wall time (cycles, instructions,
 *    frames, how much of the time the Z16 was not idle in WAIT).
 * Only windows in which the Z16 was busy for the whole second are used, so
 * the shell waiting for a key does not count as speed.
 *
 * It is also a test: the self-check must pass in the browser, the 8 MHz
 * setting must hold 8 MHz (±5 %) while a program computes, and the
 * unlimited setting must be faster than that.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import { afterAll, beforeAll, expect, it } from 'vitest';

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

async function open(route: string): Promise<Any> {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on('dialog', (d: Any) => d.accept());
  await page.goto(BASE + '#' + route);
  return page;
}

const mirror = (page: Any): Promise<string> => page.locator('.vm-mirror').textContent().then((s: string | null) => s ?? '');

/** The Computer screen's statistics, label → text, and the number of the statistics window they come from. */
const readStats = (page: Any): Promise<Record<string, string>> =>
  page.evaluate(() => {
    const out: Record<string, string> = {};
    for (const g of document.querySelectorAll('.stat-grid')) {
      const s = [...g.children];
      for (let i = 0; i + 1 < s.length; i += 2) out[s[i].textContent!.trim()] = s[i + 1].textContent!.trim();
      const w = (g as HTMLElement).dataset.window;
      if (w !== undefined) out.window = w;
    }
    return out;
  });

/** "8.00 MHz" → 8e6, "41.2 k" → 41200, "97.5%" → 97.5 */
function num(s: string | undefined): number {
  const m = /(-?[\d.,]+)\s*([kMG]?)/.exec(s ?? '');
  if (!m) return NaN;
  return parseFloat(m[1].replace(/,/g, '')) * ({ '': 1, k: 1e3, M: 1e6, G: 1e9 } as Record<string, number>)[m[2]];
}

interface Window {
  cyclesPerSec: number;
  execPerSec: number;
  instrPerSec: number;
  fps: number;
  hostLoad: number;
}

/**
 * Collect the worker's one-second statistics windows in which the Z16 was
 * busy all the time, until `want` windows are in, the program has ended, or
 * the time is up. Windows that may have begun before this call are skipped,
 * because they can include the moment a setting was changed: the one on
 * screen, the one running now, and one more, because the page shows a new
 * window a few milliseconds after the worker starts the next one.
 */
async function busyWindows(page: Any, want: number, timeoutMs: number): Promise<Window[]> {
  const out: Window[] = [];
  const first = num((await readStats(page)).window) + 3;
  let last = first - 1;
  const end = Date.now() + timeoutMs;
  while (out.length < want && Date.now() < end) {
    const s = await readStats(page);
    if (!/fact/.test(s['실행 중인 프로그램'] ?? '')) break;
    const w = num(s.window);
    if (w > last) {
      last = w;
      if (num(s['Z16 사용률 (WAIT 제외)']) >= 99.9)
        out.push({
          cyclesPerSec: num(s['가상 시간 클록']),
          execPerSec: num(s['실행한 클록/초']),
          instrPerSec: num(s['명령/초 (IPS)']),
          fps: num(s['화면 갱신 (FPS)']),
          hostLoad: num(s['호스트(브라우저) CPU 사용']),
        });
    }
    await page.waitForTimeout(200);
  }
  return out;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

async function typeLine(page: Any, line: string): Promise<void> {
  await page.locator('.vm-screen').click();
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
}

/** How many programs the kernel has started, and which one is running now. */
async function kernel(page: Any): Promise<{ runs: number; prog: string }> {
  const s = await readStats(page);
  return { runs: num(s['실행한 프로그램']), prog: s['실행 중인 프로그램'] ?? '' };
}

/**
 * Type a command for a program and wait until the kernel has started it
 * (the program count went up and it is the running program). Returns the
 * count before, for `finished`.
 */
async function start(page: Any, line: string, prog: string): Promise<number> {
  const before = (await kernel(page)).runs;
  await typeLine(page, line);
  await expect.poll(() => kernel(page), { timeout: 20_000, interval: 50 }).toMatchObject({ runs: before + 1, prog });
  return before;
}

/** Wait until the program has ended and the shell is back (loaded again: one more program started). */
const finished = (page: Any, before: number, timeout: number) =>
  expect.poll(() => kernel(page), { timeout, interval: 100 }).toMatchObject({ runs: before + 2, prog: '/bin/sh' });

it('measures the engines and the virtual computer in the browser', async () => {
  const lines: string[] = [];

  // ── 1. the self-check on the home screen ─────────────────────────────
  const home = await open('/');
  await home.getByRole('button', { name: '자가 점검 실행', exact: true }).click();
  await home.getByText('6개 모두 통과.').waitFor({ timeout: 120_000 });
  const checks: { name: string; ok: string; detail: string; ms: string }[] = await home.evaluate(() =>
    [...document.querySelectorAll('.selfcheck-table tr')].map((tr) => {
      const td = [...tr.querySelectorAll('td')].map((d) => d.textContent!.trim());
      return { name: td[0], ok: td[1], detail: td[2], ms: td[3] };
    }),
  );
  expect(checks.map((c) => c.ok)).toEqual(Array(6).fill('통과'));
  const ua: string = await home.evaluate(() => navigator.userAgent);
  const cores: number = await home.evaluate(() => navigator.hardwareConcurrency);

  // ── 2. the virtual computer at the 8 MHz setting ─────────────────────
  const page = await open('/computer');
  await expect.poll(() => mirror(page), { timeout: 90_000, interval: 250 }).toContain('/home>');
  await page.getByRole('button', { name: '8 MHz', exact: true }).click();
  const t8 = Date.now();
  let before = await start(page, 'fact 300', '/bin/fact');
  const at8 = await busyWindows(page, 10, 30_000);
  await finished(page, before, 60_000);
  const fact8 = (Date.now() - t8) / 1000;
  expect(await mirror(page)).toContain('300! = 30605');
  expect(at8.length).toBeGreaterThanOrEqual(2);
  const mhz8 = median(at8.map((w) => w.cyclesPerSec));
  expect(Math.abs(mhz8 - 8e6) / 8e6).toBeLessThan(0.05);

  // ── 3. unlimited ("최대") ─────────────────────────────────────────────
  // `fact 300` takes a fraction of a second here, shorter than one
  // statistics window, so only its wall time is taken (three runs).
  await page.getByRole('button', { name: '최대', exact: true }).click();
  const maxRuns: number[] = [];
  for (let i = 0; i < 3; i++) {
    const t = Date.now();
    before = await start(page, 'fact 300', '/bin/fact');
    await finished(page, before, 60_000);
    maxRuns.push((Date.now() - t) / 1000);
  }
  expect(Math.max(...maxRuns)).toBeLessThan(fact8);

  // ── 4. the precise executor (microcode + NAND-gate ALU) ──────────────
  await page.getByRole('button', { name: '8 MHz', exact: true }).click();
  before = await start(page, 'fact 300', '/bin/fact');
  await page.getByRole('button', { name: '정밀 실행', exact: true }).click();
  const precise = await busyWindows(page, 3, 30_000);
  await page.getByRole('button', { name: '빠른 실행', exact: true }).click();
  await page.getByRole('button', { name: '최대', exact: true }).click();
  await finished(page, before, 60_000);
  expect(await mirror(page)).toContain('300! = 30605');
  expect(precise.length).toBeGreaterThanOrEqual(2);

  // ── write ─────────────────────────────────────────────────────────────
  const when = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const M = (v: number) => (v / 1e6).toFixed(2) + ' M';
  const K = (v: number) => (v / 1e3).toFixed(1) + ' k';
  const range = (xs: number[], f: (v: number) => string) => `${f(Math.min(...xs))} – ${f(Math.max(...xs))}`;
  lines.push(
    '# Performance — the app in a browser (headless Chromium)',
    '',
    `Measured by \`npm run test:e2e\` (e2e/speed.e2e.ts) on ${when}, against the production build served locally.`,
    `Browser: Chromium ${browser.version()} (headless), ${ua}; navigator.hardwareConcurrency = ${cores}.`,
    `Host: ${os.cpus()[0]?.model.trim()} × ${os.cpus().length}, ${(os.totalmem() / 2 ** 30).toFixed(0)} GiB RAM, ${os.type()} ${os.release()}.`,
    'This is a cloud container without a GPU, not a typical desktop; on another computer the numbers will differ.',
    'The speed of the engines themselves, measured by one script in Node and in Chromium, is in [performance.md](performance.md).',
    '',
    '## Self-check on the home screen',
    '',
    'Each check runs the engines in the page; the times are measured there with `performance.now()`.',
    '',
    '| Check | Result | What it measured | Time |',
    '|---|---|---|---|',
    ...checks.map((c) => `| ${c.name} | ${c.ok} | ${c.detail} | ${c.ms} |`),
    '',
    '## The virtual computer (Computer screen)',
    '',
    'The worker that runs the machine measures one-second windows of wall time. Only windows in which the Z16 was busy',
    'for the whole second (no `WAIT`) while `fact 300` was computing are counted; 300! has 615 digits and takes',
    '46.9 million busy cycles.',
    '',
    '| Setting | Windows | Clock (median) | Range | Instructions/s (median) | Screen frames/s | Host CPU |',
    '|---|---|---|---|---|---|---|',
    `| 8 MHz (fast executor, paced) | ${at8.length} | **${M(mhz8)}Hz** | ${range(at8.map((w) => w.cyclesPerSec), M)} | ${M(median(at8.map((w) => w.instrPerSec)))} | ${median(at8.map((w) => w.fps)).toFixed(0)} | ${median(at8.map((w) => w.hostLoad)).toFixed(0)} % |`,
    `| 정밀 실행 (microcode + NAND-gate ALU) | ${precise.length} | **${K(median(precise.map((w) => w.cyclesPerSec)))}Hz** | ${range(precise.map((w) => w.cyclesPerSec), K)} | ${K(median(precise.map((w) => w.instrPerSec)))} | ${median(precise.map((w) => w.fps)).toFixed(0)} | ${median(precise.map((w) => w.hostLoad)).toFixed(0)} % |`,
    '',
    'Wall time for `fact 300`, from pressing Enter until the page shows the shell running again (the page is read every',
    `100 ms, so these are accurate to about 0.1 s): ${fact8.toFixed(1)} s at 8 MHz (46.9 million cycles take 5.86 s at exactly 8 MHz); ` +
      `${maxRuns.map((x) => x.toFixed(2) + ' s').join(', ')} at 최대. Inside the machine, from Enter to the prompt takes about`,
    '0.16 s on the same engine (performance.md); the rest of the time at 최대 is the page: typing the keys, the worker’s',
    'frames and the 100 ms reading interval.',
    '',
    'At 최대 the clock is not paced, so while the machine waits (`WAIT`) it skips straight to its next timer tick: virtual',
    'time then runs far faster than real time, and programs that pace themselves by the 60 Hz timer (the two games) run',
    'too fast to play. The Computer screen therefore shows two rates: virtual time (가상 시간 클록) and cycles actually',
    'executed (실행한 클록/초).',
    '',
  );
  mkdirSync('docs/results', { recursive: true });
  writeFileSync('docs/results/performance-browser.md', lines.join('\n'));
  console.log(lines.join('\n'));
}, 400_000);
