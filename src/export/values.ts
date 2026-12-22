import { findStep, walk } from "../model/project";
import type { Pose, Project, Step } from "../model/types";
import { isAssumed, runs, wasRight, type Outcome } from "../sim/outcomes";

/** A Cell that a shot aims at, and the simplest run where it does. */
export interface Aim { cell: "A" | "B"; from: Outcome }
/** A shot at the auto target that the runs don't settle a Cell for: `aims` has two that disagree, or none. */
export interface Undecided { step: Step; aims: Aim[] }

/** The runs that get to a step, the plan first and those that rest on an assumption last. */
const reaching = (list: Outcome[], id: string): Outcome[] => {
  const all = list.filter(o => runs(o.sim, id));
  return [...all.filter(o => !isAssumed(o.cause)), ...all.filter(o => isAssumed(o.cause))];
};

/** Was a branch made to go by a side the robot isn't on, with the robot still there at `id`? The other half has the other Cell. */
function misplaced(p: Project, { cause, sim }: Outcome, id: string): boolean {
  const at = (step: string) => { const { start } = sim.spans.get(step)!; return { start, ...sim.frames.find(f => f.t >= start)! }; }, now = at(id);
  return cause.some(c => {
    if (c.kind !== "assumed" || findStep(p, c.stepId)!.step.kind !== "pickBySide") return false;
    const then = at(c.stepId);
    return then.start <= now.start && then.x === now.x && then.y === now.y;
  });
}

/** The Cells an auto target is, over the runs where the robot is right about the HIVE at every branch before the shot, or else over them all. */
export function aimsOf(p: Project, list: Outcome[], id: string): Aim[] {
  const right = ({ sim }: Outcome) => [...sim.picks].every(([pick, how]) => sim.spans.get(pick)!.start > sim.spans.get(id)!.start || wasRight(p, pick, how));
  const all = reaching(list, id), sure = all.filter(right), from = sure.length ? sure : all;
  if (from.every(o => misplaced(p, o, id))) return [];
  return (["A", "B"] as const).flatMap(cell => { const o = from.find(o => o.sim.aims.get(id) === cell); return o ? [{ cell, from: o }] : []; })
    .sort((a, b) => from.indexOf(a.from) - from.indexOf(b.from));
}

/** Where a drive or flower starts, in the simplest run that gets to it. */
export function startOf(list: Outcome[], id: string): { pose: Pose; from: Outcome } | null {
  const from = reaching(list, id).find(o => o.sim.driveStarts.has(id));
  return from ? { pose: from.sim.driveStarts.get(id)!, from } : null;
}

/** The time limit a drive gets when the step has none: half as long again as the sim took. */
export const driveTimeoutMs = (simMs: number): number => Math.max(1000, Math.ceil(simMs * 1.5 / 100) * 100);

/** The time limit from the run where a drive takes longest. */
export function limitOf(list: Outcome[], id: string): { ms: number; from: Outcome } | null {
  return reaching(list, id).reduce<{ ms: number; from: Outcome } | null>((most, from) => {
    const { start, end } = from.sim.spans.get(id)!, ms = end === null ? 0 : driveTimeoutMs(end - start);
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
  const aims = aimsOf(p, list, step.id);
  return aims.length === 1 ? [] : [{ step, aims }];
});

/** The drives and flowers no run gets to, whose start or time limit is a default. */
export const defaulted = (p: Project, list: Outcome[], sectionId?: string): Step[] => exported(p, sectionId).filter(s =>
  s.kind === "drive" ? !(s.params.planStart || startOf(list, s.id)) || s.params.timeoutMs === undefined && !limitOf(list, s.id)
  : s.kind === "flower" && !s.params.planStart && !startOf(list, s.id));
