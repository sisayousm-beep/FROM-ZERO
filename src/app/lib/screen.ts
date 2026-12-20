/**
 * Draws the machine's video memory on a canvas. This is the "monitor": it
 * only turns memory words into light. Everything on it was written into
 * memory by programs running on the Z16.
 *
 *   text memory  0xF000: 80×25 cells, word = bg<<12 | fg<<8 | char
 *   framebuffer  0xE000: 160×100 pixels, 4 bits each, 4 pixels per word,
 *                        leftmost pixel in the high nibble
 *   mode 1 text, 2 graphics, 3 graphics with text on top (char 0 = transparent)
 */
export const COLS = 80;
export const ROWS = 25;
export const CELL_W = 8;
export const CELL_H = 16;
export const GW = 160;
export const GH = 100;

export function rgb12css(v: number): string {
  const r = (v >> 8) & 15;
  const g = (v >> 4) & 15;
  const b = v & 15;
  return `rgb(${r * 17},${g * 17},${b * 17})`;
}

function rgb12abgr(v: number): number {
  const r = ((v >> 8) & 15) * 17;
  const g = ((v >> 4) & 15) * 17;
  const b = (v & 15) * 17;
  return (0xff << 24) | (b << 16) | (g << 8) | r;
}

export interface VideoState {
  text: Uint16Array;
  fb: Uint16Array;
  palette: ArrayLike<number>;
  mode: number;
  cursor: number;
  powered: boolean;
}

/**
 * Block and line graphics in the upper half of the character set (positions
 * follow the classic PC code page, so programs can use familiar codes).
 */
type Glyph = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => void;
const line = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, segs: string) => {
  const t = Math.max(1, Math.round(w / 8));
  const cx = x + Math.floor(w / 2) - Math.floor(t / 2);
  const cy = y + Math.floor(h / 2) - Math.floor(t / 2);
  if (segs.includes('l')) ctx.fillRect(x, cy, cx - x + t, t);
  if (segs.includes('r')) ctx.fillRect(cx, cy, x + w - cx, t);
  if (segs.includes('u')) ctx.fillRect(cx, y, t, cy - y + t);
  if (segs.includes('d')) ctx.fillRect(cx, cy, t, y + h - cy);
};
const GLYPHS: Record<number, Glyph> = {
  0xdb: (c, x, y, w, h) => c.fillRect(x, y, w, h),
  0xdc: (c, x, y, w, h) => c.fillRect(x, y + h / 2, w, h / 2),
  0xdf: (c, x, y, w, h) => c.fillRect(x, y, w, h / 2),
  0xdd: (c, x, y, w, h) => c.fillRect(x, y, w / 2, h),
  0xde: (c, x, y, w, h) => c.fillRect(x + w / 2, y, w / 2, h),
  0xfe: (c, x, y, w, h) => c.fillRect(x + w / 4, y + h / 2 - w / 4, w / 2, w / 2),
  0xf9: (c, x, y, w, h) => c.fillRect(x + w / 2 - w / 8, y + h / 2 - w / 8, w / 4, w / 4),
  0xc4: (c, x, y, w, h) => line(c, x, y, w, h, 'lr'),
  0xb3: (c, x, y, w, h) => line(c, x, y, w, h, 'ud'),
  0xda: (c, x, y, w, h) => line(c, x, y, w, h, 'rd'),
  0xbf: (c, x, y, w, h) => line(c, x, y, w, h, 'ld'),
  0xc0: (c, x, y, w, h) => line(c, x, y, w, h, 'ru'),
  0xd9: (c, x, y, w, h) => line(c, x, y, w, h, 'lu'),
  0xc5: (c, x, y, w, h) => line(c, x, y, w, h, 'lrud'),
  0xc3: (c, x, y, w, h) => line(c, x, y, w, h, 'rud'),
  0xb4: (c, x, y, w, h) => line(c, x, y, w, h, 'lud'),
  0xc2: (c, x, y, w, h) => line(c, x, y, w, h, 'lrd'),
  0xc1: (c, x, y, w, h) => line(c, x, y, w, h, 'lru'),
};
const SHADES: Record<number, number> = { 0xb0: 0.25, 0xb1: 0.5, 0xb2: 0.75 };

export class ScreenRenderer {
  private gctx: CanvasRenderingContext2D;
  private tctx: CanvasRenderingContext2D;
  private img: ImageData;
  private img32: Uint32Array;
  private prev = new Uint16Array(COLS * ROWS);
  private full = true;
  private palCss: string[] = [];
  private pal32 = new Uint32Array(16);
  private palKey = '';
  private s = 1;
  private v: VideoState | null = null;
  private blinkOn = true;
  private lastCursor = -1;
  fontReady = false;

