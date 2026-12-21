/**
 * The compiler's intermediate results, one view per stage:
 * tokens → syntax tree → symbols → assembly → machine code, plus the map
 * from source lines to addresses.
 */
import { useMemo, useState, type ReactNode } from 'react';
import type { IdeBuild } from '../../lib/ideBuild';
import type { Token } from '../../../core/seed/lexer';
import { typeStr, sizeOf } from '../../../core/seed/types';
import { disassembleOne } from '../../../core/asm/disassembler';
import { CodeEditor } from '../CodeEditor';
import { VirtualList } from '../VirtualList';
import { EncodedWord } from '../Encoding';
import { hex4 } from '../../lib/format';
import { labelNames } from '../../lib/bench';

export interface StageProps {
  build: IdeBuild;
  /** Editor cursor line (1-based) in the edited file. */
  cursorLine: number;
  /** Address the CPU is about to execute (or null when nothing is loaded). */
  pc: number | null;
  select: (from: number, to: number) => void;
  selectLine: (line: number) => void;
}

const KIND_KO: Record<string, string> = { num: '수', char: '문자', str: '문자열', ident: '이름', kw: '예약어', op: '기호', eof: '끝' };

export function TokensView({ build, cursorLine, select }: StageProps) {
  const toks: Token[] = build.seed?.tokens ?? [];
  if (!build.seed) return <Empty>어셈블리 파일에는 SEED 컴파일러의 토큰 단계가 없습니다. 어셈블러가 줄 단위로 바로 읽습니다.</Empty>;
  const first = toks.findIndex((t) => t.line >= cursorLine);
  return (
    <div className="stage-fill">
      <div className="stage-note">
        어휘 분석 (lexical analysis): 글자의 흐름을 의미 있는 조각(토큰)으로 자릅니다. 토큰 {toks.length.toLocaleString()}개 · {build.seed.timings.lex?.toFixed(2)} ms
      </div>
      <div className="vhead tok-row">
        <span>#</span>
        <span>줄:칸</span>
        <span>종류</span>
        <span>텍스트</span>
        <span>값</span>
      </div>
      <VirtualList
        count={toks.length}
        scrollTo={first}
        render={(i) => {
          const t = toks[i];
          return (
            <div key={i} className={'vrow tok-row' + (t.line === cursorLine ? ' linked' : '')} onClick={() => select(t.pos, t.end)}>
              <span className="muted">{i}</span>
              <span className="muted">
                {t.line}:{t.col}
              </span>
              <span className={'tk tk-' + t.kind}>{KIND_KO[t.kind] ?? t.kind}</span>
              <span className="tok-text">{t.kind === 'eof' ? '⟂' : t.text}</span>
              <span className="muted">{t.value !== undefined ? t.value : t.str ? `${t.str.length}글자` : ''}</span>
            </div>
          );
        }}
      />
    </div>
  );
}

// ── syntax tree ──────────────────────────────────────────────

const NODE_KO: Record<string, string> = {
  fn: '함수', global: '전역 변수', const: '상수', struct: '구조체', import: '가져오기', asm: '어셈블리',
  let: '변수 선언', assign: '대입', expr: '식 문장', if: '조건문 if', while: '반복문 while', for: '반복문 for', return: '반환',
  break: 'break', continue: 'continue', block: '블록',
  num: '수', char: '문자', str: '문자열', bool: '참거짓', null: 'null', name: '이름', unary: '단항 연산', binary: '이항 연산',
  logic: '논리 연산', call: '호출', index: '첨자', field: '필드', cast: '형 변환', sizeof: 'sizeof', arraylit: '배열 값',
  tname: '타입', tptr: '포인터 타입', tarray: '배열 타입', tfn: '함수 타입',
};
const PROP_KO: Record<string, string> = {
  l: '왼쪽', r: '오른쪽', e: '식', args: '인자', callee: '함수', cond: '조건', then: '참일 때', else: '거짓일 때', body: '본문',
  init: '초깃값', value: '값', target: '대상', index: '첨자', from: '시작', to: '끝', items: '원소', type: '타입', ret: '반환 타입',
  of: '원소 타입', size: '크기', t: '타입',
};
const SKIP = new Set(['sym', 'ty', 'cv', 'file', 'line', 'col', 'pos', 'end', 'k', 'endSym', 'span', 'endLine', 'interrupt', 'offset', 'viaPtr']);

