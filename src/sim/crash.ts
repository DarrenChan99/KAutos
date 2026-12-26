import { flowerRect } from "../field/field";
import { obbCorners, obbOverlapsRect, wrapDeg, type Rect } from "../field/geom";
import type { Pose, Project } from "../model/types";
import type { SimResult } from "./simulate";

/** Something the robot shouldn't touch. `name` reads after "hits". */
export interface Obstacle { id: string; name: string }
/** `stepId` is null for the force park. `at` is where the robot was at `t`. */
export interface Crash { stepId: string | null; t: number; into: Obstacle; at: Pose }

/** Resting against something is fine; this far into it is not. */
const SLACK_MM = 1;
/** Faster than this, in degrees a tick, the robot is turning. */
const TURNING_DEG = 0.5;
const inset = (r: Rect): Rect => ({ x0: r.x0 + SLACK_MM, y0: r.y0 + SLACK_MM, x1: r.x1 - SLACK_MM, y1: r.y1 - SLACK_MM });

/** The walls, HIVE, flowers and midline the robot's footprint is in at a pose. A robot too tall to go under the HIVE can't be anywhere in it. */
export function touching({ robot, field }: Project, at: Pose, length = robot.length): Obstacle[] {
  const corners = obbCorners(at.x, at.y, at.deg, length, robot.width), out: Obstacle[] = [];
  const box = (id: string, name: string, r: Rect) => { if (obbOverlapsRect(corners, inset(r))) out.push({ id, name }); };
  if (corners.some(c => Math.min(c.x, c.y) < -SLACK_MM || Math.max(c.x, c.y) > field.size + SLACK_MM)) out.push({ id: "wall", name: "a wall" });
  if (robot.height >= field.hiveClearance) box("hive", "the HIVE", field.hiveFrame);
  else field.hiveLegs.forEach((r, i) => box(`leg${i}`, "a HIVE leg", r));
  for (const f of field.flowers) box(`flower${f.id}`, `Flower ${f.id}`, flowerRect(f, field.flowerSize));
  if (corners.some(c => c.x > field.midlineX + SLACK_MM)) out.push({ id: "midline", name: "the midline" });
  return out;
}

/**
 * Each time a drive, a flower or the force park runs the robot into something, at the first moment it touches it.
 * What the start pose already touches doesn't count until the robot has left it. Pushing into a flower isn't a hit: the robot stops right at it.
 * A corner that swings into a wall in a turn slides off it, as whenever the robot leaves the start. That counts only if the robot then stops there, or comes too close to fit at any heading.
 */
export function crashes(p: Project, sim: SimResult): Crash[] {
  const out: Crash[] = [], { size } = p.field, half = Math.min(p.robot.length, p.robot.width) / 2 - SLACK_MM;
  const moves = [...sim.driveStarts.keys()].map(id => sim.spans.get(id)!).sort((a, b) => a.start - b.start);
  let inside = new Set(touching(p, p.start).map(o => o.id)), next = 0, stepId = "", was = p.start, brush: Crash | null = null;
  for (const { t, x, y, deg } of sim.frames) {
    const rests = x === was.x && y === was.y && deg === was.deg, moved = moves[next] && moves[next]!.start <= t;
    if (brush && (rests || moved)) { out.push(brush); brush = null; }
    while (moves[next] && moves[next]!.start <= t) stepId = moves[next++]!.stepId;
    if (rests) continue;
    const turning = Math.abs(wrapDeg(deg - was.deg)) > TURNING_DEG, at = was = { x, y, deg }, now = touching(p, at);
    for (const into of now) {
      if (inside.has(into.id)) continue;
      const hit: Crash = { stepId: stepId === "forcePark" ? null : stepId, t, into, at };
      if (into.id === "wall" && turning && Math.min(x, y, size - x, size - y) >= half) brush = hit;
      else out.push(hit);
    }
    inside = new Set(now.map(o => o.id));
    if (!inside.has("wall")) brush = null;
    else if (brush && Math.min(x, y, size - x, size - y) < half) { out.push(brush); brush = null; }
  }
  return out;
}
