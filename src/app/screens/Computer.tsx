import { useEffect, useMemo, useRef, useState } from 'react';
import { VmScreen } from '../components/VmScreen';
import { Flags, HexDump, RegTable } from '../components/ui';
import { useVmStarted, vm } from '../lib/vm';
import { beeper } from '../lib/beeper';
import { codeName, KEYBIT_LABELS } from '../lib/keyboard';
import { fmtInt, fmtSI, hex4 } from '../lib/format';
import { rgb12css } from '../lib/screen';
import { disassembleOne } from '../../core/asm/disassembler';
import { MEM } from '../../core/isa/isa';
import type { Frame } from '../worker/protocol';

const SPEEDS: [string, number][] = [
  ['1 MHz', 1_000_000],
  ['4 MHz', 4_000_000],
  ['8 MHz', 8_000_000],
  ['최대', 0],
];

const QUICK: [string, string][] = [
  ['help', '명령 목록'],
  ['ls /bin', '프로그램 목록'],
  ['sysinfo', '시스템 정보'],
  ['mem', '메모리 지도'],
  ['fib 100', '피보나치'],
  ['primes 200', '소수'],
  ['calc', '계산기'],
  ['edit notes.txt', '편집기'],
  ['serpent', '게임: 서펀트'],
  ['bricks', '게임: 브릭스'],
];

type WatchPreset = 'program' | 'stack' | 'pc' | 'text' | 'fb' | 'kernel' | 'custom';
const PRESETS: { id: WatchPreset; label: string }[] = [
  { id: 'program', label: '프로그램 6000' },
  { id: 'pc', label: 'PC 주변' },
  { id: 'stack', label: '스택 SP' },
  { id: 'text', label: '글자 화면 F000' },
  { id: 'fb', label: '그림 화면 E000' },
  { id: 'kernel', label: '커널 0410' },
];


function stateLabel(f: Frame | null): { led: string; text: string } {
  if (!f || !f.powered) return { led: '', text: '꺼짐 (off)' };
  if (f.paused) return { led: 'wait', text: '일시 정지 (paused)' };
  switch (f.state) {
    case 'running':
      return { led: 'run', text: '실행 중 (running)' };
    case 'waiting':
      return { led: 'wait', text: '대기: 인터럽트를 기다림 (WAIT)' };
    case 'halted':
      return { led: 'halt', text: '정지 (HALT)' };
    case 'fault':
      return { led: 'halt', text: '오류로 정지 (fault)' };
    default:
      return { led: '', text: f.state };
  }
}