type Node = { k: string; line?: number; pos?: number; end?: number; [key: string]: unknown };
const isNode = (v: unknown): v is Node => !!v && typeof v === 'object' && typeof (v as Node).k === 'string';

function nodeSummary(n: Node): string {
  const parts: string[] = [];
  if (typeof n.name === 'string') parts.push(n.name);
  if (typeof n.op === 'string') parts.push(n.op);
  if (n.k === 'num' || n.k === 'char' || n.k === 'bool') parts.push(String(n.value));
  if (n.k === 'str' && Array.isArray(n.codes)) parts.push(JSON.stringify(String.fromCharCode(...(n.codes as number[]))).slice(0, 40));
  if (n.k === 'import') parts.push(String(n.path));
  if (n.k === 'for') parts.push(n.inclusive ? '..=' : '..');
  if (n.k === 'fn' && Array.isArray(n.params)) parts.push(`(${(n.params as { name: string }[]).map((p) => p.name).join(', ')})`);
  return parts.join(' ');
}

function AstNodeView({ n, depth, select, cursorLine }: { n: Node; depth: number; select: StageProps['select']; cursorLine: number }) {
  const kids: [string, Node[]][] = [];
  for (const [key, v] of Object.entries(n)) {
    if (SKIP.has(key)) continue;
    if (isNode(v)) kids.push([key, [v]]);
    else if (Array.isArray(v) && v.some(isNode)) kids.push([key, v.filter(isNode)]);
  }
  const ty = (n as { ty?: Parameters<typeof typeStr>[0] }).ty;
  const cv = (n as { cv?: number }).cv;
  const label = (
    <span className={'ast-label' + (n.line === cursorLine ? ' linked' : '')} onClick={(e) => (e.preventDefault(), n.pos !== undefined && select(n.pos, n.end ?? n.pos))}>
      <b>{NODE_KO[n.k] ?? n.k}</b> <span className="ast-sum">{nodeSummary(n)}</span>
      {ty && <span className="ast-ty"> : {typeStr(ty)}</span>}
      {cv !== undefined && n.k !== 'num' && n.k !== 'char' && n.k !== 'bool' && <span className="ast-cv"> = {cv} (컴파일 때 계산)</span>}
      <span className="ast-line"> {n.line}줄</span>
    </span>
  );
  if (!kids.length) return <div className="ast-leaf">{label}</div>;
  return (
    <details open={depth < 3} className="ast-node">
      <summary>{label}</summary>
      <div className="ast-kids">
        {kids.map(([key, list]) => (
          <div key={key} className="ast-group">
            <span className="ast-prop">{PROP_KO[key] ?? key}</span>
            {list.map((c, i) => (
              <AstNodeView key={i} n={c} depth={depth + 1} select={select} cursorLine={cursorLine} />
            ))}
          </div>
        ))}
      </div>
    </details>
  );
}

export function AstView({ build, select, cursorLine }: StageProps) {
  if (!build.seed) return <Empty>어셈블리 파일에는 구문 트리가 없습니다.</Empty>;
  const ast = build.seed.ast;
  if (!ast) return <Empty>구문 분석까지 가지 못했습니다. 먼저 오류를 고치세요.</Empty>;
  return (
    <div className="stage-scroll">
      <div className="stage-note">
        구문 분석 (parsing): 토큰을 문법 규칙에 맞춰 나무 모양으로 엮습니다. 의미 분석이 끝나면 각 식에 타입(: int)과, 컴파일할 때 계산할 수 있는 값(= 20)이 붙습니다.
        노드를 누르면 소스에서 그 부분이 선택됩니다.
      </div>
      {ast.decls.map((d, i) => (
        <AstNodeView key={i} n={d as unknown as Node} depth={0} select={select} cursorLine={cursorLine} />
      ))}
    </div>
  );
}

