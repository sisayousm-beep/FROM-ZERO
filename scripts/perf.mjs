#!/usr/bin/env node
/**
 * npm run perf — performance measurements (§15).
 *
 * 1. Bundles perf/bench.ts with Vite into one script (the same way the app is
 *    bundled: same compiler, same source files).
 * 2. Runs that script in plain Node.
 * 3. Runs the same script in headless Chromium, if Playwright is installed.
 * 4. Writes docs/results/performance.md and performance.json.
 *
 * Every number in the report was measured in this run, on this machine; the
 * environment of each column is written next to it.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import vm from 'node:vm';
import { build } from 'vite';

const REPEAT = Number(process.env.FZ_PERF_REPEAT ?? 5);
const OUT = 'node_modules/.cache/fz-bench';

console.log('bundling perf/bench.ts …');
await build({
  configFile: false,
  logLevel: 'error',
  build: {
    lib: { entry: 'perf/bench.ts', formats: ['iife'], name: 'fzBench', fileName: () => 'bench.js' },
    outDir: OUT,
    emptyOutDir: true,
    minify: false,
    sourcemap: false,
  },
});
const code = readFileSync(`${OUT}/bench.js`, 'utf8');

const cpu = `${os.cpus()[0]?.model.trim()} × ${os.cpus().length} logical CPUs, ${(os.totalmem() / 2 ** 30).toFixed(0)} GiB RAM, ${os.type()} ${os.release()}`;
const columns = [];

// ── Node ───────────────────────────────────────────────────────────
console.log(`Node ${process.version}: running …`);
vm.runInThisContext(code, { filename: 'bench.js' });
const nodeRows = globalThis.fzBench.runBench(REPEAT, (s) => console.log('  ' + s));
columns.push({ name: 'Node', env: `Node ${process.version} (V8 ${process.versions.v8}), plain script outside any test runner`, rows: nodeRows });

// ── Chromium ───────────────────────────────────────────────────────
let chromium = null;
try {
  chromium = createRequire(import.meta.url)('playwright').chromium;
} catch {
  console.log('Playwright is not installed: the browser column is skipped.');
}
if (chromium) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('console', (m) => console.log('  ' + m.text()));
  await page.addScriptTag({ content: code });
  console.log(`Chromium ${browser.version()}: running …`);
  const rows = await page.evaluate((n) => globalThis.fzBench.runBench(n, (s) => console.log(s)), REPEAT);
  const ua = await page.evaluate(() => navigator.userAgent);
  columns.push({ name: 'Chromium', env: `Chromium ${browser.version()} headless (${ua}), main thread of a blank page`, rows });
  await browser.close();
}

// ── report ─────────────────────────────────────────────────────────
const when = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const fmt = (v, unit) =>
  unit === 'ms' ? (v >= 100 ? v.toFixed(0) : v.toFixed(1)) : v >= 1e6 ? (v / 1e6).toFixed(2) + ' M' : v >= 1e3 ? (v / 1e3).toFixed(1) + ' k' : v.toFixed(0);
const cell = (r) => (r ? `**${fmt(r.value, r.unit)}** (${fmt(r.min, r.unit)} – ${fmt(r.max, r.unit)})` : '—');
const md = [
  '# Performance measurements',
  '',
  `Measured by \`npm run perf\` (scripts/perf.mjs, perf/bench.ts) on ${when}.`,
  `Machine: ${cpu}. This is a cloud container without a GPU; on another computer the numbers will differ.`,
  '',
  'The same bundled script ran in each environment, on one thread:',
  '',
  ...columns.map((c) => `- **${c.name}**: ${c.env}`),
  '',
  `Each cell is the median of ${REPEAT} runs after one warm-up run, with the fastest and slowest run in brackets.`,
  'Rates are per second of wall time; times are in milliseconds.',
  '',
  `| Measurement | Unit | ${columns.map((c) => c.name).join(' | ')} | Notes |`,
  `|---|---|${columns.map(() => '---').join('|')}|---|`,
  ...nodeRows.map((r) => `| ${r.what} | ${r.unit} | ${columns.map((c) => cell(c.rows.find((x) => x.id === r.id))).join(' | ')} | ${r.note} |`),
  '',
];
mkdirSync('docs/results', { recursive: true });
writeFileSync('docs/results/performance.md', md.join('\n'));
writeFileSync('docs/results/performance.json', JSON.stringify({ when, machine: cpu, repeat: REPEAT, columns }, null, 2) + '\n');
console.log('\n' + md.join('\n'));
