/**
 * The twelve demonstration steps of the specification (§20), performed in the
 * built app the way a person would do them: clicking switches, typing code
 * into the editor, typing commands on the virtual computer's keyboard and
 * playing the game with the arrow keys.
 *
 * Every assertion reads a value the page computed while the test ran: lamp
 * states from the gate simulator, ALU results from the NAND-gate ALU, the
 * output of programs the test wrote itself, the screen of DAWN running on the
 * CPU in a web worker. Nothing here compares against text the app could have
 * prepared in advance: the programs are new, and their output is checked
 * against values computed in this file.
 *
 * When all twelve steps pass, what each step observed is written to
 * docs/results/demo.md. Set FZ_DEMO_SHOTS to a directory to also save a
 * screenshot after each step.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const { chromium } = createRequire(import.meta.url)('playwright') as { chromium: Any };

const BASE = process.env.FZ_E2E_URL ?? 'http://127.0.0.1:4173/';
const SHOTS = process.env.FZ_DEMO_SHOTS;
let browser: Any;
const problems: string[] = [];
/** Answers for the next browser dialogs (confirm: true/false, prompt: text). */
const answers: (boolean | string)[] = [];
/** What each step saw, for docs/results/demo.md. */
const record: string[] = [];
let passed = 0;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  const version: string = browser?.version() ?? '';
  await browser?.close();
  if (passed !== 12) return;
  const cpu = os.cpus();
  const out = [
    '# 시연 12단계 — 브라우저에서 실제로 실행한 기록',
    '',
    `\`npx vitest run --config vitest.e2e.config.ts e2e/demo.e2e.ts\`가 ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC에 만든 파일입니다.`,
    `환경: headless Chromium ${version} (Playwright), Node ${process.version}, ${cpu[0]?.model.trim()} × ${cpu.length}, ${os.type()} ${os.release()}.`,
    '',
    '각 단계는 사람이 하듯이 화면을 누르고, 코드를 입력하고, 가상 컴퓨터의 키보드로 명령을 쳐서 진행했습니다.',
    '아래 값은 모두 그 실행 중에 화면에서 읽은 값이며, 테스트가 이 파일 안에서 따로 계산한 기댓값과 맞춰 보았습니다.',
    '',
    ...record,
  ];
  mkdirSync('docs/results', { recursive: true });
  writeFileSync('docs/results/demo.md', out.join('\n') + '\n');
});

async function open(route: string): Promise<Any> {
  // a Korean browser, as the app's learners would have
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' });
  const page = await ctx.newPage();
  page.on('pageerror', (e: Error) => problems.push(`${route}: page error: ${e.message}`));
  page.on('console', (m: Any) => {
    if (m.type() === 'error') problems.push(`${route}: console error: ${m.text()}`);
  });
  page.on('dialog', (d: Any) => {
    const a = answers.shift();
    if (a === false) void d.dismiss();
    else void d.accept(typeof a === 'string' ? a : undefined);
  });
  await page.goto(BASE + '#' + route);
  return page;
}

