/** Debugger panels for the workbench machine. */
import { useState } from 'react';
import type { Bench, StopReason } from '../../lib/bench';
import { Flags, HexDump, RegTable } from '../ui';
import { chr, fmtInt, hex4, s16 } from '../../lib/format';
import { MEM } from '../../../core/isa/isa';
import type { CycleRecord } from '../../../core/cpu/micro';

export const STOP_KO: Record<StopReason, string> = {
  loaded: '준비됨 (아직 실행 전)',
  breakpoint: '정지점에서 멈춤',
  halted: 'HALT: 프로그램이 끝났습니다',
  fault: '오류로 정지',
  paused: '일시 정지',
  step: '한 단계 실행함',
  waiting: 'WAIT: 인터럽트를 기다리는데 올 인터럽트가 없습니다',
  poweroff: '전원 꺼짐',
};

export function StatusPanel({ bench, running }: { bench: Bench; running: boolean }) {
  const m = bench.m;
  const at = bench.here;
  const loc = bench.locOf(at);
  const fn = bench.fnAt(at);
  return (
    <div className="dbg-status">
      <div>
        <span className={'led ' + (running ? 'run' : m.state === 'halted' || m.state === 'fault' ? 'halt' : 'wait')} /> <b>{running ? '실행 중' : STOP_KO[bench.stop]}</b>
        {m.state === 'fault' && <div className="err small">{m.haltReason}</div>}
      </div>
      <div className="kv small" style={{ marginTop: 4 }}>
        <span>{at === m.pc ? 'PC' : '멈춘 명령'}</span>
        <span>
          <span className="addr">{hex4(at)}</span> {bench.disasm(at)}
        </span>
        <span>위치</span>
        <span>
          {fn ? fn.name : '—'}
          {loc ? ` · ${loc.file}:${loc.line}` : ''}
        </span>
        <span>명령 / 클록</span>
        <span className="num">
          {fmtInt(m.instret)} / {fmtInt(m.cycles)}
        </span>
      </div>
    </div>
  );
}

export function RegistersPanel({ bench, prev }: { bench: Bench; prev: ReturnType<Bench['m']['regs']> | null }) {
  const r = bench.m.regs();
  return (
    <div className="panel">
      <h3>
        레지스터 <span className="aside">{r.flags & 32 ? '사용자 모드' : '커널 모드'}</span>
      </h3>
      <RegTable regs={r} prev={prev} compact />
      <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="label">FLAGS</span>
        <Flags flags={r.flags} prev={prev?.flags} />
      </div>
    </div>
  );
}

