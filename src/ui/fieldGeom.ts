import type { FieldParams } from "../field/field";
import { toDeg, wrapDeg, type Vec } from "../field/geom";
import { findStep, walk } from "../model/project";
import type { Pose, Project } from "../model/types";
import type { Frame, SimResult } from "../sim/simulate";
import type { Launch } from "../sim/world";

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

/** A closed outline with each corner rounded by `r`, or by half its shorter side. The straight parts stay where they are. `open`: a line, whose ends stay sharp. */
export function softD(pts: [number, number][], r: number, open = false): string {
  const n = pts.length, to = (p: [number, number], q: [number, number]) => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]), k = Math.min(r, l / 2) / l; return `${p[0] + (q[0] - p[0]) * k},${p[1] + (q[1] - p[1]) * k}`; };
  return pts.map((p, i) => open && (i === 0 || i === n - 1) ? `${i ? "L" : "M"}${p}` : `${i ? "L" : "M"}${to(p, pts[(i + n - 1) % n]!)}Q${p} ${to(p, pts[(i + 1) % n]!)}`).join("") + (open ? "" : "Z");
}

/** What is left of a step's driven trail at `t`, starting from where the robot is. Null once it is over. */
export function aheadD(sim: SimResult, stepId: string, t: number): string | null {
  const pts = sim.trails.get(stepId), span = sim.spans.get(stepId);
  if (!pts?.length || !span) return null;
  if (t <= span.start) return polyD(pts);
  if (span.end !== null && t >= span.end) return null;
  // The trail has a point per tick the robot was driven, so by now at most one per tick. The latest of the nearest: a path may cross itself.
  const at = poseAt(sim, t), most = Math.min(pts.length - 1, Math.floor((t - span.start) / 20) + 1);
  let near = most;
  for (let i = most; i >= 0; i--) if (dist(pts[i]!, at) < dist(pts[near]!, at) - 1) near = i;
  const rest = pts.slice(near + 1);
  return rest.length ? polyD([at, ...rest]) : null;
}

export const TILES = 6;

/** One tick per tile line, walls included. */
export const axisTicks = (size: number): { at: number; label: string }[] =>
  Array.from({ length: TILES + 1 }, (_, i) => { const at = (size / TILES) * i; return { at, label: String(Math.round(at)) }; });

export const frameAt = (sim: SimResult, t: number): Frame => sim.frames[Math.min(sim.frames.length - 1, Math.max(0, Math.floor(t / 20)))]!;

/** The robot between two ticks, so it glides at any display rate. */
export function poseAt(sim: SimResult, t: number): Pose {
  const a = frameAt(sim, t), b = frameAt(sim, t + 20), k = Math.min(1, (t - a.t) / 20);
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, deg: wrapDeg(a.deg + wrapDeg(b.deg - a.deg) * k) };
}

/** Loose balls not yet collected by `t`: the garden's, then the pollen placed by hand. */
export function ballsAt(sim: SimResult, t: number, { field, pollen = [] }: Pick<Project, "field" | "pollen">): Vec[] {
  const gone = new Set(sim.events.filter(e => e.type === "collect" && e.t <= t).map(e => e.ballId));
  const left = (source: string, at: Vec[]) => at.filter((_, i) => !gone.has(`${source}${i + 1}`)); // ids as World names them
  return [...left("garden", field.gardenBalls), ...left("pollen", pollen)];
}

/** How many balls World puts in each flower. */
export const FLOWER_BALLS = 4;

/** The flowers with nothing left in them at `t`. A robot too full for all of it leaves the rest in. */
export function emptyFlowers(p: Project, sim: SimResult, t: number): number[] {
  const left = new Map<number, number>();
  for (const e of sim.events) {
    const s = e.type === "flower" && e.t <= t ? findStep(p, e.stepId)?.step : undefined;
    if (s?.kind === "flower") left.set(s.params.flower, (left.get(s.params.flower) ?? FLOWER_BALLS) - (e.balls ?? 0));
  }
  return [...left].filter(([, n]) => n <= 0).map(([id]) => id);
}

export interface RobotState { front: "up" | "down"; back: "up" | "down"; arm: "up" | "hover" | "down" }

export const robotState = (f: Frame): RobotState => ({
  front: f.front.down ? "down" : "up",
  back: f.back.down ? "down" : "up",
  arm: f.arm.toLowerCase() as RobotState["arm"],
});

/** The Cell the turret tracks: a running shoot step's own Cell, else the one for the robot's half, as World.resolveTarget("auto"). */
export function aimCell(p: Project, sim: SimResult, f: Frame): "A" | "B" {
  const auto = (y: number) => (y > p.field.size / 2 ? "A" : "B");
  let cell: "A" | "B" = auto(f.y);
  walk(p.steps, s => {
    const span = s.kind === "shoot" ? sim.spans.get(s.id) : undefined;
    if (s.kind !== "shoot" || !span || span.disabled || f.t < span.start) return;
    if (span.end !== null && (f.t > span.end || (span.cut && f.t === span.end))) return;
    // The sim resolves "auto" once, when the step starts. A step cut before its shot has no event to read that from.
    const shot = sim.events.find(e => e.type === "shot" && e.stepId === s.id);
    cell = shot?.cell ?? (s.params.target === "auto" ? auto(frameAt(sim, span.start).y) : s.params.target);
  });
  return cell;
}

/** The drawn Cell, in mm. */
export const CELL = { w: 460, h: 400 };
export const TIP_MS = 200;
/** How long a ball that didn't go in, or a look's answer, stays on the field. */
export const SETTLE_MS = 800;
const IN_FADE_MS = 120;
const MISS_GAP = 90;      // from the Cell's side, and between misses