async function shot(page: Any, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const text = (page: Any, sel: string): Promise<string> => page.locator(sel).first().innerText();

// ── the virtual computer ────────────────────────────────────────────

const mirror = (page: Any): Promise<string> => page.locator('.vm-mirror').textContent().then((s: string | null) => s ?? '');

async function vmType(page: Any, line: string): Promise<void> {
  await page.locator('.vm-screen').click();
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
}

const screenShows = (page: Any, re: RegExp, timeout = 30_000) => expect.poll(() => mirror(page), { timeout, interval: 150 }).toMatch(re);

/** The shell prompt on the last line: the previous command has finished. */
const PROMPT = /\/home>\s*$/;

const readStats = (page: Any): Promise<Record<string, string>> =>
  page.evaluate(() => {
    const out: Record<string, string> = {};
    for (const g of document.querySelectorAll('.stat-grid')) {
      const s = [...g.children];
      for (let i = 0; i + 1 < s.length; i += 2) out[s[i].textContent!.trim()] = s[i + 1].textContent!.trim();
    }
    return out;
  });

const int = (s: string | undefined): number => Number((s ?? '').replace(/[^0-9]/g, ''));
/** A count with thousands separators, as the screens write it. */
const n = (x: number): string => x.toLocaleString('en-US');

/** serpent draws the snake's head as ^ > v < inside its field (rows 3–22, columns 11–68 of the text screen). */
function snakeHead(screen: string): { row: number; col: number; ch: string } | null {
  const lines = screen.split('\n');
  for (let row = 3; row <= 22 && row < lines.length; row++)
    for (let col = 11; col <= 68; col++) if ('^>v<'.includes(lines[row][col] ?? ' ') && lines[row][col]) return { row, col, ch: lines[row][col] };
  return null;
}

const bits4 = (n: number) => [0, 1, 2, 3].map((i) => (n >> i) & 1);

describe('§20 시연 12단계', () => {
  // ── 1 ─────────────────────────────────────────────────────────────
  it('1. NAND 게이트의 입력을 직접 변경한다', async () => {
    const page = await open('/lab?ex=nand');
    const lamp = () => page.locator('[data-part="y"]').evaluate((e: Element) => (e.querySelector('.on') ? 1 : 0));
    await page.locator('[data-part="y"]').waitFor();
    expect(await text(page, '.lab-side')).toMatch(/NAND 게이트\s*1개/);

    // a, b start at 0. Click the switches through all four cases.
    const seen: string[] = [];
    const cases: [string | null, number, number][] = [
      [null, 0, 0],
      ['b', 0, 1],
      ['a', 1, 1],
      ['b', 1, 0],
    ];
    for (const [click, a, b] of cases) {
      if (click) await page.locator(`[data-part="${click}"]`).click();
      const want = a & b ? 0 : 1; // NAND
      await expect.poll(lamp, { timeout: 5_000 }).toBe(want);
      seen.push(`(${a}, ${b}) → ${want}`);
    }

    await page.getByRole('button', { name: '진리표 만들기' }).click();
    const rows: string[][] = await page
      .locator('table.tt tbody tr')
      .evaluateAll((trs: Element[]) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? '')));
    expect(rows.length).toBe(4);
    for (const [a, b, y] of rows) expect(+y, `${a} nand ${b}`).toBe(+a & +b ? 0 : 1);
    await shot(page, 'step-01');

    record.push(
      '## 1. NAND 게이트의 입력을 직접 변경한다',
      '',
      '회로 실험실 `#/lab?ex=nand` (NAND 1개). 스위치 a, b를 눌러 네 경우를 차례로 만들고 램프 y를 읽었습니다.',
      '',
      `- 램프 y: ${seen.join(', ')} — 둘 다 1일 때만 꺼짐`,
      `- "진리표 만들기"가 시뮬레이터로 만든 표: ${rows.map(([a, b, y]) => `${a}${b}→${y}`).join(', ')}`,
      '',
    );
    expect(problems).toEqual([]);
    passed++;
  });

  // ── 2 ─────────────────────────────────────────────────────────────
  it('2. 논리 게이트를 조합한 가산기의 동작을 관찰한다', async () => {
    const page = await open('/lab?ex=adder4');
    await page.locator('[data-part="h"]').waitFor();
    const lamps = () =>
      page.evaluate(() =>
        ['s0', 's1', 's2', 's3', 'co'].map((id) => (document.querySelector(`[data-part="${id}"] .lp-lamp.on`) ? 1 : 0)),
      );
    const hex = () => page.locator('[data-part="h"] .lp-hexd').textContent();
    const gates = int((await text(page, '.lab-side')).match(/NAND 게이트\s*([\d,]+)개/)?.[1]);
    expect(gates).toBeGreaterThan(0);

    // a = 0101 (5), b = 0110 (6) to start with; then b0 → b = 7, then a3 → a = 13.
    const seen: string[] = [];
    let a = 5;
    let b = 6;
    for (const flip of [null, 'b0', 'a3']) {
      if (flip) {
        await page.locator(`[data-part="${flip}"]`).click();
        if (flip === 'b0') b ^= 1;
        else a ^= 8;
      }
      const sum = a + b;
      const want = [...bits4(sum & 15), sum >> 4];
      await expect.poll(lamps, { timeout: 5_000 }).toEqual(want);
      await expect.poll(hex, { timeout: 5_000 }).toBe((sum & 15).toString(16).toUpperCase());
      seen.push(`${a} + ${b} = ${sum} → 합 램프 s3..s0 = ${want.slice(0, 4).reverse().join('')}, 올림 ${want[4]}, 16진 표시 ${(sum & 15).toString(16).toUpperCase()}`);
    }

    // look inside one full adder: it is made of NAND gates
    await page.locator('[data-part="f0"]').click();
    const peek = page.getByRole('button', { name: /속 보기: NAND \d+개/ });
    const inside = int((await peek.textContent()).match(/NAND (\d+)개/)?.[1]);
    expect(inside).toBeGreaterThan(0);
    await peek.click();
    await page.getByText(/의 속 · NAND \d+개 · 지금 값/).waitFor({ timeout: 5_000 });
    await shot(page, 'step-02');

    record.push(
      '## 2. 논리 게이트를 조합한 가산기의 동작을 관찰한다',
      '',
      `회로 실험실 \`#/lab?ex=adder4\`: 전가산기 4개를 이은 4비트 덧셈기, 회로 전체가 NAND ${gates}개. 입력 스위치를 눌러 바꾸고 램프와 16진 표시를 읽었습니다.`,
      '',
      ...seen.map((s) => `- ${s}`),
      `- 전가산기 f0을 고르고 "속 보기": 그 안의 NAND ${inside}개와 각 게이트의 지금 값이 그려짐`,
      '',
    );
    expect(problems).toEqual([]);
    passed++;
  });

  // ── 3 ─────────────────────────────────────────────────────────────
  it('3. ALU에서 실제 산술 연산을 수행한다', async () => {
    const page = await open('/alu');
    const result = () => page.locator('.alu-res-num').textContent();
    const flags = () => page.locator('.alu-flags').innerText();
    await page.locator('.alu-res-num').waitFor();
    const nands = int((await text(page, 'h1')).match(/NAND ([\d,]+)개/)?.[1]);

    const seen: string[] = [];
    const run = async (label: string, a: number, b: number, op: string, r: number, f: Record<string, number>) => {
      const fields = page.locator('input[aria-label="값"]');
      await fields.nth(0).fill(String(a));
      await fields.nth(1).fill(String(b));
      await page.locator('.alu-ops').getByRole('button', { name: op, exact: true }).click();
      const hex = r.toString(16).toUpperCase().padStart(4, '0');
      await expect.poll(result, { timeout: 10_000 }).toContain(`0x${hex} = ${r}`);
      const fl = await flags();
      for (const [n, v] of Object.entries(f)) expect(fl, `${label}: ${n}`).toContain(`${n} = ${v}`);
      expect(await text(page, '.alu-side')).toContain('고속 CPU가 쓰는 함수 aluPacked도 같은 값을 냈습니다');
      const delays = (await text(page, '.alu-tnow')).match(/\/\s*(\d+)/)?.[1];
      seen.push(`${label}: 결과 0x${hex} = ${r}, 플래그 ${Object.entries(f).map(([n, v]) => `${n}=${v}`).join(' ')}, 회로가 안정되기까지 ${delays} 게이트 지연`);
    };
    await run('1234 SUB 567', 1234, 567, 'SUB', 1234 - 567, { Z: 0, C: 0, N: 0, V: 0 });
    await run('300 ADD 45', 300, 45, 'ADD', 345, { Z: 0, C: 0, V: 0 });
    await run('0xFFFF ADD 1', 0xffff, 1, 'ADD', 0, { Z: 1, C: 1 });
    await run('0x7FFF ADD 1', 0x7fff, 1, 'ADD', 0x8000, { N: 1, V: 1 });
    await run('0xABCD AND 0x00FF', 0xabcd, 0x00ff, 'AND', 0xcd, { Z: 0 });
    await shot(page, 'step-03');

    record.push(
      '## 3. ALU에서 실제 산술 연산을 수행한다',
      '',
      `ALU 작업대 \`#/alu\`: NAND ${nands.toLocaleString()}개로 만든 16비트 ALU. 두 입력 칸에 수를 적고 연산 단추를 눌렀습니다. 결과는 게이트 시뮬레이션의 출력이고, 화면은 고속 CPU의 ALU 함수(aluPacked)와도 맞춰 봅니다.`,
      '',
      ...seen.map((s) => `- ${s}`),
      '',
    );
    expect(problems).toEqual([]);
    passed++;
  });

  // ── 4 ─────────────────────────────────────────────────────────────
  it('4. CPU의 명령어 실행을 클럭 단위로 관찰한다', async () => {
    const page = await open('/cpu');
    await page.locator('.cpu-strip').getByText('아직 실행하지 않았습니다').waitFor();
    const clock = page.getByRole('button', { name: '1 클록', exact: true });
    const count = async () => {
      const m = (await text(page, '.cpu-count')).match(/클록\s*([\d,]+)\s*·\s*명령\s*([\d,]+)/)!;
      return { cycles: int(m[1]), instrs: int(m[2]) };
    };

    const steps: string[] = [];
    for (let i = 1; i <= 8; i++) {
      await clock.click();
      await expect.poll(async () => (await count()).cycles, { timeout: 5_000 }).toBe(i);
      const strip = page.locator('.cpu-strip');
      const stage = (await strip.locator('.stage-tag').textContent()).trim();
      const rtl = (await strip.locator('.cpu-rtl').textContent()).trim();
      expect(await strip.locator('.num').first().textContent()).toContain(`클록 ${i}`);
      expect('FDEMWT').toContain(stage);
      expect(rtl.length).toBeGreaterThan(0);
      steps.push(`클록 ${i}: ${stage} \`${rtl}\``);
    }
    const stages = steps.map((s) => s.split(' ')[2]);
    expect(stages[0]).toBe('F'); // every instruction starts with a fetch
    expect(stages).toContain('D');
    expect(stages.some((s) => s === 'E' || s === 'W')).toBe(true);
    const after8 = await count();
    expect(after8.instrs).toBeGreaterThanOrEqual(1);

    // one whole instruction at once
    await page.getByRole('button', { name: '명령 1개', exact: true }).click();
    await expect.poll(async () => (await count()).instrs, { timeout: 5_000 }).toBeGreaterThan(after8.instrs);
    const regs = await page.locator('.cpu-reg').evaluateAll((rs: Element[]) => rs.map((r) => r.textContent ?? ''));
    expect(regs.length).toBeGreaterThan(8);

    // the same program to the end in both CPUs: precise (microcode + gate ALU) and fast
    await page.getByRole('button', { name: '두 모드로 끝까지 실행' }).click();
    const cmp = page.locator('table.cpu-cmp');
    await cmp.waitFor({ timeout: 60_000 });
    const rows: string[][] = await cmp
      .locator('tbody tr')
      .evaluateAll((trs: Element[]) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => (td.textContent ?? '').trim())));
    for (const r of rows) if (r[0] !== '걸린 시간') expect(r[3], r[0]).toBe('같음');
    const regRow = rows.find((r) => r[0] === '레지스터 R0–SP')!;
    expect(regRow[1].split(' ')[0]).toBe('0037'); // R0 = 55 = 1 + 2 + … + 10
    const cycles = rows.find((r) => r[0] === '클록 수')![1];
    const instrs = rows.find((r) => r[0] === '명령 수')![1];
    await shot(page, 'step-04');

    record.push(
      '## 4. CPU의 명령어 실행을 클럭 단위로 관찰한다',
      '',
      'CPU 관측실 `#/cpu`, 프로그램 "1부터 10까지 더하기". "1 클록"을 8번 누르며 클록마다 정밀 CPU가 실행한 단계(F 가져오기, D 해독, E 실행 …)와 레지스터 전송을 읽었습니다.',
      '',
      ...steps.map((s) => `- ${s}`),
      `- "명령 1개": 명령 수 ${after8.instrs} → ${(await count()).instrs}`,
      `- "두 모드로 끝까지 실행": 정밀 CPU와 고속 CPU가 모두 ${cycles} 클록, ${instrs} 명령으로 끝나고 레지스터·메모리 해시·출력이 같음, R0 = 0x0037 = 55`,
      '',
    );
    expect(problems).toEqual([]);
    passed++;
  });

  // ── 5, 6, 7: the IDE ─────────────────────────────────────────────
  let ide: Any;

  it('5. 어셈블리 프로그램을 작성하고 실행한다', async () => {
    ide = await open('/ide');
    await ide.locator('.ide-editor .cm-content').waitFor();
    // "새 파일": the first question is "SEED?" (cancel = ZASM), the second the file name
    answers.push(false, 'letters.asm');
    await ide.getByRole('button', { name: '새 파일' }).click();
    await expect.poll(() => ide.locator('select[aria-label="파일"]').inputValue()).toBe('user:letters.asm');

    // A … Z out of the serial port, one OUT per letter: the text is made by the loop, not written in the program
    const code = [
      '; A부터 Z까지 직렬 포트로 내보냅니다',
      'SERIAL = 0x00',
      '.org 0x0410',
      '.entry start',
      "start:  MOV  R1, 'A'",
      'loop:   OUT  SERIAL, R1',
      '        ADD  R1, 1',
      "        CMP  R1, 'Z'",
      '        JLE  loop',
      '        HALT',
      '',
    ].join('\n');
    await ide.locator('.ide-editor .cm-content').click();
    await ide.keyboard.press('Control+A');
    await ide.keyboard.insertText(code);

    // Run straight after typing, as a person might: the IDE assembles the editor's text before it runs
    await ide.getByRole('button', { name: '▶ 실행' }).click();
    const want = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)).join('');
    await expect.poll(() => ide.locator('.console-out').textContent(), { timeout: 20_000 }).toBe(want);
    await expect.poll(() => text(ide, '.ide-buildstat'), { timeout: 10_000 }).toMatch(/✓ \d+워드/);
    const words = int((await text(ide, '.ide-buildstat')).match(/(\d+)워드/)?.[1]);
    expect(code).not.toContain('ABC');
    const status = await text(ide, '.ide-dbg');
    await shot(ide, 'step-05');

    record.push(
      '## 5. 어셈블리 프로그램을 작성하고 실행한다',
      '',
      'IDE `#/ide`에서 "새 파일"(ZASM, letters.asm)을 만들고 편집기에 직접 입력했습니다:',
      '',
      '```',
      code.trimEnd(),
      '```',
      '',
      `- 어셈블: ✓ ${words}워드`,
      `- ▶ 실행 → 직렬 포트 출력 \`${want}\` (프로그램에는 이 글자열이 없고, 반복문이 글자 코드를 1씩 늘려 만든 것)`,
      `- 실행 후 디버거 상태: ${status.split('\n').map((l: string) => l.trim()).filter(Boolean).slice(0, 3).join(' · ')}`,
      '',
    );
    expect(problems).toEqual([]);
    passed++;
  });

  const SEED = [
    '// 1² + 2² + … + 10²',
    'fn square(x: int) -> int {',
    '    return x * x;',
    '}',
    '',
    'fn main() {',
    '    let total = 0;',
    '    for i in 1..=10 {',
    '        total += square(i);',
    '    }',
    '    print("sum of squares = ");',
    '    print_int(total);',
    '    newline();',
    '}',
    '',
  ].join('\n');

  it('6. 고급 프로그래밍 언어로 프로그램을 작성한다', async () => {
    expect(ide, 'step 5 opened the IDE').toBeTruthy();
    answers.push(true, 'squares.sd');
    await ide.getByRole('button', { name: '새 파일' }).click();
    await expect.poll(() => ide.locator('select[aria-label="파일"]').inputValue()).toBe('user:squares.sd');
    await ide.locator('.ide-editor .cm-content').click();
    await ide.keyboard.press('Control+A');
    await ide.keyboard.insertText(SEED);

    await ide.getByRole('button', { name: '▶ 실행' }).click();
    let want = 0;
    for (let i = 1; i <= 10; i++) want += i * i;
    await expect.poll(() => ide.locator('.console-out').textContent(), { timeout: 30_000 }).toBe(`sum of squares = ${want}\n`);
    await expect.poll(() => text(ide, '.ide-buildstat'), { timeout: 10_000 }).toMatch(/✓ \d+워드/);
    const build = await text(ide, '.ide-buildstat');
    // what runs is what the editor shows: no "the code has changed" warning once the typing pause has passed
    await ide.waitForTimeout(600);
    expect(await ide.getByText('코드가 바뀌었습니다').count()).toBe(0);
    await shot(ide, 'step-06');

    record.push(
      '## 6. 고급 프로그래밍 언어로 프로그램을 작성한다',
      '',
      'IDE에서 "새 파일"(SEED, squares.sd)을 만들고 입력했습니다:',
      '',
      '```',
      SEED.trimEnd(),
      '```',
      '',
      `- 컴파일: ${build.trim()} (라이브러리 포함)`,
      `- ▶ 실행 → 직렬 포트 출력 \`sum of squares = ${want}\``,
      '',
    );
    expect(problems).toEqual([]);
    passed++;
  });

  it('7. 컴파일 과정과 기계어를 확인한다', async () => {
    expect(ide, 'step 6 left the SEED program in the IDE').toBeTruthy();
    const tab = async (name: string) => {
      await ide.locator('.ide-stages .tabs button', { hasText: name }).first().click();
      await ide.locator('.stage-body').first().waitFor();
      return text(ide, '.stage-body');
    };
    const seen: string[] = [];

    const tokens = await tab('토큰');
    const ntok = int(tokens.match(/토큰 ([\d,]+)개/)?.[1]);
    expect(ntok).toBeGreaterThan(40);
    seen.push(`토큰 (어휘 분석): ${ntok}개`);

    const ast = await tab('구문 트리');
    expect(ast).toContain('함수 square');
    expect(ast).toContain('이항 연산 * : int');
    expect(ast).toContain('반복문 for i');
    seen.push('구문 트리 (구문 분석): "함수 square → 반환 → 이항 연산 * : int → 이름 x, 이름 x", "반복문 for i ..=" …');

    const syms = await tab('기호표');
    expect(syms).toMatch(/square\s+([0-9A-F]{4})/);
    expect(syms).toContain('x: int [FP+2]');
    const sqAddr = syms.match(/square\s+([0-9A-F]{4})/)![1];
    seen.push(`기호표 (의미 분석): square는 주소 ${sqAddr}, 매개변수 x는 [FP+2], total·i는 main의 지역 변수`);

    await tab('어셈블리');
    await ide.locator('.stage-body .tabs button', { hasText: 'squares.asm' }).click();
    await expect.poll(() => text(ide, '.stage-body'), { timeout: 5_000 }).toContain('MUL');
    seen.push('어셈블리 (코드 생성): squares.asm 안에 `MUL`을 포함한 Z16 명령');

    // machine code: put the editor's cursor on line 3 (return x * x;) — its words are marked
    await tab('기계어');
    await ide.locator('.ide-editor .cm-line').nth(2).click();
    const linked = ide.locator('.mc-row.linked');
    await expect.poll(() => linked.count(), { timeout: 5_000 }).toBeGreaterThan(0);
    const rows: string[] = await linked.evaluateAll((rs: Element[]) => rs.map((r) => [...r.children].map((c) => c.textContent).join(' | ')));
    const mul = rows.find((r) => r.includes('MUL'));
    expect(mul, rows.join('\n')).toBeTruthy();
    expect(mul).toMatch(/^[0-9A-F]{4} \| [0-9A-F]{4} \| MUL R\d, R\d \| squares\.sd:3$/);
    await linked.filter({ hasText: 'MUL' }).first().click();
    const enc = await text(ide, '.enc-box');
    expect(enc).toContain('MUL');
    for (const r of rows) seen.push(`기계어, 소스 3줄 \`return x * x;\`: ${r.replace(/ \| squares\.sd:3$/, '')}`);
    seen.push(`MUL 워드의 비트 구성 (화면 아래 상자): ${enc.split('\n').filter(Boolean).join(' ')}`);

    const map = await tab('대응표');
    expect(map).toMatch(/\n3\t[0-9A-F]{4}/);
    const info = await tab('빌드');
    for (const s of ['어휘 분석', '구문 분석', '의미 분석', '코드 생성', '어셈블']) expect(info).toContain(s);
    seen.push(`빌드: ${info.match(/어휘 분석[^]*?워드/)![0].replace(/\n+/g, ' ')}`);
    await shot(ide, 'step-07');

    record.push(
      '## 7. 컴파일 과정과 기계어를 확인한다',
      '',
      '6단계의 squares.sd를 연 채로 IDE 오른쪽의 단계 탭을 차례로 눌렀습니다. 탭마다 같은 빌드의 중간 결과가 나옵니다.',
      '',
      ...seen.map((s) => `- ${s}`),
      '',
    );
    expect(problems).toEqual([]);
    passed++;
  });

  // ── 8–11: the virtual computer ────────────────────────────────────
  let pc: Any;

  it('8. 가상 컴퓨터를 부팅한다', async () => {
    const t0 = Date.now();
    pc = await open('/computer');
    await screenShows(pc, PROMPT, 90_000);
    const wall = Date.now() - t0;
    const screen = await mirror(pc);
    for (const line of [
      'FROM ZERO  Z16 BOOT ROM 1.0',
      'ALU    SELF-TEST 6/6 OK',
      'MEMORY 55K WORDS (0400-DFFF) OK',
      'DAWN kernel 1.0  (written in SEED, running on the Z16 CPU)',
      'system calls: 38',
      'DAWN OS 1.0',
    ])
      expect(screen).toContain(line);
    expect(screen).toMatch(/CHECKSUM [0-9A-F]{4} OK/);
    expect(screen).toMatch(/disk: 2048 blocks, DawnFS mounted/);
    // the side panels redraw every ~120 ms: wait until they show the shell as started
    await expect.poll(async () => int((await readStats(pc))['실행한 프로그램']), { timeout: 5_000 }).toBeGreaterThanOrEqual(1);
    const st = await readStats(pc);
    await shot(pc, 'step-08');

    record.push(
      '## 8. 가상 컴퓨터를 부팅한다',
      '',
      `가상 컴퓨터 \`#/computer\`를 열자 페이지가 부트 ROM·커널·프로그램을 소스에서 만들고, 전원을 넣은 CPU가 부트 ROM부터 실행했습니다. 셸 프롬프트까지 실제 시간 ${(wall / 1000).toFixed(1)}초 (빌드 포함, 8 MHz).`,
      '',
      '부팅이 끝난 화면 (화면 글자 메모리를 그대로 옮긴 것):',
      '',
      '```',
      screen.trimEnd(),
      '```',
      '',
      `- 그때의 측정값: 실행한 명령 ${st['실행한 명령 수']}, 클록 ${st['클록 수']}, 실행한 프로그램 ${st['실행한 프로그램']}, 실행 중인 프로그램 ${st['실행 중인 프로그램']}`,
      '',
    );
    expect(problems).toEqual([]);
    passed++;
  });

  it('9. 자체 운영체제에서 파일을 생성하고 저장한다', async () => {
    expect(pc, 'step 8 booted the computer').toBeTruthy();
    const lines = ['FROM ZERO memo', 'written in edit, saved by DAWN'];
    const chars = lines.join('\n').length;

    await vmType(pc, 'edit memo.txt');
    await screenShows(pc, /new file - Ctrl\+S saves it/);
    await pc.keyboard.type(lines[0]);
    await pc.keyboard.press('Enter');
    await pc.keyboard.type(lines[1]);
    const diskSave = pc.locator('.disk-save');
    const savedBefore = await diskSave.innerText();
    await pc.keyboard.press('Control+s');
    await screenShows(pc, new RegExp(`saved ${chars} characters`));
    const editor = await mirror(pc);
    await pc.keyboard.press('Escape');
    await screenShows(pc, PROMPT);

    await vmType(pc, 'ls');
    await screenShows(pc, new RegExp(`memo\\.txt\\s+${chars}\\n[^]*${PROMPT.source}`));
    await vmType(pc, 'cat memo.txt');
    await screenShows(pc, new RegExp(`cat memo\\.txt\\n${lines[0]}\\n${lines[1]}\\n/home>\\s*$`));
    const listing = (await mirror(pc)).split('\n').slice(-12).join('\n');

    // the worker copies changed disk blocks to IndexedDB when the CPU is idle; the disk panel says when
    // nothing is left unsaved. Then reload the page: the machine starts again from the stored disk.
    await expect
      .poll(async () => [await diskSave.getAttribute('data-unsaved'), await diskSave.innerText()], { timeout: 15_000 })
      .toEqual(['0', expect.stringContaining('모든 변경 저장됨')]);
    const savedNote = await diskSave.innerText();
    expect(savedNote).not.toBe(savedBefore);
    await pc.reload();
    await screenShows(pc, PROMPT, 90_000);
    const diskNote = await text(pc, '.panel:has(h3:has-text("IndexedDB에 저장")) .small');
    expect(diskNote).toMatch(/disk restored from IndexedDB/);
    await vmType(pc, 'cat memo.txt');
    await screenShows(pc, new RegExp(`cat memo\\.txt\\n${lines[0]}\\n${lines[1]}\\n/home>\\s*$`));
    await shot(pc, 'step-09');

    record.push(
      '## 9. 자체 운영체제에서 파일을 생성하고 저장한다',
      '',
      'DAWN 셸에서 `edit memo.txt`로 편집기(SEED로 만든 /bin/edit)를 열고 두 줄을 쳐서 Ctrl+S로 저장한 뒤 Esc로 나왔습니다. 편집기는 시스템 호출 open/write/close로 DawnFS에 씁니다.',
      '',
      '저장 직후 편집기 화면의 위·아래 줄:',
      '',
      '```',
      [editor.split('\n')[0], editor.split('\n').filter((l) => l.startsWith('saved'))[0]].join('\n'),
      '```',
      '',
      '`ls`와 `cat memo.txt`:',
      '',
      '```',
      listing.trimEnd(),
      '```',
      '',
      `- 디스크 패널: "${savedNote.trim()}" — 바뀐 디스크 블록이 IndexedDB에 저장됨`,
      `- 페이지를 새로 고친 뒤 다시 부팅: "${diskNote.trim()}", \`cat memo.txt\`가 같은 두 줄을 출력`,
      '',
    );
    expect(problems).toEqual([]);
    passed++;
  });

  let field = '';

  it('10. 자체 운영체제에서 게임을 실행하고 플레이한다', async () => {
    expect(pc, 'step 9 left DAWN at the shell').toBeTruthy();
    const before = int((await readStats(pc))['실행한 프로그램']);
    await vmType(pc, 'serpent');
    await screenShows(pc, /SERPENT\s+score 0\s+level 1\s+length 4/);
    await expect.poll(async () => (await readStats(pc))['실행 중인 프로그램'], { timeout: 5_000 }).toBe('/bin/serpent');
    expect(int((await readStats(pc))['실행한 프로그램'])).toBe(before + 1);

    // the snake starts moving right by itself
    const h0 = snakeHead(await mirror(pc));
    expect(h0?.ch).toBe('>');
    await expect.poll(async () => snakeHead(await mirror(pc))?.col ?? 0, { timeout: 5_000 }).toBeGreaterThan(h0!.col);
    const moves = [`처음: 머리 '>'가 글자 화면의 열 ${h0!.col}, 행 ${h0!.row}(0부터 셈)에서 스스로 오른쪽으로 움직임`];

    // ↓ : it turns and goes down
    await pc.keyboard.press('ArrowDown');
    await expect.poll(async () => snakeHead(await mirror(pc))?.ch, { timeout: 5_000 }).toBe('v');
    const h1 = snakeHead(await mirror(pc))!;
    await expect.poll(async () => snakeHead(await mirror(pc))?.row ?? 0, { timeout: 5_000 }).toBeGreaterThan(h1.row);
    moves.push(`↓ 키: 머리가 'v'로 바뀌고 행 ${h1.row}부터 아래로 내려감`);

    // → : right again
    await pc.keyboard.press('ArrowRight');
    await expect.poll(async () => snakeHead(await mirror(pc))?.ch, { timeout: 5_000 }).toBe('>');
    const h2 = snakeHead(await mirror(pc))!;
    await expect.poll(async () => snakeHead(await mirror(pc))?.col ?? 0, { timeout: 5_000 }).toBeGreaterThan(h2.col);
    moves.push(`→ 키: 머리가 다시 '>'로 바뀌고 행 ${h2.row}에서 오른쪽으로 감`);
    field = (await mirror(pc)).split('\n').slice(0, 24).join('\n');
    await shot(pc, 'step-10');

    record.push(
      '## 10. 자체 운영체제에서 게임을 실행하고 플레이한다',
      '',
      '셸에서 `serpent`를 쳐서 게임(SEED로 만든 /bin/serpent)을 실행하고, 화살표 키로 뱀을 움직였습니다. 키는 가상 키보드 장치의 버퍼와 포트 0x12로 들어가고, 게임은 시스템 호출 keys·poll_key로 읽습니다.',
      '',
      ...moves.map((s) => `- ${s}`),
      '',
      '그때의 화면:',
      '',
      '```',
      field.trimEnd(),
      '```',
      '',
    );
    expect(problems).toEqual([]);
    passed++;
  });

  it('11. 게임 실행 중 CPU와 메모리 상태를 관찰한다', async () => {
    expect(pc, 'step 10 started the game').toBeTruthy();
    const s1 = await readStats(pc);
    expect(s1['실행 중인 프로그램']).toBe('/bin/serpent');
    // the program's memory: its executable header (image and global sizes), the kernel's user_brk and the user stack pointer
    const [img, bss, heap, stack] = (s1['코드·전역·힙·스택'] ?? '').split('·').map((x) => int(x));
    expect(img).toBeGreaterThan(0);
    expect(bss, 'serpent.sd declares grid, body_x and body_y: 3 × 1,160 words').toBeGreaterThanOrEqual(3 * 1160);
    expect(stack, 'main and the functions it called have frames on the user stack').toBeGreaterThan(0);

    // the text screen row the head is on, as memory words (0xF000 + row × 80)
    const head = snakeHead(await mirror(pc));
    expect(head).toBeTruthy();
    const rowAddr = (0xf000 + head!.row * 80).toString(16).toUpperCase();
    await pc.fill('input[aria-label="주소 (16진수)"]', rowAddr);
    const dump = pc.locator('.panel:has(h3:has-text("방금 쓰인 워드")) .hexdump');
    await expect.poll(() => dump.innerText(), { timeout: 5_000 }).toContain(rowAddr);
    // the snake's cells: 'o' body words and the '>' head word, written by the game just now
    await expect.poll(() => dump.locator('.w.new').count(), { timeout: 5_000 }).toBeGreaterThan(0);
    const words: string[] = await dump.locator('.w').evaluateAll((ws: Element[]) => ws.map((w) => w.textContent ?? ''));
    const headWord = words.find((w) => (parseInt(w, 16) & 0xff) === 0x3e);
    expect(headWord, words.join(' ')).toBeTruthy();
    const newWords: string[] = await dump.locator('.w.new').evaluateAll((ws: Element[]) => ws.map((w) => `${w.getAttribute('title')?.split(':')[0]}=${w.textContent}`));

    // the program sits at 0x6000: its first word is the executable header's magic number 5A50
    await pc.getByRole('button', { name: '프로그램 6000', exact: true }).click();
    await expect.poll(() => dump.locator('.w').first().textContent(), { timeout: 5_000 }).toBe('5A50');

    // counters keep moving while the game runs
    await pc.waitForTimeout(1_200);
    const s2 = await readStats(pc);
    expect(int(s2['시스템 호출'])).toBeGreaterThan(int(s1['시스템 호출']));
    expect(int(s2['타이머 틱 (60 Hz)'])).toBeGreaterThan(int(s1['타이머 틱 (60 Hz)']));
    expect(int(s2['실행한 명령 수'])).toBeGreaterThan(int(s1['실행한 명령 수']));
    const regs = await text(pc, '.panel:has(h3:has-text("레지스터"))');
    const keys = await text(pc, '.panel:has(h3:has-text("키보드"))');
    expect(keys).toContain('DOWN(129)');
    expect(keys).toContain('RIGHT(131)');
    await shot(pc, 'step-11');

    // Esc ends the game (also from its GAME OVER screen) and the shell comes back
    await pc.locator('.vm-screen').click();
    await pc.keyboard.press('Escape');
    await screenShows(pc, /serpent: final score \d+, best \d+\n\/home>\s*$/);
    const end = (await mirror(pc)).split('\n').filter((l) => l.startsWith('serpent:'))[0];

    record.push(
      '## 11. 게임 실행 중 CPU와 메모리 상태를 관찰한다',
      '',
      '게임이 도는 동안 가상 컴퓨터 화면 오른쪽 패널을 읽었습니다.',
      '',
      `- 실행 중인 프로그램 ${s2['실행 중인 프로그램']}, CPU 모드 ${s2['CPU 모드']}, 다음 명령 \`${s2['다음 명령']}\``,
      `- 1.2초 사이: 시스템 호출 ${s1['시스템 호출']} → ${s2['시스템 호출']}, 타이머 틱 ${s1['타이머 틱 (60 Hz)']} → ${s2['타이머 틱 (60 Hz)']}, 실행한 명령 ${s1['실행한 명령 수']} → ${s2['실행한 명령 수']}`,
      `- Z16 사용률 (WAIT 제외) ${s2['Z16 사용률 (WAIT 제외)']}: 게임은 대부분의 시간을 다음 타이머 틱을 기다리며(WAIT) 보냄. 실행한 클록/초 ${s2['실행한 클록/초']}, 명령/초 ${s2['명령/초 (IPS)']}`,
      `- 메모리 창을 뱀 머리가 있는 줄의 글자 화면 메모리 ${rowAddr}에 맞춤: 머리 '>'는 워드 ${headWord} (배경색·글자색·문자 코드 0x3E), 방금 쓰인 워드 ${newWords.join(', ')}`,
      '- "프로그램 6000": 0x6000의 첫 워드 5A50 = 실행 파일 머리말의 마법 수 (커널이 /bin/serpent를 여기에 적재함)',
      `- 프로그램 메모리 ${s1['프로그램 메모리']}: 코드·데이터 ${n(img)}, 전역 변수 ${n(bss)} (배열 grid·body_x·body_y 3 × 1,160워드 포함), 힙 ${n(heap)}, 스택 ${n(stack)}워드`,
      `- 레지스터 패널: ${regs.replace(/^[^]*?바뀐 값은 색으로 표시/, '').replace(/\s+/g, ' ').trim().slice(0, 220)}`,
      `- 키보드 패널: ${keys.split('\n').slice(-1)[0]}`,
      `- Esc → 게임이 끝나고 \`${end}\`, 셸 프롬프트로 돌아옴`,
      '',
    );
    expect(problems).toEqual([]);
    passed++;
  });

  // ── 12 ────────────────────────────────────────────────────────────
  it('12. 고급 언어의 연산이 논리 회로까지 이어지는 과정을 추적한다', async () => {
    const page = await open('/trace');
    await expect.poll(() => page.locator('.trace-out').textContent(), { timeout: 60_000, interval: 300 }).toContain('13 + 7 = 20');

    // trace a sum of our own: the page recompiles the program and reruns it on the precise CPU
    const [a, b] = [100, 55];
    const sum = a + b;
    await page.fill('input[aria-label="왼쪽 수"]', String(a));
    await page.fill('input[aria-label="오른쪽 수"]', String(b));
    await page.getByRole('button', { name: '컴파일하고 다시 실행' }).click();
    await expect.poll(() => page.locator('.trace-out').textContent(), { timeout: 60_000, interval: 300 }).toContain(`${a} + ${b} = ${sum}`);

    expect(await page.locator('section.station').count()).toBe(12);
    expect(await text(page, 'h1')).toContain(`let result = ${a} + ${b};`);
    const seen: string[] = [];

    const tokens = await text(page, '#st-tok');
    seen.push(`02 토큰: ${tokens.match(/글자 \d+개가 토큰 \d+개/)?.[0]}`);
    const asm: string[] = await page.locator('#st-asm table.trace-asm tr').evaluateAll((rs: Element[]) => rs.map((r) => r.querySelector('b')?.textContent ?? ''));
    expect(asm.some((l) => /^ADD\s+R0\s*,/.test(l)), asm.join(' / ')).toBe(true);
    seen.push(`05 어셈블리: ${asm.map((l) => l.replace(/\s+/g, ' ')).join(' / ')}`);
    const mc: string[] = await page.locator('#st-mc .mc-item > div:first-child').evaluateAll((rs: Element[]) => rs.map((r) => (r.textContent ?? '').replace(/\s+/g, ' ').trim()));
    expect(mc.some((l) => l.includes('ADD R0'))).toBe(true);
    seen.push(`06 기계어: ${mc.join(' / ')}`);

    const cyc: string[] = await page.locator('#st-fetch .trace-cycles tbody tr').evaluateAll((rs: Element[]) =>
      rs.map((r) => [...r.querySelectorAll('td')].slice(0, 3).map((c) => (c.textContent ?? '').trim()).join(' ')),
    );
    expect(cyc.length).toBeGreaterThanOrEqual(3);
    for (const st of ['F', 'D', 'E']) expect(cyc.some((c) => c.split(' ')[1] === st), st).toBe(true);
    seen.push(`07 인출·해독, ADD 명령의 클록들: ${cyc.join(' / ')}`);

    const badd = await text(page, '#st-alu .badd');
    expect(badd).toMatch(new RegExp(`${sum}\\s+→ R0`));
    seen.push(`08 ALU: ${badd.match(/플래그:[^\n]*/)?.[0]}`);

    // 09: the 16 full adders of the ripple-carry adder, each with the values of this addition
    const fas: string[] = await page.locator('#st-adder .fachain button.fa').evaluateAll((bs: Element[]) => bs.map((x) => x.getAttribute('title') ?? ''));
    expect(fas.length).toBe(16);
    let carry = 0;
    for (let i = 0; i < 16; i++) {
      const m = fas.find((t) => t.startsWith(`자리 ${i}:`))!.match(/(\d) \+ (\d) \+ (\d) = 합 (\d), 올림 (\d)/)!;
      const [x, y, cin, s, cout] = m.slice(1).map(Number);
      expect([x, y, cin], `bit ${i} inputs`).toEqual([(a >> i) & 1, (b >> i) & 1, carry]);
      expect(s, `bit ${i} sum`).toBe((sum >> i) & 1);
      carry = x + y + cin > 1 ? 1 : 0;
      expect(cout, `bit ${i} carry`).toBe(carry);
    }
    const gates = await text(page, '#st-adder .fagates');
    expect(gates).toMatch(/NAND 15개 중 \d+개의 출력이 이 덧셈에서 바뀌었습니다/);
    seen.push(`09 덧셈기: 전가산기 16개의 자리마다 a + b + 올림 = 합이 ${a}, ${b}, ${sum}의 비트와 일치; ${gates.match(/이 덧셈 하나에[^.]*\./)?.[0]}`);

    const wb: string[] = await page.locator('#st-wb .wb-table tbody tr').evaluateAll((rs: Element[]) => rs.map((r) => (r.textContent ?? '').replace(/\s+/g, ' ')));
    const hex = sum.toString(16).toUpperCase().padStart(4, '0');
    expect(wb[1]).toContain(hex);
    seen.push(`10 되쓰기: R0 ← ${hex}`);
    const mem = await text(page, '#st-mem');
    expect(mem).toContain(`← result = ${sum} (방금 쓴 워드)`);
    seen.push(`11 메모리: ${mem.match(/주소 계산:[^\n]*/)?.[0]}; 그 주소에 ${hex} (result = ${sum})`);
    seen.push(`12 그다음: 출력 \`${(await page.locator('.trace-out').textContent()).trim()}\``);
    await shot(page, 'step-12');

    record.push(
      '## 12. 고급 언어의 연산이 논리 회로까지 이어지는 과정을 추적한다',
      '',
      `추적 화면 \`#/trace\`에서 두 수를 ${a}과 ${b}로 바꾸고 "컴파일하고 다시 실행"을 눌렀습니다. 페이지가 SEED 프로그램을 새로 컴파일하고 정밀 CPU로 실행하며 기록한 12개 정거장:`,
      '',
      ...seen.map((s) => `- ${s}`),
      '',
    );
    expect(problems).toEqual([]);
    passed++;
  });
});
