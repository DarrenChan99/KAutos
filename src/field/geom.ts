export type Vec = { x: number; y: number };
export type Rect = { x0: number; y0: number; x1: number; y1: number };

export const toRad = (deg: number) => (deg * Math.PI) / 180;
export const toDeg = (rad: number) => (rad * 180) / Math.PI;

/** Wrap to (−180, 180]. */
export function wrapDeg(d: number): number {
  const m = ((((d + 180) % 360) + 360) % 360) - 180; // [−180, 180)
  return m === -180 ? 180 : m;
}

/** 4 corners of a rect centred at (cx,cy), `length` along heading `deg`. */
export function obbCorners(cx: number, cy: number, deg: number, length: number, width: number): Vec[] {
  const a = toRad(deg), c = Math.cos(a), s = Math.sin(a);
  const hl = length / 2, hw = width / 2;
  return ([[hl, hw], [hl, -hw], [-hl, -hw], [-hl, hw]] as const).map(([u, v]) => ({
    x: cx + u * c - v * s,
    y: cy + u * s + v * c,
  }));
}

export function pointInRect(p: Vec, r: Rect): boolean {
  return p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;
}

/** Separating-axis test: oriented rect (4 corners) vs axis-aligned rect. Touching counts as overlap. */
export function obbOverlapsRect(corners: Vec[], r: Rect): boolean {
  const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
  if (Math.max(...xs) < r.x0 || Math.min(...xs) > r.x1) return false;
  if (Math.max(...ys) < r.y0 || Math.min(...ys) > r.y1) return false;
  const rc = [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }];
  for (let i = 0; i < 2; i++) {
    const a = corners[i]!, b = corners[i + 1]!;
    const ax = -(b.y - a.y), ay = b.x - a.x; // edge normal
    const proj = (pts: Vec[]) => pts.map(p => p.x * ax + p.y * ay);
    const o = proj(corners), q = proj(rc);
    if (Math.max(...o) < Math.min(...q) || Math.min(...o) > Math.max(...q)) return false;
  }
  return true;
}

export function distPointSeg(p: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
