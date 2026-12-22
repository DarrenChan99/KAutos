import { isBranch, walk } from "../model/project";
import type { Branching, Project, Step } from "../model/types";
import { looksBefore, type SimOptions } from "./build";
import { simulate, type SimResult } from "./simulate";

type Side = "a" | "b";
/** One thing that makes a run differ from the plan. "assumed": nothing here was found that leads there, so the branch is made to go that way. */
export type Cause =
  | { kind: "asPlanned" }
  | { kind: "miss"; stepId: string; balls: number }
  | { kind: "misread"; stepId: string }            // a look
  | { kind: "blind"; stepId: string }              // a HIVE branch
  | { kind: "assumed"; stepId: string; side: Side }; // a branch

/** One set of branch sides the auto can take. `picks` are in the order the branches chose. `also`: other causes that lead to the same sides; `optsOf` runs one. */
export interface Outcome { key: string; picks: { stepId: string; side: Side }[]; cause: Cause[]; opts: SimOptions; sim: SimResult; also: Cause[][] }

/** A list this long may not be all of them. */
export const LIMIT = 32;

export const PLAN: Cause[] = [{ kind: "asPlanned" }];

export function optsOf(cause: Cause[]): SimOptions {
  const o: Required<Omit<SimOptions, "force">> = { misses: {}, blind: [], misread: [], assume: {} };
  for (const c of cause) {
    if (c.kind === "miss") o.misses[c.stepId] = c.balls;
    else if (c.kind === "assumed") o.assume[c.stepId] = c.side;
    else if (c.kind !== "asPlanned") o[c.kind].push(c.stepId);
  }
  return o;
}

/** The cause with one more thing going wrong. */
export const withCause = (cause: Cause[], c: Cause): Cause[] => [...cause.filter(x => x.kind !== "asPlanned"), c];
export function without(cause: Cause[], kind: Cause["kind"], stepId: string): Cause[] {
  const left = cause.filter(c => c.kind !== kind || c.kind === "asPlanned" || c.stepId !== stepId);
  return left.length ? left : PLAN;
}
/** The cause with one shot missing this many balls. */
export const withMiss = (cause: Cause[], stepId: string, balls: number): Cause[] => {
  const rest = without(cause, "miss", stepId);
  return balls > 0 ? withCause(rest, { kind: "miss", stepId, balls }) : rest;
};

/** Does `b` have everything in `a`, or more of it? */
const within = (a: Cause[], b: Cause[]): boolean => a.every(x => b.some(y =>
  x.kind === "miss" ? y.kind === "miss" && y.stepId === x.stepId && y.balls >= x.balls : JSON.stringify(x) === JSON.stringify(y)));
export const sameCause = (a: Cause[], b: Cause[]): boolean => within(a, b) && within(b, a);

/** Without the sides that were chosen for viewing: what the robot does. */
export function unforced(p: Project): Project {
  let forced = false;
  walk(p.steps, s => { forced ||= isBranch(s) && !!s.params.force; });
  if (!forced) return p;
  const q = structuredClone(p);
  walk(q.steps, s => { if (isBranch(s)) delete s.params.force; });
  return q;
}

interface Run { cause: Cause[]; sim: SimResult; picks: Outcome["picks"]; sides: Map<string, Side> }
type Search<T> = Generator<void, T, void>;
const flip = (side: Side): Side => side === "a" ? "b" : "a";

/**
 * Finds the outcomes, pausing after every simulated run. From each one found, starting with the plan, it looks at each branch for what would turn it:
 * misses, then the camera, then an assumption. The rows with the fewest causes come first.
 */
