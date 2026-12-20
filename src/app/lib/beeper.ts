/**
 * The speaker. The machine writes a frequency to port SND_FREQ and a
 * duration to SND_DUR; the worker forwards that here and we play a square
 * wave. Browsers only allow sound after a user gesture, so the audio
 * context is created on the first click or key press.
 */
class Beeper {
  private ctx: AudioContext | null = null;
  private busyUntil = 0;
  muted = false;
  volume = 0.05;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      this.ctx = new AudioContext();
    } catch {
      this.ctx = null;
    }
  }

  tone(freq: number, ms: number): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || freq < 20 || freq > 20000 || ms <= 0) return;
    const now = ctx.currentTime;
    const start = Math.max(now, this.busyUntil);
    if (start - now > 0.5) return; // do not let a flood of beeps pile up
    const dur = Math.min(ms, 2000) / 1000;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(this.volume, start);
    gain.gain.setValueAtTime(this.volume, start + Math.max(0, dur - 0.01));
    gain.gain.linearRampToValueAtTime(0, start + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + dur + 0.02);
    this.busyUntil = start + dur;
  }
}

export const beeper = new Beeper();
