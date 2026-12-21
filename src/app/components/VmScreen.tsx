import { useEffect, useRef, useState } from 'react';
import { vm } from '../lib/vm';
import { ScreenRenderer, rgb12css } from '../lib/screen';
import { keyBit, keyToCode } from '../lib/keyboard';
import { beeper } from '../lib/beeper';
import type { Frame } from '../worker/protocol';

/** The 80 × 25 text screen as plain text (rows trimmed, trailing blank rows dropped). */
export function screenToText(text: Uint16Array, mode: number): string {
  if (mode === 2) return '(graphics mode: the text screen is hidden)';
  const rows: string[] = [];
  for (let y = 0; y < 25; y++) {
    let row = '';
    for (let x = 0; x < 80; x++) {
      const c = text[y * 80 + x] & 0xff;
      row += c >= 32 && c < 127 ? String.fromCharCode(c) : ' ';
    }
    rows.push(row.trimEnd());
  }
  while (rows.length && !rows[rows.length - 1]) rows.pop();
  return rows.join('\n');
}

/**
 * The monitor and keyboard of the virtual computer. Click it to connect the
 * keyboard; every key is sent to the machine's keyboard device.
 */
export function VmScreen({ onKey, label }: { onKey?: (code: number) => void; label?: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const gfx = useRef<HTMLCanvasElement>(null);
  const txt = useRef<HTMLCanvasElement>(null);
  const bits = useRef(0);
  const mirror = useRef<HTMLPreElement>(null);
  const [focused, setFocused] = useState(false);
  const [powered, setPowered] = useState(false);

  useEffect(() => {
    const r = new ScreenRenderer(gfx.current!, txt.current!);
    let lastPowered: boolean | null = null;
    // 캔버스는 스크린 리더가 읽을 수 없으므로 글자 화면을 숨은 글로도 비춘다 (최대 1초에 약 6번)
    let mirrorTimer = 0;
    const updateMirror = (f: Frame) => {
      if (mirrorTimer) return;
      mirrorTimer = window.setTimeout(() => {
        mirrorTimer = 0;
        const cur = vm.state.frame ?? f; // 가장 최근 프레임 기준
        if (mirror.current) mirror.current.textContent = cur.powered ? screenToText(vm.video.text, cur.mode) : 'POWER OFF';
      }, 150);
    };
    const apply = (f: Frame) => {
      updateMirror(f);
      r.update({ text: vm.video.text, fb: vm.video.fb, palette: f.palette, mode: f.mode, cursor: f.cursor, powered: f.powered });
      wrap.current?.style.setProperty('--vm-border', f.powered ? rgb12css(f.palette[f.border & 15]) : '#050505');
      if (f.powered !== lastPowered) {
        lastPowered = f.powered;
        setPowered(f.powered);
      }
    };
    if (vm.state.frame) apply(vm.state.frame);
    const off = vm.onFrame(apply);
    const blink = window.setInterval(() => r.blink(), 530);
    const ro = new ResizeObserver(() => r.resize());
    ro.observe(txt.current!);
    return () => {
      off();
      clearTimeout(mirrorTimer);
      clearInterval(blink);
      ro.disconnect();
    };
  }, []);

  const sendBits = () => vm.send({ type: 'keys', bits: bits.current });

  return (
    <div
      ref={wrap}
      className={'vm-screen' + (focused ? ' focused' : '')}
      tabIndex={0}
      role="application"
      aria-label={label ?? 'virtual computer screen and keyboard'}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        bits.current = 0;
        sendBits();
      }}
      onMouseDown={() => beeper.unlock()}
      onKeyDown={(e) => {
        beeper.unlock();
        const ne = e.nativeEvent;
        const b = keyBit(ne);
        if (b && !(bits.current & b)) {
          bits.current |= b;
          sendBits();
        }
        const c = keyToCode(ne);
        if (c !== null) {
          vm.send({ type: 'key', code: c });
          onKey?.(c);
        }
        if (c !== null || b) e.preventDefault();
      }}
      onKeyUp={(e) => {
        const b = keyBit(e.nativeEvent);
        if (b) {
          bits.current &= ~b;
          sendBits();
          e.preventDefault();
        }
      }}
      onPaste={(e) => {
        const text = e.clipboardData.getData('text').slice(0, 60);
        for (const ch of text) {
          const c = ch === '\n' ? 10 : ch.charCodeAt(0);
          if (c === 10 || (c >= 32 && c < 127)) vm.send({ type: 'key', code: c });
        }
        e.preventDefault();
      }}
    >
      <div className="vm-bezel">
        <div className="vm-crt">
          <canvas ref={gfx} className="vm-gfx" />
          <canvas ref={txt} className="vm-txt" />
          {!powered && <div className="vm-off">POWER OFF</div>}
        </div>
      </div>
      <pre ref={mirror} className="vm-mirror" aria-label="screen text" />
      {powered && (
        <div className={'vm-hint' + (focused ? ' on' : '')}>
          {focused ? '● 키보드가 이 컴퓨터에 연결됨 · 다른 곳을 누르면 풀립니다' : '클릭하면 키보드가 이 컴퓨터에 연결됩니다 · click to type'}
        </div>
      )}
    </div>
  );
}