export default function Computer() {
  const st = useVmStarted();
  const f = st.frame;
  const [keyLog, setKeyLog] = useState<number[]>([]);
  const [sound, setSound] = useState(!beeper.muted);
  const [preset, setPreset] = useState<WatchPreset>('program');
  const [custom, setCustom] = useState('6000');
  const [fbRow, setFbRow] = useState(50);
  const prevInstret = useRef(0);
  const prevRegs = useRef<Frame['regs'] | null>(null);

  useEffect(() => {
    vm.onTone = (freq, ms) => beeper.tone(freq, ms);
    vm.send({ type: 'frames', on: true });
  }, []);

  // Switch the machine on the first time this screen is opened.
  useEffect(() => {
    if (st.ready && f) vm.autoPowerOn(f.powered);
  }, [st.ready, f]);

  useEffect(() => {
    const sym = st.ready?.kernelSymbols;
    switch (preset) {
      case 'program':
        return vm.send({ type: 'watch', addr: MEM.USER_START, count: 64 });
      case 'pc':
        return vm.send({ type: 'watch', addr: 0, count: 64, follow: 'pc' });
      case 'stack':
        return vm.send({ type: 'watch', addr: 0, count: 64, follow: 'sp' });
      case 'text':
        return vm.send({ type: 'watch', addr: MEM.TEXT_START, count: 64 });
      case 'fb':
        return vm.send({ type: 'watch', addr: MEM.FB_START, count: 64 });
      case 'kernel': {
        const a = sym?.find(([n]) => n === 'kctx_sp')?.[1] ?? MEM.KERNEL_START;
        return vm.send({ type: 'watch', addr: a & ~7, count: 64 });
      }
      case 'custom': {
        const a = parseInt(custom, 16);
        if (!Number.isNaN(a)) vm.send({ type: 'watch', addr: a & 0xffff & ~7, count: 64 });
      }
    }
  }, [preset, custom, st.ready]);

  const label = stateLabel(f);
  const since = prevInstret.current;
  const prev = prevRegs.current;
  useEffect(() => {
    if (f) {
      prevInstret.current = f.stats.instret;
      prevRegs.current = f.regs;
    }
  });

  const next = useMemo(() => (f ? disassembleOne(f.next[0], f.next[1], f.regs.pc) : null), [f]);
  const kernelSyms = useMemo(() => {
    const m = new Map<number, string>();
    for (const [n, a] of st.ready?.kernelSymbols ?? []) if (!m.has(a)) m.set(a, n);
    return m;
  }, [st.ready]);

  if (st.fatal)
    return (
      <div className="page-inner">
        <div className="note bad">가상 컴퓨터를 시작하지 못했습니다: {st.fatal}</div>
      </div>
    );

  const hz = f?.hz ?? 8_000_000;
  const precise = f?.precise ?? false;

  return (
    <div className="page-wide">
      <div className="sec" style={{ marginTop: 0 }}>
        <span className="sec-no">L7–8</span>
        <h1>가상 컴퓨터</h1>
        <span className="sec-aside">
          Z16 CPU · 메모리 64K 워드 · 디스크 512K 워드 · DAWN 1.0 · 모든 것이 이 CPU 위에서 실행됩니다
        </span>
      </div>
      <div className="computer-grid">
        <div>
          <VmScreen onKey={(c) => setKeyLog((l) => [...l.slice(-15), c])} />
          <div className="toolbar" style={{ marginTop: 10 }}>
            <button
              className={'btn ' + (f?.powered ? '' : 'primary')}
              onClick={() => vm.send({ type: 'power', on: !f?.powered })}
              disabled={!st.ready}
              title="전원: 끄면 메모리 내용이 사라지고, 켜면 부트 ROM부터 다시 시작합니다"
            >
              <span className={'led ' + label.led} /> 전원 {f?.powered ? '끄기' : '켜기'}
            </button>
            <button className="btn" onClick={() => vm.send({ type: 'reset' })} disabled={!f?.powered} title="리셋: 메모리를 지우고 부트 ROM부터 다시 시작 (디스크는 그대로)">
              리셋
            </button>
            <button className="btn" onClick={() => vm.send({ type: 'pause', paused: !f?.paused })} disabled={!f?.powered}>
              {f?.paused ? '계속' : '일시 정지'}
            </button>
            <span className="sep" />
            <span className="label">클록</span>
            <div className="seg">
              {SPEEDS.map(([l, v]) => (
                <button key={l} className={hz === v && !precise ? 'on' : ''} onClick={() => vm.send({ type: 'speed', hz: v })} disabled={precise}>
                  {l}
                </button>
              ))}
            </div>
            <span className="sep" />
            <div className="seg" title="두 실행 방식은 같은 기계 상태를 공유합니다. 언제든 바꿀 수 있습니다.">
              <button className={!precise ? 'on' : ''} onClick={() => vm.send({ type: 'precise', on: false })}>
                빠른 실행
              </button>
              <button className={precise ? 'on' : ''} onClick={() => vm.send({ type: 'precise', on: true })}>
                정밀 실행
              </button>
            </div>
            <span className="sep" />
            <button
              className="btn ghost"
              onClick={() => {
                beeper.unlock();
                beeper.muted = !beeper.muted;
                setSound(!beeper.muted);
              }}
            >
              소리 {sound ? '켬' : '끔'}
            </button>
          </div>
          {precise && (
            <div className="note warn" style={{ marginTop: 10 }}>
              정밀 실행: 명령마다 인출·해독·실행의 마이크로 연산을 한 클록씩 수행하고, ALU 연산은 NAND 게이트 망을 시뮬레이션해 계산합니다.
              그래서 측정 속도가 8 MHz보다 훨씬 느립니다 (오른쪽 측정값 참고). 기계 상태는 빠른 실행과 같아서 언제든 되돌릴 수 있습니다.
            </div>
          )}
          <div style={{ marginTop: 16 }}>
            <div className="label" style={{ marginBottom: 6 }}>
              셸에 입력하기 — 셸이 입력을 기다릴 때 글자를 키보드 장치에 넣습니다
            </div>
            <div className="chips">
              {QUICK.map(([cmd, t]) => (
                <button key={cmd} className="chip" onClick={() => vm.send({ type: 'type', text: cmd + '\n' })} title={t}>
                  {cmd}
                </button>
              ))}
            </div>
          </div>
          <BuildLog />
        </div>

        <aside>
          <div className="panel" style={{ borderTop: 0, paddingTop: 0 }}>
            <h3>
              <span className={'led ' + label.led} /> 실행 상태
              <span className="aside">{precise ? '정밀 실행 (게이트 ALU)' : hz ? `목표 ${fmtSI(hz, 'Hz')}` : '최대 속도'}</span>
            </h3>
            <div className="stat-grid">
              <span>상태</span>
              <span>{label.text}</span>
              <span>실행 중인 프로그램</span>
              <span>{f?.kernel.prog || (f?.powered ? (f.regs.pc < MEM.ROM_END ? '부트 ROM' : '커널') : '—')}</span>
              <span>CPU 모드</span>
              <span>{f ? (f.regs.flags & 32 ? '사용자 (user)' : '커널 (kernel)') : '—'}</span>
              <span>다음 명령</span>
              <span className="addr">{next && f?.powered ? `${hex4(f.regs.pc)}  ${next.text}` : '—'}</span>
              <UserMemoryRows mem={f?.kernel.userMem ?? null} />
              {f?.haltReason && f.state !== 'running' && f.state !== 'waiting' && (
                <>
                  <span>정지 이유</span>
                  <span className="err">{f.haltReason}</span>
                </>
              )}
            </div>
          </div>

          <div className="panel">
            <h3>
              측정값 <span className="aside">이 브라우저에서 1초마다 실제로 잰 값</span>
            </h3>
            {f ? (
              <div className="stat-grid" data-window={f.stats.window}>
                <span title="1초 동안 흐른 가상 시간을 클록으로 센 값입니다. 최대 속도에서는 기다리는(WAIT) 동안 다음 타이머 틱으로 건너뛰므로 아주 커질 수 있습니다.">
                  가상 시간 클록
                </span>
                <span>{fmtSI(f.stats.cyclesPerSec, 'Hz')}</span>
                <span title="기다림(WAIT)을 빼고 CPU가 실제로 실행한 클록 수를 1초로 나눈 값입니다.">실행한 클록/초</span>
                <span>{fmtSI(f.stats.execPerSec, 'Hz')}</span>
                <span>명령/초 (IPS)</span>
                <span>{fmtSI(f.stats.instrPerSec)}</span>
                <span>실행한 명령 수</span>
                <span>{fmtInt(f.stats.instret)}</span>
                <span>클록 수</span>
                <span>{fmtInt(f.stats.cycles)}</span>
                <span>화면 갱신 (FPS)</span>
                <span>{f.stats.framesPerSec.toFixed(0)}</span>
                <span>Z16 사용률 (WAIT 제외)</span>
                <span>{(f.stats.busy * 100).toFixed(1)}%</span>
                <span>호스트(브라우저) CPU 사용</span>
                <span>{(f.stats.load * 100).toFixed(0)}%</span>
                <span title="타이머 장치의 16비트 레지스터입니다. 65,536틱(18.2분)마다 0으로 돌아갑니다. 셸의 uptime은 커널이 32비트로 세므로 돌아가지 않습니다.">타이머 틱 (60 Hz)</span>
                <span>{fmtInt(f.stats.timerTicks)}</span>
                <span>시스템 호출</span>
                <span>{fmtInt(f.kernel.syscalls)}</span>
                <span>실행한 프로그램</span>
                <span>{f.kernel.programsRun}</span>
                <span>프로그램 오류</span>
                <span>{f.kernel.faults}</span>
                <span>디스크 읽기 / 쓰기</span>
                <span>
                  {fmtInt(f.stats.diskReads)} / {fmtInt(f.stats.diskWrites)}
                </span>
              </div>
            ) : (
              <div className="muted">시스템을 만드는 중…</div>
            )}
          </div>

          {f && (
            <div className="panel">
              <h3>
                레지스터 <span className="aside">바뀐 값은 색으로 표시</span>
              </h3>
              <RegTable regs={f.regs} prev={prev} />
              <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="label">FLAGS</span>
                <Flags flags={f.regs.flags} prev={prev?.flags} />
              </div>
              <div className="small muted" style={{ marginTop: 4 }}>
                USP {hex4(f.regs.usp)} · KSP {hex4(f.regs.ksp)} · 사용 중인 SP는 CPU 모드에 따라 바뀝니다
              </div>
            </div>
          )}

          {f && (
            <div className="panel">
              <h3>
                키보드 <span className="aside">버퍼 {f.stats.kbdBuffered}개 · 누른 횟수 {fmtInt(f.stats.keyEvents)}</span>
              </h3>
              <div className="keymap" title="포트 KBD_KEYS (0x12): 지금 눌려 있는 키의 비트">
                {KEYBIT_LABELS.map(([n, b]) => (
                  <span key={n} className={f.keys & b ? 'on' : ''}>
                    {n}
                  </span>
                ))}
              </div>
              <div className="small" style={{ marginTop: 6 }}>
                <span className="muted">KBD_KEYS </span>
                <span className="addr">{hex4(f.keys)}</span>
                <span className="muted"> · 최근 입력 코드: </span>
                {keyLog.length ? keyLog.map((c, i) => <span key={i}>{codeName(c)}({c}) </span>) : <span className="muted">없음</span>}
              </div>
            </div>
          )}

          {f && (
            <div className="panel">
              <h3>
                메모리 <span className="aside">파란 칸: 방금 쓰인 워드</span>
              </h3>
              <div className="chips" style={{ marginBottom: 8 }}>
                {PRESETS.map((p) => (
                  <button key={p.id} className="chip" style={preset === p.id ? { borderColor: 'var(--ink)', background: 'var(--paper-3)' } : undefined} onClick={() => setPreset(p.id)}>
                    {p.label}
                  </button>
                ))}
                <input
                  className="field"
                  style={{ width: 70, height: 22 }}
                  value={custom}
                  onChange={(e) => {
                    setCustom(e.target.value);
                    setPreset('custom');
                  }}
                  aria-label="주소 (16진수)"
                />
              </div>
              {f.watch && (
                <HexDump
                  addr={f.watch.addr}
                  words={f.watch.words}
                  stamps={f.watch.stamps}
                  since={since}
                  current={preset === 'stack' ? f.regs.r[7] : f.regs.pc}
                  label={(a) => kernelSyms.get(a)}
                />
              )}
            </div>
          )}

          {f && <ScreenMemory f={f} fbRow={fbRow} setFbRow={setFbRow} />}

          <DiskPanel unsaved={f?.diskUnsaved ?? 0} />
        </aside>
      </div>
    </div>
  );
}

