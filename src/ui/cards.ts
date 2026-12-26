import { findStep, isBranch } from "../model/project";
import type { Branching, Project, Step } from "../model/types";
import type { SimResult } from "../sim/simulate";
import { tripLabel } from "./labels";
import { shownSide, sideAt, startOf, stepBefore, type Spot } from "./tree";

type Side = "a" | "b";
type TripMap = Map<string, number | null>;

/** `indent`: how many groups it is in, on its own card. `note`: says which of two gaps in one place this is. */
export type Item =
  | Spot & { type: "step"; step: Step; start: number | null; indent: number; open: boolean } // open: a group showing its steps
  | Spot & { type: "branch"; step: Branching; side: Side; start: number | null; indent: number }
  | Spot & { type: "gap"; id: string; empty: boolean; note: string | null };

/** One trip of the route on show, from top to bottom. `trip` is null for the steps after the last shot. `ids`: its rows. */
export interface Card { trip: number | null; label: string; start: number | null; items: Item[]; ids: string[] }

export const gapId = ({ owner, branch, index }: Spot, again = false) => JSON.stringify([owner, branch, index, again]);
export const spotOf = (gap: string): Spot => { const [owner, branch, index] = JSON.parse(gap); return { owner, branch, index }; };

const noteOf = (p: Project, at: Spot): string | null => {
  const prev = stepBefore(p, at);
  if (prev && (prev.kind === "section" || isBranch(prev))) return `After ${prev.name}`;
  return sideAt(p, at) ?? (at.owner === null ? null : `In ${findStep(p, at.owner)!.step.name}`);
};

/** Every trip once, however deep in branches and groups its steps are. A folded group shows its steps while `selId` is among them. */
export function deckOf(p: Project, sim: SimResult, tm: TripMap, selId: string | null): Card[] {
  const cards = new Map<number | null, Card & { steps: Step[] }>(), used = new Set<string>();
  const holding = new Set<string>();
  for (let hit = selId === null ? null : findStep(p, selId); hit?.parent; hit = findStep(p, hit.parent.id)) holding.add(hit.parent.id);

  const cardOf = (s: Step) => {
    const trip = tm.get(s.id) ?? null;
    if (!cards.has(trip)) cards.set(trip, { trip, label: "", start: null, items: [], ids: [], steps: [] });
    return cards.get(trip)!;
  };
  let last = null as (Card & { steps: Step[] }) | null; // the card of the row before
  const gap = (card: Card, at: Spot, empty = false) => {
    const id = gapId(at, used.has(gapId(at)));
    used.add(id);
    card.items.push({ type: "gap", ...at, id, empty, note: null });
  };

  /** `folded`: the trip whose steps a folded group hides; those of other trips show on their own cards. */
  const add = (list: Step[], owner: string | null, branch: Side | null, indents: Map<number | null, number>, folded?: number | null) => list.forEach((step, index) => {
    const card = cardOf(step), at = { owner, branch, index }, start = startOf(sim, step.id), hidden = folded !== undefined && folded === card.trip;
    const indent = indents.get(card.trip) ?? 0, before = card.items.at(-1);
    if (!hidden) {
      if (before?.type !== "gap" || before.owner !== owner || before.branch !== branch || before.index !== index) gap(card, at);
      card.ids.push(step.id);
      last = card;
    }
    if (isBranch(step)) {
      const side = shownSide(step, sim), kids = step.branches[side];
      if (!hidden) { card.items.push({ type: "branch", ...at, step, side, start, indent }); gap(card, { owner: step.id, branch: side, index: 0 }, !kids.length); }
      add(kids, step.id, side, indents, folded);
    } else if (step.kind === "section") {
      const open = !step.collapsed || holding.has(step.id);
      if (!hidden) card.items.push({ type: "step", ...at, step, start, indent, open });
      if (!hidden && open) gap(card, { owner: step.id, branch: null, index: 0 }, !step.children.length);
      add(step.children, step.id, null, new Map(indents).set(card.trip, indent + 1), hidden || open ? folded : card.trip);
    } else {
      card.steps.push(step);
      if (start !== null) card.start = Math.min(card.start ?? Infinity, start);
      if (!hidden) card.items.push({ type: "step", ...at, step, start, indent, open: false });
    }
    if (!hidden) gap(last!, { owner, branch, index: index + 1 });
  });
  add(p.steps, null, null, new Map());

  const out = [...cards.values()].sort((a, b) => (a.trip ?? Infinity) - (b.trip ?? Infinity));
  if (!out.length) out.push({ trip: null, label: "", start: null, items: [{ type: "gap", owner: null, branch: null, index: 0, id: gapId({ owner: null, branch: null, index: 0 }), empty: true, note: null }], ids: [], steps: [] });
  return out.map(({ steps, items, ...card }) => ({
    ...card, label: card.trip === null ? "" : tripLabel(steps, p),
    items: items.map((q, i) => q.type === "gap" && (items[i - 1]?.type === "gap" || items[i + 1]?.type === "gap") ? { ...q, note: noteOf(p, q) } : q),
  }));
}

