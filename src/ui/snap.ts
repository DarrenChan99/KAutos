import { distPointSeg, wrapDeg, type Vec } from "../field/geom";
import type { NamedPose, Waypoint } from "../model/types";

export interface Guide { axis: "x" | "y"; at: number }
interface SnapTo { poses: NamedPose[]; prev: Vec | null; seam: number }

/** Snaps to a saved pose, else on each axis to the point before, else to a tile seam. `mm` is how near is near enough. */
export function snapPoint(p: Vec, { poses, prev, seam }: SnapTo, on: boolean, mm = 40): { p: Vec; pose?: string; guides: Guide[] } {
  if (!on) return { p, guides: [] };
  const off = (q: Vec) => Math.hypot(q.x - p.x, q.y - p.y);
  const pose = poses.filter(q => off(q) <= mm).sort((a, b) => off(a) - off(b))[0];
  if (pose) return { p: { x: pose.x, y: pose.y }, pose: pose.name, guides: [] };
  const out = { ...p }, guides: Guide[] = [];
  for (const axis of ["x", "y"] as const) {
    const at = [prev?.[axis], Math.round(p[axis] / seam) * seam].find(v => v !== undefined && Math.abs(v - p[axis]) <= mm);
    if (at !== undefined) { out[axis] = at; guides.push({ axis, at }); }
  }
  return { p: out, guides };
}

const tenth = (n: number) => Math.round(n * 10) / 10;

/** The waypoint a pointer at `p` means, kept on the field. A saved pose brings its own heading; anything else faces `deg`. */
export function placeAt(p: Vec, { size, ...ctx }: SnapTo & { size: number }, on: boolean, deg: number): { w: Waypoint; guides: Guide[] } {
  const inside = (n: number) => Math.min(size, Math.max(0, n));
  const poses = ctx.poses.filter(q => q.x === inside(q.x) && q.y === inside(q.y));
  const hit = snapPoint({ x: inside(p.x), y: inside(p.y) }, { ...ctx, poses }, on);
  const pose = poses.find(q => q.name === hit.pose);
  if (pose) return { w: { x: pose.x, y: pose.y, deg: pose.deg, pose: pose.name }, guides: hit.guides };
  return { w: { x: inside(tenth(hit.p.x)), y: inside(tenth(hit.p.y)), deg }, guides: hit.guides };
}

export const snapHeading = (deg: number, on: boolean, step = 15): number => wrapDeg(on ? Math.round(deg / step) * step : deg);

/** Where in `wps` a new point at `p` goes: into the segment nearest to it. */
export function insertIndex(start: Vec, wps: Vec[], p: Vec): number {
  const off = wps.map((w, i) => distPointSeg(p, wps[i - 1] ?? start, w));
  return Math.max(0, off.indexOf(Math.min(...off)));
}

/** Where a new bend goes between two places: beside the middle, so that there is a curve to see. */
export function newBend(from: Vec, to: Vec, size: number): Vec {
  const inside = (n: number) => tenth(Math.min(size, Math.max(0, n))), dx = to.x - from.x, dy = to.y - from.y, x = (from.x + to.x) / 2, y = (from.y + to.y) / 2;
  const beside = (k: number) => ({ x: x - dy * k, y: y + dx * k }), out = ({ x, y }: Vec) => Math.max(-x, x - size, -y, y - size, 0);
  const at = out(beside(0.3)) <= out(beside(-0.3)) ? beside(0.3) : beside(-0.3);
  return { x: inside(at.x), y: inside(at.y) };
}

/** B_SHOOT_POS → B shoot pose */
export function poseLabel(name: string): string {
  const words = name.toLowerCase().replaceAll("_", " ").replace(/\bpos$/, "pose");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
