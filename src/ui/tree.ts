import { findStep, moveStep } from "../model/project";
import type { Project, Step } from "../model/types";
import type { SimResult } from "../sim/simulate";
import { tripLabel } from "./labels";
import type { Sel } from "./session";

type Side = "a" | "b";
type TripMap = Map<string, number | null>;
export type Branching = Extract<Step, { kind: "pickByHive" | "pickBySide" }>;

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

const tripKey = (owner: string | null, branch: Side | null, from: number) => `${owner}:${branch}:${from}`;
export const sectionKey = (id: string) => `in:${id}`;

/** The list as shown, top to bottom. `open` holds trip keys, plus the keys `pathKeys` gives for collapsed sections that must show. */
export function buildRows(p: Project, sim: SimResult, tm: TripMap, open: Set<string>): Row[] {
  const startOf = (s: Step) => { const span = sim.spans.get(s.id); return span && !span.disabled ? span.start : null; };
  /** What trip `n` does, looking inside containers. */
  const inTrip = (list: Step[], n: number): Step[] => list.flatMap(s =>
    s.kind === "section" ? inTrip(s.children, n) : isBranch(s) ? inTrip(s.branches[shownSide(s, sim)], n) : tm.get(s.id) === n ? [s] : []);

  const walkList = (list: Step[], owner: string | null, branch: Side | null, depth: number): Row[] =>
    groups(list, tm).flatMap(({ trip, from, steps }) => {
      if (trip === null) return stepRows(steps[0]!, { owner, branch, index: from }, depth);
      const key = tripKey(owner, branch, from), starts = steps.map(startOf).filter(t => t !== null);
      const head: Row = {
        type: "trip", key, trip, label: tripLabel(inTrip(steps, trip)), depth, owner, branch, index: from,
        start: starts.length ? Math.min(...starts) : null, stepIds: steps.map(s => s.id),
      };
      return open.has(key) ? [head, ...steps.flatMap((s, i) => stepRows(s, { owner, branch, index: from + i }, depth + 1))] : [head];
    });

  const stepRows = (step: Step, spot: Spot, depth: number): Row[] => {
    const at = { ...spot, depth, start: startOf(step), trip: tm.get(step.id) ?? null };
    if (isBranch(step)) {
      const side = shownSide(step, sim), other = side === "a" ? "b" : "a";
      return [{ type: "branch", step, side, ...at }, ...walkList(step.branches[side], step.id, side, depth + 1),
        { type: "otherSide", step, ...spot, depth, side: other, count: step.branches[other].length }];
    }
    const isOpen = step.kind === "section" && (!step.collapsed || open.has(sectionKey(step.id)));
    return [{ type: "step", step, open: isOpen, ...at }, ...(isOpen ? walkList(step.children, step.id, null, depth + 1) : [])];
  };
  return walkList(p.steps, null, null, 0);
}

/** The keys of every group and section that must be open for the step's row to show. */
export function pathKeys(p: Project, tm: TripMap, id: string): Set<string> {
  const keys = new Set<string>();
  for (let hit = findStep(p, id); hit; hit = hit.parent && findStep(p, hit.parent.id)) {
    const { step, list, parent } = hit, i = list.indexOf(step);
    const branch = parent && isBranch(parent) ? (parent.branches.a === list ? "a" : "b") : null;
    keys.add(tripKey(parent?.id ?? null, branch, groups(list, tm).filter(g => g.from <= i).at(-1)!.from));
    if (parent) keys.add(sectionKey(parent.id));
  }
  return keys;
}

/** Where Add step puts a step when no gap was picked. */
export function insertTarget(p: Project, sel: Sel, branchSide: (s: Branching) => Side): Spot & { afterName: string | null } {
  const end = (spot: Spot, list: Step[]) => ({ ...spot, index: list.length, afterName: list.at(-1)?.name ?? null });
  const hit = sel.kind === "step" || sel.kind === "waypoint" ? findStep(p, sel.id) : null;
  if (!hit) return end({ owner: null, branch: null, index: 0 }, p.steps);
  const { step, list, parent } = hit;
  if (isBranch(step)) { const side = branchSide(step); return end({ owner: step.id, branch: side, index: 0 }, step.branches[side]); }
  const branch = parent && isBranch(parent) ? (parent.branches.a === list ? "a" : "b") : null;
  return { owner: parent?.id ?? null, branch, index: list.indexOf(step) + 1, afterName: step.name };
}

/** The step a new one at `spot` would follow. */
export const stepBefore = (p: Project, spot: Spot): Step | null => stepList(p, spot)[spot.index - 1] ?? null;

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
