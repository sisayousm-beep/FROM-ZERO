/**
 * Load time, game frame rate, memory and long-run stability (spec §15), in
 * headless Chromium on the built app.
 *
 *   npm run soak -- 60        run the virtual computer for 60 minutes
 *   FZ_DIST=dir npm run soak  measure another build
 *
 * 1. Load time: cold loads (a new browser context each time) of the home
 *    screen and of the Computer screen up to the shell prompt, first as is,
 *    then with an emulated slow network and a 4x slower main thread.
 * 2. Soak: one page keeps the virtual computer running. Each round computes
 *    100!, writes a file and reads it back, plays serpent, plays bricks, and
 *    quits to the shell. A round passes only if every result is right.
 *    Statistics come from the worker's one-second windows; memory comes from
 *    the page's JavaScript heap after a garbage collection (DevTools
 *    protocol) and from the RSS of the renderer process, which holds the
 *    page and the worker together.
 *
 * The result goes to docs/results/soak.md. Nothing here is estimated: a
 * number that could not be read is written as "-".
 */
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const { chromium } = createRequire(import.meta.url)('playwright');
const MINUTES = Number(process.argv[2] ?? 60);
const DIST = path.resolve(process.env.FZ_DIST ?? 'dist');
const OUT = process.env.FZ_OUT ?? 'docs/results/soak.md';
if (!existsSync(path.join(DIST, 'index.html'))) throw new Error('no build in ' + DIST + ': run `npx vite build` first');

// ── server: gzip, like an ordinary static host ──
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml' };
const zipped = new Map();
const server = createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  const file = path.join(DIST, rel);
  if (!file.startsWith(DIST) || !existsSync(file)) return void res.writeHead(404).end();
  const ext = path.extname(file);
  const zip = /\.(html|js|css|svg)$/.test(ext);
  if (!zipped.has(file)) zipped.set(file, zip ? gzipSync(readFileSync(file)) : readFileSync(file));
  res.writeHead(200, {
    'Content-Type': TYPES[ext] ?? 'application/octet-stream',
    ...(zip ? { 'Content-Encoding': 'gzip' } : {}),
  });
  res.end(zipped.get(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

const chrome = await chromium.launchServer();
const browser = await chromium.connect(chrome.wsEndpoint());

const median = (xs) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return NaN;
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const min = (xs) => Math.min(...xs.filter(Number.isFinite));
const max = (xs) => Math.max(...xs.filter(Number.isFinite));
const f = (x, d = 0) => (Number.isFinite(x) ? x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '-');

const mirror = async (page) => (await page.locator('.vm-mirror').textContent()) ?? '';
const atPrompt = (s) => /\/[^\s>]*>\s*$/.test(s);
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out: ' + what);
    await new Promise((r) => setTimeout(r, 50));
  }
}

// ── 1. load time ────────────────────────────────────────────────
async function load(route, ready, slow) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  if (slow) {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6e6 / 8), uploadThroughput: 750e3 / 8 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  const t0 = performance.now();
  await page.goto(BASE + '#' + route, { waitUntil: 'commit' });
  await ready(page);
  const readyMs = performance.now() - t0;
  await page.waitForLoadState('load');
  const m = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const all = [nav, ...performance.getEntriesByType('resource')];
    return {
      load: nav.loadEventEnd,
      fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? NaN,
      bytes: all.reduce((t, e) => t + (e.transferSize || 0), 0),
      files: all.length,
    };
  });
  await ctx.close();
  return { ...m, ready: readyMs };
}
const homeReady = (page) => page.locator('h1').first().waitFor({ state: 'visible' });
const shellReady = (page) => until(async () => (await page.locator('.vm-mirror').count()) && atPrompt(await mirror(page)), 120_000, 'shell prompt');