// ── symbols ──────────────────────────────────────────────────

export function SymbolsView({ build, selectLine }: StageProps) {
  const c = build.seed?.checked;
  const a = build.asm;
  if (!build.seed) {
    if (!a) return <Empty>어셈블에 실패했습니다.</Empty>;
    const rows = [...a.symbols].sort((x, y) => x[1] - y[1]);
    return (
      <div className="stage-scroll">
        <div className="stage-note">어셈블러의 기호표: 레이블(코드나 데이터의 주소)과 상수(= 로 정한 값).</div>
        <table className="grid small num">
          <thead>
            <tr>
              <th>이름</th>
              <th>값</th>
              <th>종류</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([n, v]) => (
              <tr key={n}>
                <td>{n}</td>
                <td className="addr">{hex4(v)}</td>
                <td className="muted">{a.labels.has(n) ? (n.includes('@') ? '지역 레이블' : '레이블') : '상수'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (!c) return <Empty>의미 분석까지 가지 못했습니다.</Empty>;
  const file = build.srcFile;
  const addr = (label: string) => a?.symbols.get(label);
  const fns = c.functions.filter((f) => f.decl.file === file || addr(f.sym.label) !== undefined);
  const consts = [...c.globals.values()].filter((s) => s.kind === 'const' && (s as { line: number }).line > 0) as Extract<
    typeof c.globals extends Map<string, infer S> ? S : never,
    { kind: 'const' }
  >[];
  return (
    <div className="stage-scroll">
      <div className="stage-note">
        의미 분석 (semantic analysis): 이름이 무엇을 가리키는지, 타입이 맞는지 확인하고 변수마다 자리를 정합니다. 지역 변수는 프레임 포인터(FP)를 기준으로,
        전역 변수는 고정 주소에 놓입니다. {build.seed.timings.sema?.toFixed(2)} ms
      </div>
      <h3 className="stage-h">함수</h3>
      <table className="grid small num">
        <thead>
          <tr>
            <th>함수 · 주소</th>
            <th>매개변수 (자리)</th>
            <th>지역 변수 (자리)</th>
            <th className="r">프레임</th>
          </tr>
        </thead>
        <tbody>
          {fns.map((f) => {
            const ad = addr(f.sym.label);
            return (
              <tr key={f.sym.label} onClick={() => f.decl.file === file && selectLine(f.decl.line)} style={{ cursor: 'pointer', opacity: ad === undefined ? 0.5 : 1 }}>
                <td>
                  <b>{f.decl.name}</b> <span className="addr">{ad !== undefined ? hex4(ad) : '제거됨'}</span>
                  <div className="muted">
                    {typeStr(f.sym.type)} · {f.decl.file}
                  </div>
                </td>
                <td>
                  {f.params.map((p) => (
                    <div key={p.name}>
                      {p.name}: {typeStr(p.type)} <span className="addr">[FP+{p.offset}]</span>
                    </div>
                  ))}
                </td>
                <td>
                  {f.locals
                    .filter((l) => !l.name.includes('$'))
                    .map((l) => (
                      <div key={l.name + l.offset}>
                        {l.name}: {typeStr(l.type)} <span className="addr">[FP{l.offset}]</span>
                      </div>
                    ))}
                </td>
                <td className="r">{f.frameSize}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {c.globalVars.length > 0 && (
        <>
          <h3 className="stage-h">전역 변수</h3>
          <table className="grid small num">
            <thead>
              <tr>
                <th>이름</th>
                <th>타입</th>
                <th>주소</th>
                <th className="r">워드</th>
                <th>파일</th>
              </tr>
            </thead>
            <tbody>
              {c.globalVars.map((g) => {
                const ad = addr(g.sym.label);
                return (
                  <tr key={g.sym.label} style={{ opacity: ad === undefined ? 0.5 : 1 }}>
                    <td>{g.sym.name}</td>
                    <td>{typeStr(g.sym.type)}</td>
                    <td className="addr">{ad !== undefined ? hex4(ad) : '제거됨'}</td>
                    <td className="r">{sizeOf(g.sym.type)}</td>
                    <td className="muted">{g.decl.file}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
      {consts.length > 0 && (
        <>
          <h3 className="stage-h">상수 (컴파일할 때 값으로 바뀜)</h3>
          <div className="chips">
            {consts.slice(0, 200).map((s) => (
              <span key={s.name} className="chip" style={{ cursor: 'default' }}>
                {s.name} = {s.value}
              </span>
            ))}
          </div>
        </>
      )}
      {c.structs.size > 0 && (
        <>
          <h3 className="stage-h">구조체</h3>
          {[...c.structs.values()].map((s) => (
            <div key={s.name} className="small" style={{ marginBottom: 6 }}>
              <b>{s.name}</b> ({s.size}워드):{' '}
              {s.fields.map((f) => (
                <span key={f.name}>
                  {f.name}: {typeStr(f.type)} <span className="addr">+{f.offset}</span>{' '}
                </span>
              ))}
            </div>
          ))}
        </>
      )}
      {build.seed.gen && build.seed.gen.removed.length > 0 && (
        <p className="small muted">
          쓰이지 않아 빠진 함수 {build.seed.gen.removed.length}개 (dead code elimination): {build.seed.gen.removed.join(', ')}
        </p>
      )}
    </div>
  );
}

// ── assembly ─────────────────────────────────────────────────

export function AsmView({ build, cursorLine, pc }: StageProps) {
  const files = build.asmFiles;
  const a = build.asm;
  const pcLoc = pc !== null ? a?.asmLines.get(pc) : undefined;
  const [pick, setPick] = useState<string | null>(null);
  const mainAsm = files.length > 1 ? files[1].name : files[0]?.name;
  const shown = pick && files.some((f) => f.name === pick) ? pick : pcLoc?.file ?? mainAsm;
  const file = files.find((f) => f.name === shown) ?? files[0];
  const linked = useMemo(() => {
    if (!a) return [];
    const out: number[] = [];
    const map = a.srcLines.size ? a.srcLines : a.asmLines;
    for (const [addr, l] of map) {
      if (l.file === build.srcFile && l.line === cursorLine) {
        const al = a.asmLines.get(addr);
        if (al && al.file === file?.name) out.push(al.line);
      }
    }
    return out;
  }, [a, cursorLine, file, build.srcFile]);
  if (!file) return <Empty>어셈블리가 없습니다 (컴파일 오류).</Empty>;
  const exec = pcLoc && pcLoc.file === file.name ? pcLoc.line : null;
  return (
    <div className="stage-fill">
      <div className="stage-note">
        코드 생성 (code generation): 구문 트리를 Z16 어셈블리로 옮깁니다. 파란 줄은 편집기의 커서가 있는 줄에서 나온 명령, 붉은 줄은 CPU가 실행할 명령입니다.
        {build.seed?.timings.codegen !== undefined && ` ${build.seed.timings.codegen.toFixed(2)} ms`}
      </div>
      {files.length > 1 && (
        <div className="tabs small-tabs">
          {files.map((f) => (
            <button key={f.name} className={f.name === file.name ? 'on' : ''} onClick={() => setPick(f.name)}>
              {f.name}
            </button>
          ))}
          {pick && (
            <button onClick={() => setPick(null)} title="실행 위치를 따라가기">
              실행 위치 따라가기
            </button>
          )}
        </div>
      )}
      <div className="stage-editor">
        <CodeEditor value={file.text} lang="zasm" readOnly marks={{ exec, linked, errors: [] }} reveal={exec ? { line: exec, n: pc ?? 0 } : linked.length ? { line: linked[0], n: cursorLine } : null} />
      </div>
    </div>
  );
}

// ── machine code ─────────────────────────────────────────────

export function MachineCodeView({ build, cursorLine, pc, selectLine }: StageProps) {
  const a = build.asm;
  const rows = useMemo(() => (a ? a.listing.filter((l) => l.words.length > 0) : []), [a]);
  const names = useMemo(() => (a ? labelNames(a) : new Map<number, string>()), [a]);
  const map = a ? (a.srcLines.size ? a.srcLines : a.asmLines) : null;
  const [sel, setSel] = useState<number | null>(null);
  if (!a) return <Empty>기계어가 없습니다 (컴파일 오류).</Empty>;
  const pcRow = pc !== null ? rows.findIndex((r) => r.addr <= pc && pc < r.addr + r.words.length) : -1;
  const linkedRow = rows.findIndex((r) => {
    const l = map!.get(r.addr);
    return l && l.file === build.srcFile && l.line === cursorLine;
  });
  const selRow = sel !== null ? rows[sel] : pcRow >= 0 ? rows[pcRow] : linkedRow >= 0 ? rows[linkedRow] : rows[0];
  return (
    <div className="stage-fill">
      <div className="stage-note">
        어셈블 (assembly): 명령마다 16비트 워드 하나, 상수·주소가 필요하면 한 워드 더. 모두 {a.size.toLocaleString()}워드 ({hex4(a.origin)}부터). 줄을 누르면 비트 구성을 아래에 보여 줍니다.
      </div>
      <div className="vhead mc-row">
        <span>주소</span>
        <span>워드</span>
        <span>명령</span>
        <span>출처</span>
      </div>
      <VirtualList
        count={rows.length}
        scrollTo={pcRow >= 0 ? pcRow : linkedRow}
        render={(i) => {
          const r = rows[i];
          const loc = map!.get(r.addr);
          const isCode = a.asmLines.has(r.addr);
          const dis = isCode ? disassembleOne(r.words[0], r.words[1], r.addr, names).text : r.text.trim().slice(0, 40);
          const cls = i === pcRow ? ' exec' : loc && loc.file === build.srcFile && loc.line === cursorLine ? ' linked' : '';
          return (
            <div
              key={i}
              className={'vrow mc-row' + cls + (sel === i ? ' sel' : '')}
              onClick={() => {
                setSel(i);
                if (loc && loc.file === build.srcFile) selectLine(loc.line);
              }}
            >
              <span className="addr">{hex4(r.addr)}</span>
              <span>{r.words.map(hex4).join(' ')}</span>
              <span className={isCode ? '' : 'muted'}>{dis}</span>
              <span className="muted">{loc ? `${loc.file}:${loc.line}` : ''}</span>
            </div>
          );
        }}
      />
      {selRow && a.asmLines.has(selRow.addr) && (
        <div className="enc-box">
          <span className="addr">{hex4(selRow.addr)}</span> <b>{disassembleOne(selRow.words[0], selRow.words[1], selRow.addr, names).text}</b>
          <div style={{ marginTop: 4 }}>
            <EncodedWord w={selRow.words[0]} />
            {selRow.words.length > 1 && (
              <span className="enc-imm">
                + <span className="addr">{hex4(selRow.words[1])}</span> <span className="muted">(두 번째 워드: 즉값 / 주소)</span>
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── source ↔ address map ─────────────────────────────────────

export function SourceMapView({ build, cursorLine, pc, selectLine }: StageProps) {
  const a = build.asm;
  const lines = useMemo(() => {
    if (!a) return [];
    const map = a.srcLines.size ? a.srcLines : a.asmLines;
    const by = new Map<number, number[]>();
    for (const [addr, l] of map) {
      if (l.file !== build.srcFile) continue;
      (by.get(l.line) ?? by.set(l.line, []).get(l.line)!).push(addr);
    }
    return [...by]
      .sort((x, y) => x[0] - y[0])
      .map(([line, addrs]) => {
        addrs.sort((x, y) => x - y);
        const ranges: [number, number][] = [];
        for (const ad of addrs) {
          const w = a.memory.get(ad) ?? 0;
          const len = disassembleOne(w, a.memory.get(ad + 1), ad).words.length;
          const last = ranges[ranges.length - 1];
          if (last && last[1] === ad) last[1] = ad + len;
          else ranges.push([ad, ad + len]);
        }
        return { line, count: addrs.length, words: ranges.reduce((s, r) => s + r[1] - r[0], 0), ranges };
      });
  }, [a, build.srcFile]);
  if (!a) return <Empty>컴파일 오류 때문에 대응표가 없습니다.</Empty>;
  const total = lines.reduce((s, l) => s + l.words, 0);
  return (
    <div className="stage-scroll">
      <div className="stage-note">
        소스 ↔ 기계어 대응표: 이 파일의 줄마다 만들어진 명령의 주소 범위. 모두 {lines.length}줄에서 {total}워드. (라이브러리 함수와 시작 코드는 각자의 파일에 속합니다.)
      </div>
      <table className="grid small num">
        <thead>
          <tr>
            <th className="r">줄</th>
            <th>주소</th>
            <th className="r">명령</th>
            <th className="r">워드</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const hasPc = pc !== null && l.ranges.some(([s, e]) => pc >= s && pc < e);
            return (
              <tr key={l.line} className={hasPc ? 'hl' : l.line === cursorLine ? 'sel' : ''} onClick={() => selectLine(l.line)} style={{ cursor: 'pointer' }}>
                <td className="r">{l.line}</td>
                <td className="addr">{l.ranges.map(([s, e]) => (e - s > 1 ? `${hex4(s)}–${hex4(e - 1)}` : hex4(s))).join(', ')}</td>
                <td className="r">{l.count}</td>
                <td className="r">{l.words}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ── build information ────────────────────────────────────────

export function BuildInfoView({ build }: StageProps) {
  const s = build.seed;
  const a = build.asm;
  const t = s?.timings ?? {};
  return (
    <div className="stage-scroll">
      <div className="stage-note">한 번의 빌드가 지나간 단계와 걸린 시간 (이 브라우저에서 측정).</div>
      <div className="pipeline">
        {(s
          ? [
              ['어휘 분석', t.lex, `${s.tokens.length} 토큰`],
              ['구문 분석', t.parse, `${s.programs.length} 모듈`],
              ['의미 분석', t.sema, s.checked ? `${s.checked.functions.length} 함수` : ''],
              ['코드 생성', t.codegen, s.gen ? `${s.asm.split('\n').length} 줄` : ''],
              ['어셈블', t.asm, a ? `${a.size} 워드` : ''],
            ]
          : [['어셈블', build.ms, a ? `${a.size} 워드` : '']]
        ).map(([name, ms, info], i) => (
          <div key={i} className={'pipe-step' + (ms === undefined ? ' off' : '')}>
            <div className="pipe-name">{name as string}</div>
            <div className="pipe-ms">{ms !== undefined ? `${(ms as number).toFixed(2)} ms` : '—'}</div>
            <div className="pipe-info muted">{info as string}</div>
          </div>
        ))}
      </div>
      {a && (
        <div className="kv small" style={{ marginTop: 12 }}>
          <span>시작 주소 (entry)</span>
          <span className="addr">{a.entry !== null ? hex4(a.entry) : '—'}</span>
          <span>차지하는 메모리</span>
          <span>
            {hex4(a.origin)}–{hex4(a.origin + a.image.length - 1)} ({a.size}워드)
          </span>
          {s?.gen && (
            <>
              <span>BSS (0으로 시작하는 큰 변수)</span>
              <span>{s.gen.bssSize}워드</span>
              <span>최적화</span>
              <span>
                상수 접기 {build.options.fold ? '켬' : '끔'} · 엿보기 최적화 {build.options.optimize ? '켬' : '끔'} · 안 쓰는 함수 제거 {build.options.prune ? '켬' : '끔'}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="stage-empty">{children}</div>;
}
