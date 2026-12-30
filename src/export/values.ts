import { findStep, walk } from "../model/project";
import type { Pose, Project, Step } from "../model/types";
import { isAssumed, runs, type Outcome } from "../sim/outcomes";
import type { SimResult } from "../sim/simulate";
import { aimsOf, cellOf, type Aims } from "./aim";

/** The runs that get to a step, the plan first and those that rest on an assumption last. */
const reaching = (list: Outcome[], id: string): Outcome[] => {
  const all = list.filter(o => runs(o.sim, id));
  return [...all.filter(o => !isAssumed(o.cause)), ...all.filter(o => isAssumed(o.cause))];
};

/** Where a drive or flower starts, in the simplest run that gets to it. */
export function startOf(list: Outcome[], id: string): { pose: Pose; from: Outcome } | null {
  const from = reaching(list, id).find(o => o.sim.driveStarts.has(id));
  return from ? { pose: from.sim.driveStarts.get(id)!, from } : null;
}

/** Where the robot is when it starts the first shot after a step. */
export function nextShot(sim: SimResult, id: string): Pose | null {
  const from = sim.spans.get(id)?.start ?? -1, starts = from < 0 ? [] : [...sim.aims.keys()].map(s => sim.spans.get(s)!.start).filter(t => t >= from);
  const at = starts.length ? sim.frames.find(f => f.t === Math.min(...starts)) : undefined, tenth = (n: number) => Math.round(n * 10) / 10;
  return at ? { x: tenth(at.x), y: tenth(at.y), deg: tenth(at.deg) } : null;
}
/** The same, in the simplest run that has one. */
export function nextShotOf(list: Outcome[], id: string): { pose: Pose; from: Outcome } | null {
  for (const from of reaching(list, id)) { const pose = nextShot(from.sim, id); if (pose) return { pose, from }; }
  return null;
}

/** The time limit a drive gets when the step has none: corners and settling at the end take the robot longer than the sim. */
export const driveTimeoutMs = (simMs: number): number => Math.min(30000, Math.max(3000, Math.ceil((simMs * 2 + 1500) / 100) * 100));

/** The time limit from the run where a drive takes longest. Force park cutting it short says nothing of how long it takes. */
export function limitOf(list: Outcome[], id: string): { ms: number; from: Outcome } | null {
  return reaching(list, id).reduce<{ ms: number; from: Outcome } | null>((most, from) => {
    const { start, end, cut } = from.sim.spans.get(id)!, ms = end === null || cut ? 0 : driveTimeoutMs(end - start);
    return ms > (most?.ms ?? 0) ? { ms, from } : most;
  }, null);
}

/** The steps an export has: all of them, or a section and what is in it. */
function exported(p: Project, sectionId?: string): Step[] {
  const out: Step[] = [];
  walk(sectionId === undefined ? p.steps : [findStep(p, sectionId)!.step], s => { out.push(s); });
  return out;
}

/** A shot at the auto target that has no one Cell. */
export interface Undecided { step: Step; aims: Aims }
/** The shots that must be given a Cell before there is Java. */
export const undecided = (p: Project, sectionId?: string): Undecided[] => exported(p, sectionId).flatMap(step => {
  if (step.kind !== "shoot" || step.params.target !== "auto") return [];
  const aims = aimsOf(p, step);
  return cellOf(aims) ? [] : [{ step, aims }];
});

/**
 * What the Java has that no run shows. The drives and flowers no run gets to (`unreached`), and those with a start or time limit from a side
 * that was assumed; the drives force park always cuts short, so their time limit is a default; and whether shots after a tip count on nothing missing.
 */
export function unchecked(p: Project, list: Outcome[], sectionId?: string): { unreached: Step[]; cut: Step[]; assumed: Step[]; misses: boolean } {
  const unreached: Step[] = [], cut: Step[] = [], assumed: Step[] = [], steps = exported(p, sectionId);
  for (const s of steps) {
    if (s.kind !== "drive" && s.kind !== "flower") continue;
    const own = s.params.planStart, start = startOf(list, s.id), timed = s.kind === "drive" && s.params.timeoutMs === undefined, limit = timed ? limitOf(list, s.id) : null;
    if (!start) { if (!own || timed) unreached.push(s); continue; }
    if (timed && !limit) cut.push(s);
    if (!own && isAssumed(start.from.cause) || limit && isAssumed(limit.from.cause)) assumed.push(s);
  }
  let hive = false;
  walk(p.steps, s => { hive ||= s.kind === "pickByHive"; });
  const misses = !hive && list.some(({ sim }) => sim.events.some(e => e.type === "tip" && sim.launches.some(l => l.leaveT > e.t && l.stepId !== e.stepId && steps.some(s => s.id === l.stepId))));
  return { unreached, cut, assumed, misses };
}
