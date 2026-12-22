import { isBranch, otherSide, walk } from "../model/project";
import type { Branching, Project, Step } from "../model/types";
import { looksBefore, type SimOptions } from "./build";
import { simulate, type SimResult } from "./simulate";
import { other as otherCell } from "./world";

type Side = "a" | "b";
/** One thing that makes a run differ from the plan. "assumed": nothing here was found that leads there, so the branch is made to go that way. */
export type Cause =
  | { kind: "asPlanned" }
  | { kind: "miss"; stepId: string; balls: number }
  | { kind: "misread"; stepId: string }            // a look
  | { kind: "blind"; stepId: string; look: string } // a HIVE branch, and the look it would have gone by
  | { kind: "assumed"; stepId: string; side: Side; look?: string }; // a branch, and the look a HIVE branch goes by

/** One way the auto can go: the sides its branches take, and which Cell is really up at each HIVE branch. `picks` are in the order the branches chose. `also`: other causes that lead to the same; `optsOf` runs one. */
export interface Outcome { key: string; picks: { stepId: string; side: Side }[]; cause: Cause[]; opts: SimOptions; sim: SimResult; also: Cause[][] }

/** A list this long may not be all of them. */
export const LIMIT = 32;

export const PLAN: Cause[] = [{ kind: "asPlanned" }];

