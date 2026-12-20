/**
 * The physical keyboard of the virtual computer: turns browser key events
 * into the two things the keyboard device knows — character codes for the
 * key buffer (port KBD_DATA) and the held-key bitmap (port KBD_KEYS).
 */
import { KEYBIT, KEYCODE } from '../../core/machine/devices';

const SPECIAL: Record<string, number> = {
  Enter: KEYCODE.ENTER,
  Backspace: KEYCODE.BACKSPACE,
  Tab: KEYCODE.TAB,
  Escape: KEYCODE.ESC,
  Delete: KEYCODE.DELETE,
  ArrowUp: KEYCODE.UP,
  ArrowDown: KEYCODE.DOWN,
  ArrowLeft: KEYCODE.LEFT,
  ArrowRight: KEYCODE.RIGHT,
  Home: KEYCODE.HOME,
  End: KEYCODE.END,
  PageUp: KEYCODE.PGUP,
  PageDown: KEYCODE.PGDN,
  F1: KEYCODE.F1,
};

/** Character code for the key buffer, or null if the key types nothing. */
export function keyToCode(e: KeyboardEvent): number | null {
  if (e.metaKey || e.altKey) return null;
  const sp = SPECIAL[e.key];
  if (sp !== undefined) return sp;
  if (e.ctrlKey) {
    // Ctrl+letter → control code 1..26 (Ctrl+C = 3 interrupts a program)
    if (/^[a-zA-Z]$/.test(e.key)) return e.key.toUpperCase().charCodeAt(0) & 31;
    return null;
  }
  if (e.key.length === 1) {
    const c = e.key.charCodeAt(0);
    if (c >= 32 && c < 127) return c;
  }
  return null;
}

const BITS: Record<string, number> = {
  ArrowUp: KEYBIT.UP,
  ArrowDown: KEYBIT.DOWN,
  ArrowLeft: KEYBIT.LEFT,
  ArrowRight: KEYBIT.RIGHT,
  Space: KEYBIT.SPACE,
  Enter: KEYBIT.ENTER,
  NumpadEnter: KEYBIT.ENTER,
  Escape: KEYBIT.ESC,
  KeyW: KEYBIT.W,
  KeyA: KEYBIT.A,
  KeyS: KEYBIT.S,
  KeyD: KEYBIT.D,
  ShiftLeft: KEYBIT.SHIFT,
  ShiftRight: KEYBIT.SHIFT,
  ControlLeft: KEYBIT.CTRL,
  ControlRight: KEYBIT.CTRL,
  KeyP: KEYBIT.P,
  KeyR: KEYBIT.R,
  KeyQ: KEYBIT.Q,
};

/** Bit in the held-key bitmap for this physical key (0 if none). */
export function keyBit(e: KeyboardEvent): number {
  return BITS[e.code] ?? 0;
}

export const KEYBIT_LABELS: [string, number][] = Object.entries(KEYBIT).map(([k, v]) => [k, v]);

/** Readable name of a key-buffer code (for the key log). */
export function codeName(c: number): string {
  const names: Record<number, string> = {
    8: 'BS', 9: 'TAB', 10: 'ENTER', 27: 'ESC', 127: 'DEL', 0x80: 'UP', 0x81: 'DOWN', 0x82: 'LEFT', 0x83: 'RIGHT',
    0x84: 'HOME', 0x85: 'END', 0x86: 'PGUP', 0x87: 'PGDN', 0x90: 'F1', 32: 'SPACE',
  };
  if (names[c]) return names[c];
  if (c < 32) return '^' + String.fromCharCode(c + 64);
  return String.fromCharCode(c);
}
