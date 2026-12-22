import type { FieldParams } from "../field/field";
import { toDeg, wrapDeg, type Vec } from "../field/geom";
import { walk } from "../model/project";
import type { Project } from "../model/types";
import type { Frame, SimResult } from "../sim/simulate";

type TripMap = Map<string, number | null>;

const dist = (a: Vec, b: Vec) => Math.hypot(b.x - a.x, b.y - a.y);

export const polyD = (pts: Vec[]): string => pts.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ");

/** Polyline with filleted corners (quadratic), so paths read as real robot motion. */
export function rounded(pts: Vec[], r = 260): string {
  return pts.map((b, i) => {
    const a = pts[i - 1], c = pts[i + 1];
    if (!a) return `M${b.x},${b.y}`;
    const l1 = dist(a, b), l2 = c ? dist(b, c) : 0;
    if (!c || l1 === 0 || l2 === 0) return `L${b.x},${b.y}`;
    const k = Math.min(r, l1 / 2, l2 / 2);
    const on = (to: Vec, l: number) => `${b.x + ((to.x - b.x) / l) * k},${b.y + ((to.y - b.y) / l) * k}`;
    return `L${on(a, l1)} Q${b.x},${b.y} ${on(c, l2)}`;
  }).join(" ");
}

/** Direction marks along a polyline, the first at 0.6 of a step. */
export function chevrons(pts: Vec[], stepMm: number, endPadMm: number): { x: number; y: number; deg: number }[] {
  const seg = pts.slice(1).map((b, i) => ({ a: pts[i]!, b, l: dist(pts[i]!, b) }));
  const end = seg.reduce((n, q) => n + q.l, 0) - endPadMm;
  const out: { x: number; y: number; deg: number }[] = [];
  let from = 0, next = stepMm * 0.6;
  for (const { a, b, l } of seg) {
    for (; next < end && next < from + l; next += stepMm) {
      const k = (next - from) / l;
      out.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, deg: toDeg(Math.atan2(b.y - a.y, b.x - a.x)) });
    }
    from += l;
  }
  return out;
}

/** `null` is a step after the last shot. */
export const tripColor = (p: Project, n: number | null): string => n === null ? "var(--park)" : p.tripColors?.[n] ?? `var(--trip-${((n - 1) % 4) + 1})`;

/** Where a wall-mounted element at `p` meets its nearest wall. `deg` turns a shape drawn into +y so it points into the field. */
export function wallMount(p: Vec, size: number): { x: number; y: number; deg: number } {
  return [
    { d: p.y, x: p.x, y: 0, deg: 0 },
    { d: p.x, x: 0, y: p.y, deg: -90 },
    { d: size - p.y, x: p.x, y: size, deg: 180 },
    { d: size - p.x, x: size, y: p.y, deg: 90 },
  ].sort((a, b) => a.d - b.d).map(({ x, y, deg }) => ({ x, y, deg }))[0]!;
}

export const TILES = 6;

/** One tick per tile line, walls included. */
export const axisTicks = (size: number): { at: number; label: string }[] =>
  Array.from({ length: TILES + 1 }, (_, i) => { const at = (size / TILES) * i; return { at, label: String(Math.round(at)) }; });

export const frameAt = (sim: SimResult, t: number): Frame => sim.frames[Math.min(sim.frames.length - 1, Math.max(0, Math.floor(t / 20)))]!;

/** Garden balls not yet collected by `t`. */
export function ballsAt(sim: SimResult, t: number, field: FieldParams): Vec[] {
  const gone = new Set(sim.events.filter(e => e.type === "collect" && e.t <= t).map(e => e.ballId));
  return field.gardenBalls.filter((_, i) => !gone.has(`garden${i + 1}`)); // ids as World names them
}

export interface RobotState { front: "up" | "down"; back: "up" | "down"; arm: "up" | "hover" | "down" }

export const robotState = (f: Frame): RobotState => ({
  front: f.front.down ? "down" : "up",
  back: f.back.down ? "down" : "up",
  arm: f.arm.toLowerCase() as RobotState["arm"],
});

/** Angle to the auto-resolved Cell, relative to the heading. */
export function turretDeg(f: Frame, field: FieldParams): number {
  const c = f.y > field.size / 2 ? field.cellA : field.cellB;
  return wrapDeg(toDeg(Math.atan2(c.y - f.y, c.x - f.x)) - f.deg);
}

/** The driven trail of every drive and flower step that ran, in step order. */
export function tripPaths(p: Project, sim: SimResult, tm: TripMap): { stepId: string; trip: number | null; pts: Vec[] }[] {
  const out: { stepId: string; trip: number | null; pts: Vec[] }[] = [];
  walk(p.steps, s => {
    const pts = sim.trails.get(s.id);
    if (pts) out.push({ stepId: s.id, trip: tm.get(s.id) ?? null, pts });
  });
  return out;
}

export const shotMarks = (_p: Project, sim: SimResult, tm: TripMap): { stepId: string; trip: number | null; at: Vec; cell: "A" | "B" }[] =>
  sim.events.filter(e => e.type === "shot").map(e => {
    const { x, y } = frameAt(sim, e.t);
    return { stepId: e.stepId, trip: tm.get(e.stepId) ?? null, at: { x, y }, cell: e.cell! };
  });