export function optsOf(cause: Cause[]): SimOptions {
  const o: Required<Omit<SimOptions, "force">> = { misses: {}, blind: [], misread: [], assume: {} };
  for (const c of cause) {
    if (c.kind === "miss") o.misses[c.stepId] = c.balls;
    else if (c.kind === "assumed") o.assume[c.stepId] = c;
    else if (c.kind === "blind") o.blind.push(c.look);
    else if (c.kind === "misread") o.misread.push(c.stepId);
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

type Run = Pick<Outcome, "picks" | "cause" | "sim">;
type Search<T> = Generator<void, T, void>;

/** How far-fetched a cause is: an assumption is worse than any number of real faults. */
const cost = (cause: Cause[]): number => cause.reduce((n, c) => n + (c.kind === "assumed" ? 100 : c.kind === "asPlanned" ? 0 : 1), 0);
const byCamera = (cause: Cause[]): boolean => cause.some(c => c.kind === "blind" || c.kind === "misread");
/** What a branch did: the side it took, and for a HIVE branch the Cell really up. */
const sig = (sim: SimResult, id: string): string => `${id}:${sim.chosen.get(id)}${sim.picks.get(id)?.actual ?? ""}`;

/**
 * Finds the outcomes, pausing after every simulated run. From each one found, starting with the plan, it looks at each branch for what would turn it,
 * or leave its side and turn the HIVE under it: misses, then the camera, then an assumption. The rows with the fewest causes come first.
 */
export function* search(auto: Project): Search<Outcome[]> {
  const p = unforced(auto), steps = new Map<string, Step>();
  walk(p.steps, s => { steps.set(s.id, s); });
  const order = [...steps.keys()].filter(id => isBranch(steps.get(id)!));

  const ran = new Map<string, Run>(); // since the last row was taken up: its branches ask for many of the same runs
  function* run(cause: Cause[]): Search<Run> {
    const id = JSON.stringify(cause), old = ran.get(id);
    if (old) return old;
    const sim = simulate(p, optsOf(cause)), at = (id: string) => sim.spans.get(id)!.start;
    const picks = order.filter(id => sim.chosen.has(id)).sort((a, b) => at(a) - at(b)).map(stepId => ({ stepId, side: sim.chosen.get(stepId)! }));
    yield;
    const r = { cause, sim, picks };
    ran.set(id, r);
    return r;
  }

  const found = new Map<string, Outcome>(), todo = new Set<Run>();
  const begun = new Map<string, number>(); // every way a found outcome starts out → the least cost of getting there
  const keyOf = (sim: SimResult) => order.filter(id => sim.chosen.has(id)).map(id => sig(sim, id)).join();
  function add({ cause, sim, picks }: Run): void {
    if (!holds(p, sim, cause)) return; // a new fault can leave an older one with nothing to do
    const key = keyOf(sim), was = found.get(key), now = { picks, cause, opts: optsOf(cause), sim };
    const ways = was ? [was.cause, ...was.also] : [], real = cost(cause) < 100;
    if (ways.some(c => within(c, cause)) || (!was && found.size >= LIMIT)) return;
    const also = ways.filter(c => real && cost(c) < 100 && !within(cause, c));
    const better = !was || cost(cause) < cost(was.cause) || within(cause, was.cause);
    const [lead, second] = better ? [now, was && { ...was }] : [was, now];
    if (real && second && byCamera(lead.cause) && !byCamera(second.cause)) todo.add(second); // its looks can still go wrong, so more can follow from it
    if (!better) {
      if (real) was.also = [...also.slice(1), cause];
      return;
    }
    const o = Object.assign(was ?? { key }, now, { also });
    found.set(key, o);
    todo.add(o); // again if it was there: what follows from it now has a better cause too
    picks.forEach((_, i) => {
      const way = picks.slice(0, i + 1).map(k => sig(sim, k.stepId)).join();
      begun.set(way, Math.min(begun.get(way) ?? Infinity, cost(cause)));
    });
  }

  /** The fewest misses that do it, of balls that land by `by`: in one shot, for each shot it can be, or else in several, from the last one back. */
  function* misses(from: Run, by: number, does: (r: Run) => boolean): Search<Run[]> {
    const shots = new Map<string, { id: string; at: number; had: number; balls: number }>();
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
        if (does(r)) { hits.push({ more: balls - s.had, run: r }); break; }
      }
    }
    if (hits.length) return hits.sort((a, b) => a.more - b.more).map(h => h.run);
    let cause = from.cause;
    for (const [i, s] of last.entries()) {
      for (let balls = s.had + 1; balls <= s.balls; balls++) {
        cause = withMiss(cause, s.id, balls);
        if (i === 0) continue; // the last shot alone wasn't enough
        let hit = yield* run(cause);
        if (!does(hit)) continue;
        for (const { id, had, balls } of last.slice(0, i)) { // not all of the later ones may be needed
          for (let n = had; n < balls; n++) {
            const r = yield* run(withMiss(hit.cause, id, n));
            if (does(r)) { hit = r; break; }
          }
        }
        return [hit];
      }
    }
    return [];
  }

  function* expand(from: Run): Search<void> {
    for (const [i, { stepId, side }] of from.picks.entries()) {
      if (found.size >= LIMIT) return;
      const step = steps.get(stepId) as Branching, before = from.picks.slice(0, i), other = otherSide(side);
      const kept = (r: Run) => before.every(k => sig(r.sim, k.stepId) === sig(from.sim, k.stepId));
      const turned = (r: Run) => r.sim.chosen.get(stepId) === other && kept(r);
      /** Would a cause costing this much more be the best way found to have the branch do this? */
      const isNew = (does: string, more: number) => cost(from.cause) + more < (begun.get([...before.map(k => sig(from.sim, k.stepId)), `${stepId}:${does}`].join()) ?? Infinity);
      let does: string = other, look: string | undefined;
      if (step.kind === "pickByHive") {
        const { cell } = step.params, pick = from.sim.picks.get(stepId)!, lookT = (r: Run, id: string) => r.sim.events.find(e => e.type === "look" && e.stepId === id)!;
        const under = otherCell(pick.actual), moved = (r: Run) => r.sim.chosen.get(stepId) === side && r.sim.picks.get(stepId)?.actual === under && kept(r);
        if (isNew(side + under, 1)) for (const r of yield* misses(from, from.sim.spans.get(stepId)!.start, moved)) add(r);
        // It only knows what a look saw. A branch before it that went by the same look settles this one too.
        const settled = (id: string | undefined) => !id || before.some(k => from.sim.picks.get(k.stepId)?.look === id);
        look = pick.look;
        if (settled(look)) continue;
        does += other === "a" ? cell : otherCell(cell);
        if (isNew(does, 1)) for (const r of yield* misses(from, lookT(from, look!).t, turned)) add(r);
        // Without its look the robot goes by the one before, which can be wrong or blind too.
        for (let at = from, id = look; !settled(id);) {
          const e = lookT(at, id!);
          if (e.far && e.up === e.cell) {
            const r = yield* run(withCause(at.cause, { kind: "misread", stepId: id! }));
            if (turned(r)) add(r);
          }
          at = yield* run(withCause(at.cause, { kind: "blind", stepId, look: id! }));
          if (turned(at)) { add(at); break; }
          if (!found.has(keyOf(at.sim))) add(at); // a blind look takes longer, so the time can run out before a later branch
          id = at.sim.picks.get(stepId)?.look;
          if (!settled(id)) for (const r of yield* misses(at, lookT(at, id!).t, turned)) add(r);
        }
      }
      if (isNew(does, 100)) {
        const r = yield* run(withCause(from.cause, { kind: "assumed", stepId, side: other, ...(look && { look }) }));
        if (turned(r)) add(r);
      }
    }
  }

  add(yield* run(PLAN));
  for (const o of todo) { todo.delete(o); ran.clear(); yield* expand({ ...o }); } // also goes through what is added on the way
  return [...found.values()].sort((a, b) => a.cause.length - b.cause.length); // the plan was found first, and stays first
}

/** Every way the auto can go, the plan first. At most LIMIT. */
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
    case "blind": return sim.events.some(e => e.type === "look" && e.stepId === c.look && !e.up) && sim.picks.has(c.stepId) && sim.picks.get(c.stepId)!.why !== "reading";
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
