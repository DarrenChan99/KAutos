import { findStep, insertStep, isBranch, moveStep, newStep } from "../model/project";
import { trips } from "../model/trips";
import type { Branching, Project, Step } from "../model/types";
import type { SimResult } from "../sim/simulate";
import { sideName } from "./labels";
import type { Sel } from "./session";

type Side = "a" | "b";

/** A place between two steps: before the step now at `index` of one list. */
export interface Spot { owner: string | null; branch: Side | null; index: number }

export const shownSide = (s: Branching, sim: SimResult): Side => s.params.force ?? sim.chosen.get(s.id) ?? "a";

export const stepList = (p: Project, { owner, branch }: Spot): Step[] => {
  const s = owner === null ? null : findStep(p, owner)?.step;
  return !s ? p.steps : s.kind === "section" ? s.children : isBranch(s) ? s.branches[branch ?? "a"] : [];
};

/** When a step began, or null if the run never got to it. */
export function startOf(sim: SimResult, id: string): number | null {
  const span = sim.spans.get(id);
  return span && !span.disabled ? span.start : null;
}

type Hit = NonNullable<ReturnType<typeof findStep>>;
const spotOf = ({ step, list, parent }: Hit): Spot =>
  ({ owner: parent?.id ?? null, branch: parent && isBranch(parent) ? (parent.branches.a === list ? "a" : "b") : null, index: list.indexOf(step) });

/** The side of the nearest branch around a place, such as "Up side", or null when it is in none. */
export function sideAt(p: Project, { owner, branch }: Spot): string | null {
  const hit = owner === null ? null : findStep(p, owner);
  return hit && (isBranch(hit.step) ? `${sideName(hit.step, branch!)} side` : sideAt(p, spotOf(hit)));
}

/** Where Add step puts a step when no gap was picked. */
export function insertTarget(p: Project, sel: Sel, branchSide: (s: Branching) => Side): Spot & { afterName: string | null } {
  const end = (spot: Spot, list: Step[]) => ({ ...spot, index: list.length, afterName: list.at(-1)?.name ?? null });
  const hit = sel.kind === "step" || sel.kind === "waypoint" ? findStep(p, sel.id) : null;
  if (!hit) return end({ owner: null, branch: null, index: 0 }, p.steps);
  const { step } = hit;
  if (isBranch(step)) { const side = branchSide(step); return end({ owner: step.id, branch: side, index: 0 }, step.branches[side]); }
  const at = spotOf(hit);
  return { ...at, index: at.index + 1, afterName: step.name };
}

/** The step a new one at `spot` would follow. */
export const stepBefore = (p: Project, spot: Spot): Step | null => stepList(p, spot)[spot.index - 1] ?? null;

/** The trip a step put at `spot` would belong to. A shot there may close a trip where there is none yet. */
export function landingTrip(p: Project, spot: Spot): number | null {
  const probe = newStep(p, "wait");
  return trips(insertStep(p, spot.owner, spot.branch, spot.index, probe)).get(probe.id) ?? null;
}

/** When a step put at `spot` would start; null if the run never gets there. */
export function insertTime(p: Project, sim: SimResult, spot: Spot): number | null {
  const prev = stepBefore(p, spot), id = prev?.id ?? spot.owner;
  if (id === null) return p.startDelayMs;
  const span = sim.spans.get(id);
  return !span || span.disabled ? null : prev ? span.end : span.start;
}

/** Drop a step at a gap. Returns `p` itself when that is where it already is, or inside itself. */
export function moveTo(p: Project, id: string, spot: Spot): Project {
  const hit = findStep(p, id);
  if (!hit) return p;
  const from = hit.list.indexOf(hit.step), same = hit.list === stepList(p, spot);
  if (same && (spot.index === from || spot.index === from + 1)) return p;
  return moveStep(p, id, spot.owner, spot.branch, same && spot.index > from ? spot.index - 1 : spot.index); // moveStep counts without the step
}
