import type { Vec } from "../field/geom";

export interface Range { min?: number; max?: number }

/** Plain decimals only: "1e9" is a slip, not a number someone means. */
export function parseNum(text: string, { min = -Infinity, max = Infinity }: Range = {}): number | null {
  const n = /^\s*[+-]?(\d+\.?\d*|\.\d+)\s*$/.test(text) ? Number(text) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

export const fmtMm = (n: number): string => n.toFixed(1);
export const fmtS = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
/** At most `digits` decimals, without trailing zeros. */
export const fmtNum = (n: number, digits = 2): string => String(+n.toFixed(digits));

export const pathLength = (start: Vec, pts: Vec[]): number =>
  pts.reduce((sum, p, i) => { const from = pts[i - 1] ?? start; return sum + Math.hypot(p.x - from.x, p.y - from.y); }, 0);