/** The one to call "what the robot is doing" when several run at once: what moves or shoots, then what waits, then the rest. */
const rank = (s: Step): number => s.kind === "drive" || s.kind === "shoot" || s.kind === "flower" ? 0 : s.kind === "wait" || s.kind === "look" ? 1 : 2;

export interface Run { id: string; a: number; b: number; rank: number }

/** When each step ran, groups and branches aside. */
export function runsOf(p: Project, sim: SimResult): Run[] {
  const out: Run[] = [];
  const add = (list: Step[]): void => list.forEach(s => {
    if (s.kind === "section") return add(s.children);
    if (isBranch(s)) { add(s.branches.a); return add(s.branches.b); }
    const span = sim.spans.get(s.id);
    if (span && !span.disabled) out.push({ id: s.id, a: span.start, b: span.end ?? sim.forceParkT, rank: rank(s) });
  });
  add(p.steps);
  return out;
}

/** The step to point at, at `t`: the main one running, or else the last one that started, or else the first. */
export function runningAt(runs: Run[], t: number): string | null {
  const best = (list: Run[]) => list.reduce<Run | null>((x, r) => !x || r.rank < x.rank || (r.rank === x.rank && r.a >= x.a) ? r : x, null);
  const now = best(runs.filter(r => r.a <= t && t < r.b));
  if (now) return now.id;
  const begun = runs.filter(r => r.a <= t), from = begun.length ? Math.max(...begun.map(r => r.a)) : Math.min(...runs.map(r => r.a));
  return best(runs.filter(r => r.a === from))?.id ?? null;
}

export interface Place { y: number; h: number; inset: number; z: number; peek: "top" | "bottom" | null; shown: boolean }
export const PEEK = 46, MIN_FRONT = 300, STEP_IN = 16, UNDER = 44;

/**
 * Where each of `n` cards goes in a pane `h` high with card `f` in front. They go round: after the last comes the first again, so the front
 * one keeps its place as they turn. The nearest ones show their heads above and below it, as many as fit. `line`: they don't go round, for a first card with nothing before it.
 */
export function places(n: number, f: number, h: number, line = false): Place[] {
  const heads = Math.min(n - 1, Math.max(1, Math.floor((h - MIN_FRONT) / PEEK))), above = line ? 0 : n === 2 ? f : Math.floor(heads / 2), below = heads - above;
  return Array.from({ length: n }, (_, i) => {
    if (i === f) return { y: above * PEEK, h: Math.max(0, h - heads * PEEK), inset: 0, z: n + 1, peek: null, shown: true };
    const down = (i - f + n) % n, up = n - down, under = down <= below || (up > above && down - below <= up - above); // steps on, and steps back
    const off = under ? down : up, k = Math.min(off, (under ? below : above) + 1);
    const y = under ? h - (below - k) * PEEK - PEEK - UNDER : (above - k) * PEEK;
    return { y, h: PEEK + UNDER, inset: k * STEP_IN, z: n - off, peek: under ? "bottom" : "top", shown: off <= (under ? below : above) };
  });
}