  constructor(
    private gfx: HTMLCanvasElement,
    private txt: HTMLCanvasElement,
  ) {
    gfx.width = GW;
    gfx.height = GH;
    this.gctx = gfx.getContext('2d')!;
    this.tctx = txt.getContext('2d')!;
    this.img = this.gctx.createImageData(GW, GH);
    this.img32 = new Uint32Array(this.img.data.buffer);
    this.resize();
    if (document.fonts) {
      void document.fonts.load(`${14}px "IBM Plex Mono"`).then(() => {
        this.fontReady = true;
        this.full = true;
        this.draw();
      });
    }
  }

  /** Match the canvas resolution to its displayed size (sharp text on any screen). */
  resize(): void {
    const w = this.txt.clientWidth || COLS * CELL_W;
    const dpr = window.devicePixelRatio || 1;
    const s = Math.max(1, Math.min(4, Math.round((w * dpr) / (COLS * CELL_W))));
    if (s !== this.s || this.txt.width !== COLS * CELL_W * s) {
      this.s = s;
      this.txt.width = COLS * CELL_W * s;
      this.txt.height = ROWS * CELL_H * s;
      this.full = true;
    }
    this.draw();
  }

  update(v: VideoState): void {
    this.v = v;
    this.draw();
  }

  blink(): void {
    this.blinkOn = !this.blinkOn;
    if (this.v && this.v.cursor < COLS * ROWS) this.drawCell(this.v.cursor % COLS, Math.floor(this.v.cursor / COLS));
  }

  private setPalette(p: ArrayLike<number>): void {
    let key = '';
    for (let i = 0; i < 16; i++) key += p[i] + ',';
    if (key === this.palKey) return;
    this.palKey = key;
    for (let i = 0; i < 16; i++) {
      this.palCss[i] = rgb12css(p[i]);
      this.pal32[i] = rgb12abgr(p[i]);
    }
    this.full = true;
  }

  private mode = -1;

  draw(): void {
    const v = this.v;
    if (!v) return;
    this.setPalette(v.palette);
    const mode = v.powered ? v.mode & 3 : 0;
    if (mode !== this.mode) {
      this.mode = mode;
      this.full = true;
      this.gfx.style.visibility = mode & 2 ? 'visible' : 'hidden';
      this.txt.style.visibility = mode & 1 ? 'visible' : 'hidden';
    }
    if (mode & 2) this.drawGraphics(v.fb);
    if (mode & 1) this.drawText(v);
    else this.full = false;
  }

  private drawGraphics(fb: Uint16Array): void {
    const out = this.img32;
    const pal = this.pal32;
    for (let i = 0, p = 0; i < 4000; i++) {
      const w = fb[i];
      out[p++] = pal[(w >> 12) & 15];
      out[p++] = pal[(w >> 8) & 15];
      out[p++] = pal[(w >> 4) & 15];
      out[p++] = pal[w & 15];
    }
    this.gctx.putImageData(this.img, 0, 0);
  }

  private drawText(v: VideoState): void {
    const t = v.text;
    const ctx = this.tctx;
    ctx.font = `${14 * this.s}px "IBM Plex Mono", ui-monospace, monospace`;
    ctx.textBaseline = 'alphabetic';
    const cur = v.cursor < COLS * ROWS ? v.cursor : -1;
    for (let i = 0; i < COLS * ROWS; i++) {
      if (this.full || t[i] !== this.prev[i] || i === cur || i === this.lastCursor) {
        this.prev[i] = t[i];
        this.drawCell(i % COLS, (i / COLS) | 0);
      }
    }
    this.lastCursor = cur;
    this.full = false;
  }

  private drawCell(x: number, y: number): void {
    const v = this.v!;
    const ctx = this.tctx;
    const s = this.s;
    const i = y * COLS + x;
    const w = v.text[i];
    const ch = w & 0xff;
    const fg = (w >> 8) & 15;
    const bg = (w >> 12) & 15;
    const cw = CELL_W * s;
    const chh = CELL_H * s;
    const px = x * cw;
    const py = y * chh;
    if (this.mode === 3 && ch === 0) {
      ctx.clearRect(px, py, cw, chh);
    } else {
      ctx.fillStyle = this.palCss[bg];
      ctx.fillRect(px, py, cw, chh);
      if (ch > 32 && ch < 127) {
        ctx.fillStyle = this.palCss[fg];
        ctx.fillText(String.fromCharCode(ch), px, py + 12 * s);
      } else if (GLYPHS[ch]) {
        ctx.fillStyle = this.palCss[fg];
        GLYPHS[ch](ctx, px, py, cw, chh);
      } else if (SHADES[ch]) {
        ctx.globalAlpha = SHADES[ch];
        ctx.fillStyle = this.palCss[fg];
        ctx.fillRect(px, py, cw, chh);
        ctx.globalAlpha = 1;
      }
    }
    if (i === v.cursor && this.blinkOn && v.powered) {
      ctx.fillStyle = this.palCss[fg === bg ? 15 : fg];
      ctx.fillRect(px, py + 13 * s, cw, 2 * s);
    }
  }
}