async function loads(route, ready, slow, n) {
  const rs = [];
  for (let i = 0; i < n; i++) rs.push(await load(route, ready, slow));
  return { fcp: median(rs.map((r) => r.fcp)), load: median(rs.map((r) => r.load)), ready: median(rs.map((r) => r.ready)), bytes: median(rs.map((r) => r.bytes)), files: median(rs.map((r) => r.files)), n };
}
console.log('load times…');
const L = {
  home: await loads('/', homeReady, false, 5),
  computer: await loads('/computer', shellReady, false, 5),
  homeSlow: await loads('/', homeReady, true, 3),
  computerSlow: await loads('/computer', shellReady, true, 3),
};
console.log(JSON.stringify(L));

// ── 2. soak ─────────────────────────────────────────────────────
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('dialog', (d) => d.accept());
await page.goto(BASE + '#/computer');
await shellReady(page);

const readStats = () =>
  page.evaluate(() => {
    const out = {};
    for (const g of document.querySelectorAll('.stat-grid')) {
      const s = [...g.children];
      for (let i = 0; i + 1 < s.length; i += 2) out[s[i].textContent.trim()] = s[i + 1].textContent.trim();
      if (g.dataset.window !== undefined) out.window = g.dataset.window;
    }
    return out;
  });
const num = (s) => {
  const m = /(-?[\d.,]+)\s*([kMG]?)/.exec(s ?? '');
  return m ? parseFloat(m[1].replace(/,/g, '')) * { '': 1, k: 1e3, M: 1e6, G: 1e9 }[m[2]] : NaN;
};
async function rafRate(ms) {
  return page.evaluate(
    (ms) =>
      new Promise((done) => {
        let n = 0;
        const t0 = performance.now();
        const tick = (t) => (t - t0 < ms ? (n++, requestAnimationFrame(tick)) : done((n * 1000) / (t - t0)));
        requestAnimationFrame(tick);
      }),
    ms,
  );
}

