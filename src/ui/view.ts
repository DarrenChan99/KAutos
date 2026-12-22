import { DEFAULT_FIELD } from "../field/field";
import type { Vec } from "../field/geom";

/** The SVG viewBox, in field mm. */
export type View = { x: number; y: number; w: number; h: number };
type Box = { left: number; top: number; width: number; height: number };

const MIN_ZOOM = 0.5, MAX_ZOOM = 8;

export const fitView = (size: number, pad = 60): View => ({ x: -pad, y: -pad, w: size + 2 * pad, h: size + 2 * pad });

/** Factor > 1 zooms in. `at` stays where it is on screen; the zoom is clamped relative to `fit`. */
export function zoomAt(v: View, at: Vec, factor: number, fit: View = fitView(DEFAULT_FIELD.size)): View {
  const w = Math.min(fit.w / MIN_ZOOM, Math.max(fit.w / MAX_ZOOM, v.w / factor)), k = w / v.w;
  return { x: at.x - (at.x - v.x) * k, y: at.y - (at.y - v.y) * k, w, h: v.h * k };
}

/** Moves the view by mm of field. */
export const panBy = (v: View, dx: number, dy: number): View => ({ ...v, x: v.x + dx, y: v.y + dy });

/** Matches the SVG's preserveAspectRatio="xMidYMid meet". */
export const pxPerMm = (v: View, box: { width: number; height: number }): number => Math.min(box.width / v.w, box.height / v.h);

export function clientToField(v: View, box: Box, c: Vec): Vec {
  const s = pxPerMm(v, box);
  return {
    x: v.x + v.w / 2 + (c.x - box.left - box.width / 2) / s,
    y: v.y + v.h / 2 + (c.y - box.top - box.height / 2) / s,
  };
}

export function zoomLabel(v: View, fit: View): string {
  const pct = Math.round((fit.w / v.w) * 100);
  const home = pct === 100 && Math.abs(v.x - fit.x) < 1 && Math.abs(v.y - fit.y) < 1;
  return home ? "Fit" : `${pct}%`;
}

/** Cursor readout in whole mm, or null off the field. */
export function readout(at: Vec, size: number): string | null {
  const inside = at.x >= 0 && at.y >= 0 && at.x <= size && at.y <= size;
  return inside ? `${Math.round(at.x)}, ${Math.round(at.y)}` : null;
}
