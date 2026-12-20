/** Number formatting used across the app. */
export const hex4 = (v: number) => (v & 0xffff).toString(16).toUpperCase().padStart(4, '0');
export const hex2 = (v: number) => (v & 0xff).toString(16).toUpperCase().padStart(2, '0');
export const bin16 = (v: number) => (v & 0xffff).toString(2).padStart(16, '0');
export const bin = (v: number, n: number) => (v >>> 0).toString(2).padStart(n, '0').slice(-n);
export const s16 = (v: number) => ((v & 0xffff) ^ 0x8000) - 0x8000;
export const u16 = (v: number) => v & 0xffff;
export const chr = (v: number) => {
  const c = v & 0xff;
  return c >= 32 && c < 127 ? String.fromCharCode(c) : '·';
};
export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}
/** 1234567 → "1.23 M" */
export function fmtSI(n: number, unit = ''): string {
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(2) + ' G' + unit;
  if (a >= 1e6) return (n / 1e6).toFixed(2) + ' M' + unit;
  if (a >= 1e3) return (n / 1e3).toFixed(1) + ' k' + unit;
  return n.toFixed(0) + (unit ? ' ' + unit : '');
}