export function* search(auto: Project): Search<Outcome[]> {
  const p = unforced(auto), looks = looksBefore(p.steps), steps = new Map<string, Step>();
  walk(p.steps, s => { steps.set(s.id, s); });
  const order = [...steps.keys()].filter(id => isBranch(steps.get(id)!));

  function* run(cause: Cause[]): Search<Run> {
    const sim = simulate(p, optsOf(cause)), at = (id: string) => sim.spans.get(id)!.start;
    const picks = order.filter(id => sim.chosen.has(id)).sort((a, b) => at(a) - at(b)).map(stepId => ({ stepId, side: sim.chosen.get(stepId)! }));
    yield;
    return { cause, sim, picks, sides: sim.chosen };
  }

  const found = new Map<string, Outcome>(), begun = new Set<string>(); // begun: every way a found outcome starts out
  const start = (picks: Outcome["picks"]) => picks.map(k => `${k.stepId}:${k.side}`).join();
  const guess = (cause: Cause[]) => cause.some(c => c.kind === "assumed");
  function add({ cause, sim, picks }: Run): void {
    if (!holds(p, sim, cause)) return; // a new fault can leave an older one with nothing to do
    const key = start([...picks].sort((a, b) => order.indexOf(a.stepId) - order.indexOf(b.stepId))), was = found.get(key);
    if (was) {
      if (guess(was.cause) && !guess(cause)) Object.assign(was, { cause, opts: optsOf(cause), sim }); // something real leads there after all
      else if (!guess(cause) && ![was.cause, ...was.also].some(c => within(c, cause))) was.also.push(cause);
    } else if (found.size < LIMIT) {
      found.set(key, { key, picks, cause, opts: optsOf(cause), sim, also: [] });
      picks.forEach((_, i) => begun.add(start(picks.slice(0, i + 1))));
    }
  }

  /** The fewest misses that do it: in one shot, for each shot it can be, or else in several, from the last one back. */
  function* misses(from: Run, branch: string, turned: (r: Run) => boolean): Search<Run[]> {
    const by = from.sim.spans.get(branch)!.start, shots = new Map<string, { id: string; at: number; had: number; balls: number }>();
    for (const l of from.sim.launches) {
      if (l.landT > by) continue;
      const s = shots.get(l.stepId) ?? { id: l.stepId, at: l.leaveT, had: 0, balls: 0 };
      s.balls++;
      if (l.result === "miss") s.had++;
      shots.set(l.stepId, s);
    }
    const last = [...shots.values()].sort((a, b) => b.at - a.at), hits: { more: number; run: Run }[] = [];
    for (const s of last) {
      for (let balls = s.had + 1; balls <= s.balls; balls++) {
        const r = yield* run(withMiss(from.cause, s.id, balls));
        if (turned(r)) { hits.push({ more: balls - s.had, run: r }); break; }
      }
    }
    if (hits.length) return hits.sort((a, b) => a.more - b.more).map(h => h.run);
    let cause = from.cause;
    for (const s of last) {
      for (let balls = s.had + 1; balls <= s.balls; balls++) {
        cause = withMiss(cause, s.id, balls);
        if (s === last[0]) continue; // the last shot alone wasn't enough
        const r = yield* run(cause);
        if (turned(r)) return [r];
      }
    }
    return [];
  }

  function* expand(from: Run): Search<void> {
    for (const [i, { stepId, side }] of from.picks.entries()) {
      if (found.size >= LIMIT) return;
      const step = steps.get(stepId) as Branching, before = from.picks.slice(0, i), other = flip(side), seenBy = looks.get(stepId) ?? [];
      const turned = (r: Run) => r.sides.get(stepId) === other && before.every(k => r.sides.get(k.stepId) === k.side);
      const isNew = () => !begun.has(start([...before, { stepId, side: other }]));
      if (step.kind === "pickByHive") {
        // It only knows what a look saw. A branch before it that went by the same look settles this one too.
        if (!seenBy.length || before.some(k => String(looks.get(k.stepId)) === String(seenBy))) continue;
        if (isNew()) for (const r of yield* misses(from, stepId, turned)) add(r);
        const far = from.sim.events.filter(e => e.type === "look" && seenBy.includes(e.stepId) && e.far && e.up === e.cell);
        for (const c of [...far.map((e): Cause => ({ kind: "misread", stepId: e.stepId })), { kind: "blind", stepId } as const]) {
          const r = yield* run(withCause(from.cause, c)), pick = r.sim.picks.get(stepId);
          if (turned(r) && pick && (pick.actual === step.params.cell) !== (pick.side === "a")) add(r); // the robot is wrong
        }
      }
      if (isNew()) {
        const r = yield* run(withCause(from.cause, { kind: "assumed", stepId, side: other }));
        if (turned(r)) add(r);
      }
    }
  }

  add(yield* run(PLAN));
  // A Map also goes through what is added on the way.
  for (const { cause, sim, picks } of found.values()) yield* expand({ cause, sim, picks, sides: sim.chosen });
  return [...found.values()].sort((a, b) => a.cause.length - b.cause.length); // the plan was found first, and stays first
}

/** Every set of branch sides the auto can take, the plan first. At most LIMIT. */
export function outcomes(p: Project): Outcome[] {
  const s = search(p);
  for (;;) { const r = s.next(); if (r.done) return r.value; }
}

/** Does what is being tested still happen in this run, which was made with it? */
export const holds = (p: Project, sim: SimResult, cause: Cause[]): boolean => cause.every(c => {
  switch (c.kind) {
    case "asPlanned": return true;
    case "miss": return sim.launches.filter(l => l.stepId === c.stepId && l.result === "miss").length === c.balls;
    case "misread": return sim.events.some(e => e.stepId === c.stepId && e.misread);
    case "blind": return (looksBefore(p.steps).get(c.stepId) ?? []).some(id => sim.events.some(e => e.type === "look" && e.stepId === id && !e.up));
    case "assumed": return sim.chosen.get(c.stepId) === c.side;
  }
});

/** The steps that run in none of the outcomes, without what is inside them. None when the list may not be complete. */
export function neverRuns(p: Project, list: Outcome[]): Step[] {
  const out: Step[] = [], gone = new Set<string>();
  if (list.length > 0 && list.length < LIMIT) walk(p.steps, (s, _, parent) => {
    if (list.some(o => { const span = o.sim.spans.get(s.id); return span && !span.disabled; })) return;
    gone.add(s.id);
    if (!parent || !gone.has(parent.id)) out.push(s);
  });
  return out;
}

/** The HIVE branches with no look to go by. */
export function picksWithoutLook(p: Project): Branching[] {
  const looks = looksBefore(p.steps), out: Branching[] = [];
  walk(p.steps, s => { if (s.kind === "pickByHive" && !looks.get(s.id)!.length) out.push(s); });
  return out;
}
