import { findStep, insertStep, moveStep, newStep } from "../model/project";
import { trips } from "../model/trips";
import type { Branching, Project, Step } from "../model/types";
import type { SimResult } from "../sim/simulate";
import { otherSide, sideName, tripLabel } from "./labels";
import type { Sel } from "./session";

type Side = "a" | "b";
type TripMap = Map<string, number | null>;

/** A place between two steps: before the step now at `index` of one list. */
export interface Spot { owner: string | null; branch: Side | null; index: number }

export type Row =
  | Spot & { type: "trip"; key: string; trip: number; label: string; depth: number; start: number | null; stepIds: string[] }
  | Spot & { type: "step"; step: Step; depth: number; start: number | null; trip: number | null; open: boolean } // open: a section showing its steps
  | Spot & { type: "branch"; step: Branching; depth: number; side: Side; start: number | null; trip: number | null }
  | Spot & { type: "otherSide"; step: Branching; depth: number; side: Side; count: number };

export const isBranch = (s: Step): s is Branching => s.kind === "pickByHive" || s.kind === "pickBySide";

export const shownSide = (s: Branching, sim: SimResult): Side => s.params.force ?? sim.chosen.get(s.id) ?? "a";

export const stepList = (p: Project, { owner, branch }: Spot): Step[] => {
  const s = owner === null ? null : findStep(p, owner)?.step;
  return !s ? p.steps : s.kind === "section" ? s.children : isBranch(s) ? s.branches[branch ?? "a"] : [];
};

/** Consecutive steps of one trip; a step after the last shot stands alone. */
function groups(list: Step[], tm: TripMap): { trip: number | null; from: number; steps: Step[] }[] {
  const out: { trip: number | null; from: number; steps: Step[] }[] = [];
  list.forEach((s, from) => {
    const trip = tm.get(s.id) ?? null, last = out.at(-1);
    if (last && trip !== null && last.trip === trip) last.steps.push(s);
    else out.push({ trip, from, steps: [s] });
  });
  return out;
}

/** When a step began, or null if the run never got to it. */
export function startOf(sim: SimResult, id: string): number | null {
  const span = sim.spans.get(id);
  return span && !span.disabled ? span.start : null;
}

const tripKey = (owner: string | null, branch: Side | null, from: number) => `${owner}:${branch}:${from}`;
export const sectionKey = (id: string) => `in:${id}`;

/** The list as shown, top to bottom. `open` holds trip keys, plus the keys of collapsed sections that must show (see `openKeys`). */
export function buildRows(p: Project, sim: SimResult, tm: TripMap, open: Set<string>): Row[] {
  /** What trip `n` does, looking inside containers. */
  const inTrip = (list: Step[], n: number): Step[] => list.flatMap(s =>
    s.kind === "section" ? inTrip(s.children, n) : isBranch(s) ? inTrip(s.branches[shownSide(s, sim)], n) : tm.get(s.id) === n ? [s] : []);

  const walkList = (list: Step[], owner: string | null, branch: Side | null, depth: number): Row[] =>
    groups(list, tm).flatMap(({ trip, from, steps }) => {
      if (trip === null) return stepRows(steps[0]!, { owner, branch, index: from }, depth);
      const key = tripKey(owner, branch, from), starts = steps.map(s => startOf(sim, s.id)).filter(t => t !== null);
      const head: Row = {
        type: "trip", key, trip, label: tripLabel(inTrip(steps, trip)), depth, owner, branch, index: from,
        start: starts.length ? Math.min(...starts) : null, stepIds: steps.map(s => s.id),
      };
      return open.has(key) ? [head, ...steps.flatMap((s, i) => stepRows(s, { owner, branch, index: from + i }, depth + 1))] : [head];
    });

  const stepRows = (step: Step, spot: Spot, depth: number): Row[] => {
    const at = { ...spot, depth, start: startOf(sim, step.id), trip: tm.get(step.id) ?? null };
    if (isBranch(step)) {
      const side = shownSide(step, sim), other = otherSide(side);
      return [{ type: "branch", step, side, ...at }, ...walkList(step.branches[side], step.id, side, depth + 1),
        { type: "otherSide", step, ...spot, depth, side: other, count: step.branches[other].length }];
    }
    const isOpen = step.kind === "section" && (!step.collapsed || open.has(sectionKey(step.id)));
    return [{ type: "step", step, open: isOpen, ...at }, ...(isOpen ? walkList(step.children, step.id, null, depth + 1) : [])];
  };
  return walkList(p.steps, null, null, 0);
}

type Hit = NonNullable<ReturnType<typeof findStep>>;
const spotOf = ({ step, list, parent }: Hit): Spot =>
  ({ owner: parent?.id ?? null, branch: parent && isBranch(parent) ? (parent.branches.a === list ? "a" : "b") : null, index: list.indexOf(step) });
const placeOf = (hit: Hit, tm: TripMap) => ({ ...spotOf(hit), group: groups(hit.list, tm).find(g => g.steps.includes(hit.step))! });

/** The side of the nearest branch around a place, such as "Up side", or null when it is in none. */
export function sideAt(p: Project, { owner, branch }: Spot): string | null {
  const hit = owner === null ? null : findStep(p, owner);
  return hit && (isBranch(hit.step) ? `${sideName(hit.step, branch!)} side` : sideAt(p, spotOf(hit)));
}

/** Which step of its trip's group a step is, counting from 1. */
export function placeInTrip(p: Project, tm: TripMap, id: string): { at: number; of: number } {
  const hit = findStep(p, id)!, { steps } = placeOf(hit, tm).group;
  return { at: steps.indexOf(hit.step) + 1, of: steps.length };
}

/*
 * What is open is remembered as the ids of every step in an open trip, plus the keys of collapsed sections being shown.
 * A trip is open while any of its steps is in there, so it outlives deletes, moves and renumbering, a visible step never vanishes
 * into a folded trip, and each level folds on its own.
 */

/** `opened` plus every trip and section on the way to a step. */
export function unfold(p: Project, tm: TripMap, opened: string[], id: string): string[] {
  const out = new Set(opened);
  for (let hit = findStep(p, id); hit; hit = hit.parent && findStep(p, hit.parent.id)) {
    placeOf(hit, tm).group.steps.forEach(s => out.add(s.id));
    if (hit.parent) out.add(sectionKey(hit.parent.id));
  }
  return [...out];
}

export const fold = (opened: string[], ids: string[]): string[] => opened.filter(x => !ids.includes(x));

/** The `open` set for `buildRows`. */
export const openKeys = (p: Project, tm: TripMap, opened: string[]): Set<string> => new Set(opened.map(id => {
  const hit = findStep(p, id);
  if (!hit) return id; // a section key, or a step undo may bring back
  const { owner, branch, group } = placeOf(hit, tm);
  return tripKey(owner, branch, group.from);
}));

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