/** Where a line from `from` to the Cell's centre meets its edge, clear of the label. */
export function cellEdge(from: Vec, cell: Vec): Vec {
  const dx = cell.x - from.x, dy = cell.y - from.y;
  const k = Math.max(0, 1 - Math.min(CELL.w / 2 / Math.abs(dx), CELL.h / 2 / Math.abs(dy)));
  return { x: from.x + dx * k, y: from.y + dy * k };
}

/** How long a ball shows after it lands. */
export const stayMs = (l: Launch): number => (l.result === "in" ? IN_FADE_MS : SETTLE_MS);

const settle = (age: number) => Math.min(1, 2 * (1 - age / SETTLE_MS)); // holds, then fades

/** A ball at `t`: flying, or fading where it came down. Null before it leaves and once it has faded. */
export function launchAt(l: Launch, t: number, field: FieldParams): Vec & { scale: number; opacity: number } | null {
  const age = t - l.landT;
  if (t < l.leaveT || age >= stayMs(l)) return null;
  const cell = l.cell === "A" ? field.cellA : field.cellB, side = l.from.x > cell.x ? 1 : -1;
  const to = l.result === "in" ? cell : l.result === "wasted" ? cellEdge(l.from, cell)
    : { x: cell.x + side * (CELL.w / 2 + MISS_GAP), y: cell.y + (l.ball % 4 - 1.5) * MISS_GAP };
  const k = age >= 0 ? 1 : (t - l.leaveT) / (l.landT - l.leaveT);
  return {
    x: l.from.x + (to.x - l.from.x) * k, y: l.from.y + (to.y - l.from.y) * k,
    scale: 1 + 0.35 * Math.sin(Math.PI * k), // nearer the viewer at the top of its arc
    opacity: age <= 0 ? 1 : l.result === "in" ? 1 - age / IN_FADE_MS : settle(age),
  };
}

/** 1 = up, 0 = down, easing between them just after a tip. */
export function cellLift(sim: SimResult, t: number, cell: "A" | "B"): number {
  const tip = sim.events.filter(e => e.type === "tip" && e.t <= t).at(-1), k = tip ? Math.min(1, (t - tip.t) / TIP_MS) : 1;
  const eased = k * k * (3 - 2 * k);
  return frameAt(sim, t).up === cell ? eased : 1 - eased;
}

/** The count on a Cell that is up, or on the full one while it swings down after its tip. */
export function cellCount(sim: SimResult, t: number, cell: "A" | "B"): { n: number; of: number } {
  const f = frameAt(sim, t);
  if (f.up === cell) return { n: f.count, of: f.need };
  const tip = sim.events.filter(e => e.type === "tip" && e.t <= t).at(-1), { need } = tip ? sim.frames.findLast(q => q.t < tip.t)! : f;
  return { n: need, of: need };
}

/** Looks to draw at `t`: a line while the camera looks, then its answer. The line stays where the robot looked from. */
export function looksAt(p: Project, sim: SimResult, t: number): { stepId: string; cell: "A" | "B"; from: Vec; word: string | null; opacity: number }[] {
  const out: ReturnType<typeof looksAt> = [];
  walk(p.steps, s => {
    const span = s.kind === "look" ? sim.spans.get(s.id) : undefined;
    if (s.kind !== "look" || !span || span.disabled) return;
    const end = span.end ?? sim.forceParkT, age = Math.max(0, t - end);
    if (t < span.start || (span.cut ? t >= end : age >= SETTLE_MS)) return;
    const seen = sim.events.find(e => e.type === "look" && e.stepId === s.id);
    const { cell } = s.params, word = t < end || !seen ? null : !seen.up ? "Not seen" : seen.up === cell ? "Up" : "Down";
    out.push({ stepId: s.id, cell, from: poseAt(sim, Math.min(t, end)), word, opacity: settle(age) });
  });
  return out;
}

/** Angle from the robot to `at`, relative to the heading. */
export const turretDeg = (f: Pose, at: Vec): number => wrapDeg(toDeg(Math.atan2(at.y - f.y, at.x - f.x)) - f.deg);

/** The driven trail of every drive and flower step that ran, in step order. */
export function tripPaths(p: Project, sim: SimResult, tm: TripMap): { stepId: string; trip: number | null; pts: Vec[] }[] {
  const out: { stepId: string; trip: number | null; pts: Vec[] }[] = [];
  walk(p.steps, s => {
    const pts = sim.trails.get(s.id);
    if (pts) out.push({ stepId: s.id, trip: tm.get(s.id) ?? null, pts });
  });
  return out;
}

/** What the other runs drive and this one doesn't, each path once. */
export function otherRoutes(others: SimResult[], shown: SimResult): string[] {
  const paths = (sim: SimResult) => [...sim.trails].filter(([id]) => id !== "forcePark").map(([, pts]) => polyD(pts)), own = new Set(paths(shown));
  return [...new Set(others.flatMap(paths))].filter(d => !own.has(d));
}

export const shotMarks = (_p: Project, sim: SimResult, tm: TripMap): { stepId: string; trip: number | null; at: Vec; cell: "A" | "B" }[] =>
  sim.events.filter(e => e.type === "shot").map(e => {
    const { x, y } = sim.launches.filter(l => l.stepId === e.stepId).at(-1)?.from ?? frameAt(sim, e.t); // a cut shot's totals come after the robot has left
    return { stepId: e.stepId, trip: tm.get(e.stepId) ?? null, at: { x, y }, cell: e.cell! };
  });