/** RSS of this browser's renderer processes (KiB). */
function rendererRss() {
  let rss = 0;
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const cmd = readFileSync(`/proc/${d}/cmdline`, 'utf8');
      if (!cmd.includes('--type=renderer')) continue;
      let p = d;
      for (let i = 0; i < 6 && p !== String(chrome.process().pid); i++) p = /PPid:\s+(\d+)/.exec(readFileSync(`/proc/${p}/status`, 'utf8'))?.[1] ?? '1';
      if (p === String(chrome.process().pid)) rss += Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${d}/status`, 'utf8'))?.[1] ?? 0);
    } catch {
      /* the process has gone */
    }
  }
  return rss;
}
const heap = await ctx.newCDPSession(page);
async function memory() {
  await heap.send('HeapProfiler.collectGarbage');
  const { usedSize } = await heap.send('Runtime.getHeapUsage');
  return { js: usedSize / 1048576, rss: rendererRss() / 1024 };
}

async function command(line, ms = 60_000) {
  await page.locator('.vm-screen').click();
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  await until(async () => atPrompt(await mirror(page)), ms, line);
  return mirror(page);
}

/** Play a game for `ms`, pressing `keys` in turn; returns the busy statistics windows seen while it ran. */
async function play(name, begin, keys, every, ms) {
  await page.locator('.vm-screen').click();
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await until(async () => (await readStats())['실행 중인 프로그램'] === '/bin/' + name, 20_000, name + ' starts');
  await page.waitForTimeout(500);
  if (begin) await page.keyboard.press(begin);
  const seen = [];
  const skip = num((await readStats()).window) + 2;
  let last = skip;
  const end = Date.now() + ms;
  const raf = rafRate(Math.min(5000, ms - 1000));
  for (let i = 0; Date.now() < end; i++) {
    await page.keyboard.press(keys[i % keys.length]);
    await page.waitForTimeout(every);
    const s = await readStats();
    const w = num(s.window);
    if (w > last && s['실행 중인 프로그램'] === '/bin/' + name) {
      last = w;
      seen.push({ fps: num(s['화면 갱신 (FPS)']), mhz: num(s['가상 시간 클록']) / 1e6, busy: num(s['Z16 사용률 (WAIT 제외)']), host: num(s['호스트(브라우저) CPU 사용']) });
    }
  }
  const rafFps = await raf;
  for (let i = 0; i < 4 && !atPrompt(await mirror(page)); i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
  }
  await until(async () => atPrompt(await mirror(page)), 10_000, name + ' quits');
  return { seen, rafFps };
}

let fact = 1n;
for (let i = 2n; i <= 100n; i++) fact *= i;
const FACT = fact.toString();

const rounds = [];
const t0 = Date.now();
// The page shows the device's 16-bit tick register, which wraps every 65,536 ticks
// (18.2 minutes): add up the differences between readings, each less than one turn.
let lastTick = num((await readStats())['타이머 틱 (60 Hz)']);
let tickTotal = 0;
const addTicks = (now) => {
  tickTotal += (now - lastTick + 65536) % 65536;
  lastTick = now;
  return tickTotal;
};
const mem0 = await memory();
const errorsAt = () => errors.length;
console.log('soak', MINUTES, 'min; memory at start', mem0);
let failure = null;
while (Date.now() - t0 < MINUTES * 60_000) {
  const r = { n: rounds.length + 1, ok: false, what: '' };
  try {
    const calc = (await command('clear')) && (await command('fact 100'));
    if (!calc.replace(/\s/g, '').includes(FACT)) throw new Error('fact 100 is wrong');
    const word = `round ${r.n} of the long run`;
    await command(`echo ${word} > /home/soak.txt`);
    const back = (await command('clear')) && (await command('cat /home/soak.txt'));
    if (!back.includes(word)) throw new Error('the file does not say what was written');
    r.serpent = await play('serpent', null, ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'], 600, 30_000);
    r.bricks = await play('bricks', 'Enter', ['Space', 'ArrowLeft', 'ArrowRight', 'ArrowRight', 'ArrowLeft'], 400, 20_000);
    r.mem = await memory();
    const s = await readStats();
    r.ticks = addTicks(num(s['타이머 틱 (60 Hz)']));
    r.at = Date.now() - t0;
    r.faults = s['프로그램 오류'];
    r.ok = true;
  } catch (e) {
    failure = `round ${r.n}: ${e.message}`;
    r.what = e.message;
  }
  rounds.push(r);
  console.log(`round ${r.n} ${r.ok ? 'ok' : 'FAILED ' + r.what} at ${Math.round((Date.now() - t0) / 1000)} s`, r.mem ?? '', 'serpent fps', median((r.serpent?.seen ?? []).map((x) => x.fps)), 'bricks fps', median((r.bricks?.seen ?? []).map((x) => x.fps)));
  if (failure) break;
}
const wall = (Date.now() - t0) / 1000;
const sEnd = await readStats();
const ticks = addTicks(num(sEnd['타이머 틱 (60 Hz)']));
let uptime = '-';
if (!failure) {
  await command('clear');
  uptime = (await command('uptime')).split('\n').map((l) => l.trim()).filter((l) => l && !l.includes('>')).join(' ') || '-';
}
const good = rounds.filter((r) => r.ok);
const g = (name, k) => good.flatMap((r) => r[name].seen.map((x) => x[k]));
const version = browser.version();
await browser.close();
await chrome.close();
server.close();

const kb = (b) => f(b / 1024) + ' KB';
const row = (name, x) => `| ${name} | ${f(x.fcp)} ms | ${f(x.load)} ms | ${f(x.ready)} ms | ${kb(x.bytes)} / ${f(x.files)} | ${x.n} |`;
const gameRow = (name) =>
  `| ${name} | ${f(median(g(name, 'fps')), 1)} | ${f(min(g(name, 'fps')), 1)} | ${f(median(good.map((r) => r[name].rafFps)), 1)} | ${f(median(g(name, 'mhz')), 2)} MHz | ${f(median(g(name, 'busy')), 1)} % | ${f(median(g(name, 'host')), 1)} % | ${g(name, 'fps').length} |`;
const pick = good.filter((_, i) => i === 0 || i === good.length - 1 || i % Math.max(1, Math.round(good.length / 8)) === 0);
let sha = '-';
try {
  sha = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
} catch {
  /* not a checkout */
}
const lines = [
  '# Load time, games, memory and a long run',
  '',
  `Written by \`npm run soak -- ${MINUTES}\` (scripts/soak.mjs) on ${new Date().toISOString().slice(0, 10)}, on top of commit ${sha}.`,
  '',
  `Machine: ${os.cpus()[0].model.trim()} × ${os.cpus().length}, ${Math.round(os.totalmem() / 2 ** 30)} GiB RAM, ${os.type()} ${os.release()}, headless Chromium ${version}, window 1440 × 900.`,
  process.env.FZ_NOTE ? `Conditions: ${process.env.FZ_NOTE}` : 'Conditions: nothing else was started on the machine by this script.',
  '',
  '## First load',
  '',
  'Each load uses a new browser context (empty cache). Files come from a local server with gzip. "Ready" is the heading on the home screen, and the shell prompt on the Computer screen: by then the page has compiled the boot ROM, the kernel and every program from source and booted them. Medians.',
  '',
  '| Screen | First paint with content | Load event | Ready | Transferred / files | Loads |',
  '|---|---:|---:|---:|---:|---:|',
  row('Home', L.home),
  row('Computer, up to the shell prompt', L.computer),
  row('Home, slow (emulated)', L.homeSlow),
  row('Computer, slow (emulated)', L.computerSlow),
  '',
  'Slow means Chromium\'s own emulation: 1.6 Mbit/s down, 150 ms latency, and the main thread 4 times slower. The slowdown does not reach the worker that runs the virtual computer, so the last row is not a prediction for a slow PC.',
  '',
  '## Games at the 8 MHz setting',
  '',
  'Statistics windows of one second, measured by the worker while the game ran and keys were being pressed. "Screen updates" are the frames the virtual computer sent to the page; "page frames" is how often the browser drew.',
  '',
  '| Game | Screen updates/s (median) | Lowest window | Page frames/s | Virtual clock | Z16 busy | Host CPU of the worker | Windows |',
  '|---|---:|---:|---:|---:|---:|---:|---:|',
  gameRow('serpent'),
  gameRow('bricks'),
  '',
  '## Long run',
  '',
  `One page, one virtual computer, ${f(wall / 60, 1)} minutes without a restart. Each round computes 100! and compares every digit, writes a file and reads it back, plays serpent for 30 s and bricks for 20 s, and quits to the shell.`,
  '',
  `- Rounds: ${rounds.length}, passed: ${good.length}${failure ? `. Stopped at ${failure}` : ''}`,
  `- Errors in the browser console: ${errorsAt()}${errors.length ? ' (' + errors[0].slice(0, 160) + ')' : ''}`,
  `- Timer: ${f(ticks)} ticks in ${f(wall, 1)} s of wall time = ${f(ticks / wall, 3)} per second (nominal 60)${ticks > 65536 ? '; the count passed 65,536, where a 16-bit counter wraps' : ''}`,
  `- \`uptime\` at the end: ${uptime}`,
  '',
  '| After round | Minutes | JavaScript heap of the page | Renderer process (page + worker), RSS |',
  '|---:|---:|---:|---:|',
  `| start | 0.0 | ${f(mem0.js, 1)} MiB | ${f(mem0.rss)} MiB |`,
  ...pick.map((r) => `| ${r.n} | ${f(r.at / 60000, 1)} | ${f(r.mem.js, 1)} MiB | ${f(r.mem.rss)} MiB |`),
  '',
];
mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, lines.join('\n'));
console.log('wrote', OUT);
process.exit(failure ? 1 : 0);