export function CyclesPanel({ cycles }: { cycles: CycleRecord[] }) {
  return (
    <div className="panel">
      <h3>
        마이크로 연산 <span className="aside">"명령 1개"·"클록 1개"로 실행한 클록</span>
      </h3>
      {cycles.length === 0 ? (
        <div className="small muted">정밀 실행으로 한 단계씩 나아가면, 그 명령이 클록마다 한 일이 여기에 나옵니다.</div>
      ) : (
        <table className="grid small num cycles">
          <thead>
            <tr>
              <th>클록</th>
              <th>단계</th>
              <th>이 클록에 한 일</th>
            </tr>
          </thead>
          <tbody>
            {cycles.map((c, i) => (
              <tr key={i} title={c.signals.join('  ')}>
                <td className="muted">{c.cycle + 1}</td>
                <td>
                  <span className={'stage-tag st-' + c.stage}>{c.stage}</span>
                </td>
                <td>
                  {c.rtl}
                  {c.aluName && (
                    <div className="muted">
                      ALU {c.aluName === 'PASSA' ? 'A 통과' : c.aluName === 'PASSB' ? 'B 통과' : c.aluName}{' '}
                      {c.aluName === 'PASSB' ? (c.y ? hex4(c.y.val) : '') : c.x ? hex4(c.x.val) : ''}
                      {c.y && c.aluName !== 'PASSA' && c.aluName !== 'PASSB' ? `, ${hex4(c.y.val)}` : ''} → {c.z !== undefined ? hex4(c.z) : ''}
                    </div>
                  )}
                  {c.mem && (
                    <div className="muted">
                      메모리 {c.mem.op === 'write' ? '쓰기' : '읽기'} [{hex4(c.mem.addr)}] = {hex4(c.mem.val)}
                    </div>
                  )}
                  {c.io && (
                    <div className="muted">
                      포트 {c.io.op === 'out' ? '출력' : '입력'} {hex4(c.io.port)} = {hex4(c.io.val)}
                    </div>
                  )}
                  {c.fault && <div className="err">{c.fault}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function CallStackPanel({ bench, onPick }: { bench: Bench; onPick: (line: number, file: string) => void }) {
  const frames = bench.callStack();
  return (
    <div className="panel">
      <h3>
        호출 스택 <span className="aside">FP 사슬을 거슬러 올라가며 읽음</span>
      </h3>
      {frames.length === 0 ? (
        <div className="small muted">함수 안이 아닙니다.</div>
      ) : (
        <table className="grid small num">
          <tbody>
            {frames.map((f, i) => (
              <tr key={i} className={i === 0 ? 'hl' : ''} onClick={() => f.loc && onPick(f.loc.line, f.loc.file)} style={{ cursor: f.loc ? 'pointer' : 'default' }}>
                <td>
                  <b>{f.fn}</b>({f.args.map((a) => `${a.name}=${s16(a.value)}`).join(', ')})
                </td>
                <td className="muted">{f.loc ? `${f.loc.file}:${f.loc.line}` : ''}</td>
                <td className="addr">{f.fp >= 0 ? 'FP ' + hex4(f.fp) : '프레임 준비 전'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function WatchPanel({ bench, watches, setWatches }: { bench: Bench; watches: string[]; setWatches: (w: string[]) => void }) {
  const [input, setInput] = useState('');
  return (
    <div className="panel">
      <h3>
        감시 <span className="aside">변수 · R0–SP · [주소]</span>
      </h3>
      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          if (input.trim() && !watches.includes(input.trim())) setWatches([...watches, input.trim()]);
          setInput('');
        }}
      >
        <input className="field" style={{ flex: 1, height: 24 }} value={input} onChange={(e) => setInput(e.target.value)} placeholder="예: result, data[3], R0, [0xF000]" />
        <button className="btn small">추가</button>
      </form>
      <table className="grid small num" style={{ marginTop: 6 }}>
        <tbody>
          {watches.map((w) => {
            const v = bench.watch(w);
            return (
              <tr key={w}>
                <td>{w}</td>
                {v.ok ? (
                  <>
                    <td className="r">{s16(v.value!)}</td>
                    <td className="addr">{hex4(v.value!)}</td>
                    <td className="muted">
                      {chr(v.value!)} {v.addr !== undefined ? `@${hex4(v.addr)}` : ''} {v.note ?? ''}
                    </td>
                  </>
                ) : (
                  <td colSpan={3} className="muted">
                    {v.note}
                  </td>
                )}
                <td>
                  <button className="btn small ghost" onClick={() => setWatches(watches.filter((x) => x !== w))} aria-label="지우기">
                    ×
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function MemoryPanel({ bench }: { bench: Bench }) {
  const [mode, setMode] = useState<'sp' | 'data' | 'addr'>('sp');
  const [addrText, setAddrText] = useState('6000');
  const m = bench.m;
  let base: number;
  if (mode === 'sp') base = Math.max(0, Math.min(0x10000 - 48, (m.r[7] & ~7) - 8));
  else if (mode === 'data') {
    const a = bench.b?.asm;
    const start = a?.symbols.get('__end');
    const firstData = a ? [...a.symbols].filter(([n, v]) => a.labels.has(n) && !n.includes('@') && !a.asmLines.has(v) && v >= a.origin && (start === undefined || v < start)).sort((x, y) => x[1] - y[1])[0] : undefined;
    base = firstData ? firstData[1] & ~7 : MEM.USER_START;
  } else base = (parseInt(addrText, 16) || 0) & 0xfff8;
  const words = m.mem.subarray(base, Math.min(0x10000, base + 48));
  const stamps = m.writeStamp.subarray(base, Math.min(0x10000, base + 48));
  const names = bench.symbolNames();
  return (
    <div className="panel">
      <h3>
        메모리 <span className="aside">파란 칸: 마지막으로 멈춘 뒤 바뀐 워드</span>
      </h3>
      <div className="toolbar" style={{ marginBottom: 6 }}>
        <div className="seg">
          <button className={mode === 'sp' ? 'on' : ''} onClick={() => setMode('sp')}>
            스택
          </button>
          <button className={mode === 'data' ? 'on' : ''} onClick={() => setMode('data')}>
            데이터
          </button>
          <button className={mode === 'addr' ? 'on' : ''} onClick={() => setMode('addr')}>
            주소
          </button>
        </div>
        {mode === 'addr' && <input className="field" style={{ width: 70, height: 24 }} value={addrText} onChange={(e) => setAddrText(e.target.value)} aria-label="주소 (16진수)" />}
      </div>
      <HexDump addr={base} words={words} stamps={stamps} since={bench.markInstret} current={mode === 'sp' ? m.r[7] : undefined} label={(a) => names.get(a)} />
    </div>
  );
}

export function HistoryPanel({ bench, onPick }: { bench: Bench; onPick: (line: number, file: string) => void }) {
  const pcs = bench.historyPcs().slice(-24).reverse();
  return (
    <div className="panel">
      <h3>
        실행 기록 <span className="aside">가장 최근 명령이 위</span>
      </h3>
      {pcs.length === 0 ? (
        <div className="small muted">아직 실행한 명령이 없습니다.</div>
      ) : (
        <div className="hexdump">
          {pcs.map((pc, i) => {
            const loc = bench.locOf(pc);
            return (
              <div key={i} className="row" style={{ cursor: loc ? 'pointer' : 'default', opacity: 1 - i * 0.025 }} onClick={() => loc && onPick(loc.line, loc.file)}>
                <span className="addr">{hex4(pc)}</span>
                <span style={{ minWidth: 150 }}>{bench.disasm(pc)}</span>
                <span className="muted">{loc ? `${loc.file}:${loc.line}` : ''}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
