import { useEffect, useRef, useState } from 'react';
import { ScreenRenderer, rgb12css } from '../lib/screen';
import { keyBit, keyToCode } from '../lib/keyboard';
import { MEM } from '../../core/isa/isa';
import type { Machine } from '../../core/machine/machine';

/**
 * The screen and keyboard of a machine that runs on this page (the
 * debugger's workbench machine). `version` changes whenever it should redraw.
 */
/** mode를 주면 기계의 화면 모드 대신 그 모드로 그립니다 (예: 프로그램이 끝난 뒤 메모리에 남은 그림 보기). */
export function MachineScreen({ machine, version, onKey, mode }: { machine: Machine; version: number; onKey?: (code: number) => void; mode?: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  const gfx = useRef<HTMLCanvasElement>(null);
  const txt = useRef<HTMLCanvasElement>(null);
  const r = useRef<ScreenRenderer | null>(null);
  const bits = useRef(0);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    r.current = new ScreenRenderer(gfx.current!, txt.current!);
    const blink = window.setInterval(() => r.current?.blink(), 530);
    const ro = new ResizeObserver(() => r.current?.resize());
    ro.observe(txt.current!);
    return () => {
      clearInterval(blink);
      ro.disconnect();
    };
  }, []);

  useEffect(() => {
    const m = machine;
    r.current?.update({
      text: m.mem.subarray(MEM.TEXT_START, MEM.TEXT_START + MEM.TEXT_WORDS),
      fb: m.mem.subarray(MEM.FB_START, MEM.FB_START + MEM.FB_WORDS),
      palette: m.dev.palette,
      mode: mode ?? m.dev.dispMode,
      cursor: m.dev.cursor,
      powered: m.state !== 'poweroff',
    });
    wrap.current?.style.setProperty('--vm-border', rgb12css(m.dev.palette[m.dev.border & 15]));
  }, [machine, version, mode]);

  return (
    <div
      ref={wrap}
      className={'vm-screen small-screen' + (focused ? ' focused' : '')}
      tabIndex={0}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        bits.current = 0;
        machine.dev.setKeys(0);
      }}
      onKeyDown={(e) => {
        const b = keyBit(e.nativeEvent);
        if (b) {
          bits.current |= b;
          machine.dev.setKeys(bits.current);
        }
        const c = keyToCode(e.nativeEvent);
        if (c !== null) {
          machine.dev.typeKey(c);
          onKey?.(c);
        }
        if (c !== null || b) e.preventDefault();
      }}
      onKeyUp={(e) => {
        const b = keyBit(e.nativeEvent);
        if (b) {
          bits.current &= ~b;
          machine.dev.setKeys(bits.current);
        }
      }}
    >
      <div className="vm-bezel">
        <div className="vm-crt">
          <canvas ref={gfx} className="vm-gfx" />
          <canvas ref={txt} className="vm-txt" />
        </div>
      </div>
      <div className={'vm-hint' + (focused ? ' on' : '')}>{focused ? '● 키보드가 이 기계에 연결됨' : '클릭하면 키보드가 이 기계에 연결됩니다'}</div>
    </div>
  );
}
