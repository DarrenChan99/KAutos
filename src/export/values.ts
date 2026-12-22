import { findStep, walk } from "../model/project";
import type { Pose, Project, Step } from "../model/types";
import { isAssumed, runs, wasRight, type Outcome } from "../sim/outcomes";
import { raceFor, type Race } from "./timing";

/** A Cell that a shot aims at, and the simplest run where it does. */
export interface Aim { cell: "A" | "B"; from: Outcome }
/** A shot at the auto target that has no sure Cell: `aims` has two that disagree, or none, or there is a race. */
export interface Undecided { step: Step; aims: Aim[]; race: Race | null }

/** The runs that get to a step, the plan first and those that rest on an assumption last. */
const reaching = (list: Outcome[], id: string): Outcome[] => {
  const all = list.filter(o => runs(o.sim, id));
  return [...all.filter(o => !isAssumed(o.cause)), ...all.filter(o => isAssumed(o.cause))];
};

/** Does the run rest on a side of a pickBySide that nothing found takes? Then the robot is on the wrong half of the field for it. */
const isElsewhere = (p: Project, { cause }: Outcome): boolean => cause.some(c => c.kind === "assumed" && findStep(p, c.stepId)!.step.kind === "pickBySide");

/** What an auto target comes to: the Cells it is, over the runs where the robot is right about the HIVE at every branch before the shot, or else over them all, and two steps whose timing decides it. */
export function settle(p: Project, list: Outcome[], shot: Step): Pick<Undecided, "aims" | "race"> {
  const { id } = shot, right = ({ sim }: Outcome) => [...sim.picks].every(([pick, how]) => sim.spans.get(pick)!.start > sim.spans.get(id)!.start || wasRight(p, pick, how));
  const all = reaching(list, id), sure = all.filter(right), from = sure.length ? sure : all;
  if (from.every(o => isElsewhere(p, o))) return { aims: [], race: null };
  const aims = (["A", "B"] as const).flatMap(cell => { const o = from.find(o => o.sim.aims.get(id) === cell); return o ? [{ cell, from: o }] : []; })
    .sort((a, b) => from.indexOf(a.from) - from.indexOf(b.from));
  let race: Race | null = null;
  if (aims.length === 1) for (const o of from) race ??= raceFor(p, o.sim, shot);
  return { aims, race };
}

/** Where a drive or flower starts, in the simplest run that gets to it. */
export function startOf(list: Outcome[], id: string): { pose: Pose; from: Outcome } | null {
  const from = reaching(list, id).find(o => o.sim.driveStarts.has(id));
  return from ? { pose: from.sim.driveStarts.get(id)!, from } : null;
}

/** The time limit a drive gets when the step has none: half as long again as the sim took. */
export const driveTimeoutMs = (simMs: number): number => Math.max(1000, Math.ceil(simMs * 1.5 / 100) * 100);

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

/** The shots that must be given a Cell before there is Java. */
export const undecided = (p: Project, list: Outcome[], sectionId?: string): Undecided[] => exported(p, sectionId).flatMap(step => {
  if (step.kind !== "shoot" || step.params.target !== "auto") return [];
  const { aims, race } = settle(p, list, step);
  return aims.length === 1 && !race ? [] : [{ step, aims, race }];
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