function ScreenMemory({ f, fbRow, setFbRow }: { f: Frame; fbRow: number; setFbRow: (n: number) => void }) {
  const text = vm.video.text;
  const fb = vm.video.fb;
  if (f.mode & 2) {
    const base = fbRow * 40;
    const words = Array.from(fb.subarray(base, base + 8));
    return (
      <div className="panel">
        <h3>
          화면 메모리 <span className="aside">그림 화면 줄 {fbRow} · 워드 하나 = 픽셀 4개</span>
        </h3>
        <input type="range" min={0} max={99} value={fbRow} onChange={(e) => setFbRow(+e.target.value)} style={{ width: '100%' }} />
        <div className="hexdump">
          {words.map((w, i) => (
            <div className="row" key={i}>
              <span className="addr">{hex4(MEM.FB_START + base + i)}</span>
              <span>{hex4(w)}</span>
              <span>
                {[12, 8, 4, 0].map((s) => (
                  <span key={s} className="swatch" style={{ background: rgb12css(f.palette[(w >> s) & 15]), marginRight: 2 }} title={`colour ${(w >> s) & 15}`} />
                ))}
              </span>
              <span className="muted">x={i * 4}–{i * 4 + 3}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  const cur = f.cursor < 2000 ? f.cursor : 0;
  const start = Math.max(0, Math.min(2000 - 8, cur - 4));
  return (
    <div className="panel">
      <h3>
        화면 메모리 <span className="aside">커서 주변 글자 칸 · 워드 = 배경&lt;&lt;12 | 글자색&lt;&lt;8 | 문자</span>
      </h3>
      <div className="hexdump">
        {Array.from(text.subarray(start, start + 8)).map((w, i) => {
          const a = start + i;
          const ch = w & 0xff;
          return (
            <div className="row" key={i} style={a === cur ? { background: 'var(--signal-soft)' } : undefined}>
              <span className="addr">{hex4(MEM.TEXT_START + a)}</span>
              <span>{hex4(w)}</span>
              <span className="swatch" style={{ background: rgb12css(f.palette[(w >> 12) & 15]) }} title="배경색" />
              <span className="swatch" style={{ background: rgb12css(f.palette[(w >> 8) & 15]) }} title="글자색" />
              <span>{ch >= 32 && ch < 127 ? `'${String.fromCharCode(ch)}'` : ch ? `#${ch}` : '빈칸'}</span>
              <span className="muted">
                ({a % 80},{Math.floor(a / 80)}){a === cur ? ' ← 커서' : ''}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BuildLog() {
  const st = useVmStarted();
  const r = st.ready;
  return (
    <details style={{ marginTop: 18 }} open={!r}>
      <summary className="caption">
        시스템 빌드 기록 {r ? `— 소스에서 ${r.buildMs.toFixed(0)} ms 만에 만들었습니다 (이 브라우저에서 측정)` : '— 만드는 중…'}
      </summary>
      <p className="prose small muted" style={{ margin: '6px 0' }}>
        페이지를 열 때마다 부트 ROM은 어셈블러로, 커널과 모든 프로그램은 SEED 컴파일러로 소스에서 새로 만들어 디스크에 씁니다. 미리 만들어 둔 이진 파일은 없습니다.
      </p>
      <pre className="log-block">{st.progress.join('\n') || '…'}</pre>
      {r && (
        <table className="grid num small" style={{ marginTop: 8 }}>
          <thead>
            <tr>
              <th>파일</th>
              <th className="r">워드</th>
              <th>설명</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>ROM bootrom</td>
              <td className="r">{r.romWords}</td>
              <td className="muted">부트 ROM (0000–03FF)</td>
            </tr>
            <tr>
              <td>kernel</td>
              <td className="r">{fmtInt(r.kernelWords)}</td>
              <td className="muted">DAWN 커널 (0410부터 적재)</td>
            </tr>
            {r.programs.map((p) => (
              <tr key={p.name}>
                <td>/bin/{p.name}</td>
                <td className="r">{fmtInt(p.words)}</td>
                <td className="muted">{p.title}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}

const USER_WORDS = MEM.USER_STACK_TOP - MEM.USER_START;

/** The running program's memory, as two rows of a stat grid. */
function UserMemoryRows({ mem }: { mem: Frame['kernel']['userMem'] }) {
  const how =
    '실행 파일 머리말(6000번지)의 크기와 전역 변수 크기, 커널 변수 user_brk(힙의 끝), 사용자 스택 포인터로 센 값입니다. ' +
    `사용자 영역은 6000–DFFF, ${fmtInt(USER_WORDS)}워드입니다.`;
  if (!mem)
    return (
      <>
        <span>프로그램 메모리</span>
        <span>—</span>
      </>
    );
  const used = mem.image + mem.bss + mem.heap + mem.stack;
  return (
    <>
      <span title={how}>프로그램 메모리</span>
      <span title={how}>
        {fmtInt(used)} / {fmtInt(USER_WORDS)}워드 ({((used / USER_WORDS) * 100).toFixed(1)}%)
      </span>
      <span title={how}>코드·전역·힙·스택</span>
      <span title={how}>
        {fmtInt(mem.image)} · {fmtInt(mem.bss)} · {fmtInt(mem.heap)} · {fmtInt(mem.stack)}
      </span>
    </>
  );
}

/** unsaved: disk blocks the machine wrote that are not in IndexedDB yet. */
function DiskPanel({ unsaved }: { unsaved: number }) {
  const st = useVmStarted();
  const [busy, setBusy] = useState(false);
  const r = st.ready;
  if (!r) return null;
  const when = st.lastSaved ? new Date(st.lastSaved).toLocaleTimeString() : '';
  const inMemory = r.disk === 'memory';
  return (
    <div className="panel">
      <h3>
        디스크 <span className="aside">{inMemory ? '메모리에만' : 'IndexedDB에 저장'}</span>
      </h3>
      <div className="small">{r.diskNote}</div>
      {inMemory ? (
        <div className="note warn disk-save" data-unsaved="memory" style={{ marginTop: 6 }}>
          이 탭에서 바꾼 파일은 저장되지 않습니다. 다른 탭이 이 컴퓨터를 실행하고 있거나 브라우저 저장소를 쓸 수 없기 때문입니다.
        </div>
      ) : (
        <div className="small muted disk-save" data-unsaved={unsaved} style={{ marginTop: 4 }}>
          {unsaved > 0
            ? `바뀐 블록 ${unsaved}개를 저장하는 중… (CPU가 쉬는 순간에 저장합니다)`
            : when
              ? `모든 변경 저장됨 · 마지막 저장 ${when}`
              : '아직 바뀐 내용 없음'}
          {st.saveError && <span className="err"> · 저장 실패: {st.saveError}</span>}
        </div>
      )}
      <div className="toolbar" style={{ marginTop: 8 }}>
        <button
          className="btn small ghost"
          disabled={busy}
          onClick={async () => {
            if (!confirm('디스크를 처음 상태로 되돌릴까요? /home에 만든 파일이 모두 지워집니다.')) return;
            setBusy(true);
            try {
              await vm.factory();
            } finally {
              setBusy(false);
            }
          }}
        >
          디스크 초기화
        </button>
      </div>
    </div>
  );
}
