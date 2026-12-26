import { reach, resolveDeps } from "../model/deps";
import { findStep, isBranch, otherSide, walk } from "../model/project";
import type { Branching, Project, Step } from "../model/types";
import { looksBefore, type HivePick, type SimOptions } from "./build";
import { simulate, type SimResult } from "./simulate";
import { other as otherCell } from "./world";

type Side = "a" | "b";
/** One thing that makes a run differ from the plan. "assumed": nothing here was found that gets to some step, so the branch is made to go that way. */
export type Cause =
  | { kind: "asPlanned" }
  | { kind: "miss"; stepId: string; balls: number }
  | { kind: "misread"; stepId: string }            // a look
  | { kind: "blind"; stepId: string; look: string } // a HIVE branch, and the look it would have gone by
  | { kind: "assumed"; stepId: string; side: Side; look?: string }; // a branch, and the look a HIVE branch goes by

/** One way the auto can go: the sides its branches take, and which Cell is really up at each HIVE branch. `picks` are in the order the branches chose. `also`: other causes that lead to the same, none for the plan; `optsOf` runs one. */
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

/** How many things go wrong. */
const cost = (cause: Cause[]): number => cause.filter(c => c.kind !== "asPlanned").length;
const guesses = (cause: Cause[]): number => cause.filter(c => c.kind === "assumed").length;
export const isAssumed = (cause: Cause[]): boolean => guesses(cause) > 0;
export const runs = (sim: SimResult, id: string): boolean => { const span = sim.spans.get(id); return !!span && !span.disabled; };
/** Did a HIVE branch take the side of the Cell really up? */
export const wasRight = (p: Project, pickId: string, pick: HivePick): boolean =>
  (pick.side === "a") === (pick.actual === (findStep(p, pickId)!.step as Extract<Step, { kind: "pickByHive" }>).params.cell);
const byCamera = (cause: Cause[]): boolean => cause.some(c => c.kind === "blind" || c.kind === "misread");
/** What a branch did: the side it took, and for a HIVE branch the Cell really up. */
const sig = (sim: SimResult, id: string): string => `${id}:${sim.chosen.get(id)}${sim.picks.get(id)?.actual ?? ""}`;

/**
 * Finds the outcomes, pausing after every simulated run. From each one found, starting with the plan, it looks at each branch for what would turn it,
 * or leave its side and turn the HIVE under it: misses, then the camera. Only then, for steps that nothing real gets to, it assumes a side.
 * The rows with the fewest causes come first.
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

  const found = new Map<string, Outcome>(), todo = new Set<Run>(), left = new Set(steps.keys()); // left: the steps no row runs yet
  const begun = new Map<string, number>(); // every way a found outcome starts out → the least cost of getting there
  const keyOf = (sim: SimResult) => order.filter(id => sim.chosen.has(id)).map(id => sig(sim, id)).join();
  const reached = (rows: Outcome[]) => { for (const id of left) if (rows.some(o => runs(o.sim, id))) left.delete(id); };
  function add({ cause, sim, picks }: Run): void {
    if (!holds(p, sim, cause)) return; // a new fault can leave an older one with nothing to do
    const key = keyOf(sim), was = found.get(key), now = { picks, cause, opts: optsOf(cause), sim };
    if (!was && found.size >= LIMIT) return;
    if (guesses(cause) && (was || ![...left].some(id => runs(sim, id)))) return; // an assumption is worth a row only for a step no other row runs
    if (was && !cost(was.cause)) return; // whatever leads back to the plan needs no saying
    const ways = was ? [was.cause, ...was.also] : [];
    if (ways.some(c => within(c, cause))) return;
    const also = ways.filter(c => !within(cause, c));
    const better = !was || cost(cause) < cost(was.cause) || within(cause, was.cause);
    const [lead, second] = better ? [now, was && { ...was }] : [was, now];
    if (second && byCamera(lead.cause) && !byCamera(second.cause)) todo.add(second); // its looks can still go wrong, so more can follow from it
    if (!better) {
      was.also = [...also.slice(1), cause];
      return;
    }
    const o = Object.assign(was ?? { key }, now, { also });
    if (!was) { found.set(key, o); todo.add(o); }
    if (guesses(cause)) reached([o]);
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

  /** For the branch at `i` in a run: would another run take its other side, with all before it the same? */
  const turns = (from: Run, i: number) => {
    const kept = (r: Run) => from.picks.slice(0, i).every(k => sig(r.sim, k.stepId) === sig(from.sim, k.stepId)), { stepId, side } = from.picks[i]!;
    return { kept, turned: (r: Run) => r.sim.chosen.get(stepId) === otherSide(side) && kept(r) };
  };
  /** It only knows what a look saw. No look, or one that a branch before it went by too, settles which side it takes. */
  const settled = (from: Run, i: number, look: string | undefined) => !look || from.picks.slice(0, i).some(k => from.sim.picks.get(k.stepId)?.look === look);

  function* expand(from: Run): Search<void> {
    for (const [i, { stepId, side }] of from.picks.entries()) {
      if (found.size >= LIMIT) return;
      const step = steps.get(stepId) as Branching, before = from.picks.slice(0, i), other = otherSide(side), { kept, turned } = turns(from, i);
      if (step.kind !== "pickByHive") continue; // nothing found so far moves the robot to the other half
      /** Would a cause with one more part be the best way found to have the branch do this? */
      const isNew = (does: string) => cost(from.cause) + 1 < (begun.get([...before.map(k => sig(from.sim, k.stepId)), `${stepId}:${does}`].join()) ?? Infinity);
      const { cell } = step.params, pick = from.sim.picks.get(stepId)!, { look } = pick, lookT = (r: Run, id: string) => r.sim.events.find(e => e.type === "look" && e.stepId === id)!;
      const under = otherCell(pick.actual), moved = (r: Run) => r.sim.chosen.get(stepId) === side && r.sim.picks.get(stepId)?.actual === under && kept(r);
      if (isNew(side + under)) for (const r of yield* misses(from, from.sim.spans.get(stepId)!.start, moved)) add(r);
      if (settled(from, i, look)) continue;
      if (isNew(other + (other === "a" ? cell : otherCell(cell)))) for (const r of yield* misses(from, lookT(from, look!).t, turned)) add(r);
      // Without its look the robot goes by the one before, which can be wrong or blind too.
      for (let at = from, id = look; !settled(from, i, id);) {
        const e = lookT(at, id!);
        if (e.far && e.up === e.cell) {
          const r = yield* run(withCause(at.cause, { kind: "misread", stepId: id! }));
          if (turned(r)) add(r);
        }
        at = yield* run(withCause(at.cause, { kind: "blind", stepId, look: id! }));
        if (turned(at)) { add(at); break; }
        if (!found.has(keyOf(at.sim))) add(at); // a blind look takes longer, so the time can run out before a later branch
        id = at.sim.picks.get(stepId)?.look;
        if (!settled(from, i, id)) for (const r of yield* misses(at, lookT(at, id!).t, turned)) add(r);
      }
    }
  }

  function* assume(from: Run): Search<void> {
    for (const [i, { stepId, side }] of from.picks.entries()) {
      if (!left.size || found.size >= LIMIT) return;
      const pick = from.sim.picks.get(stepId), look = pick?.look, { turned } = turns(from, i);
      if (pick && settled(from, i, look)) continue;
      const r = yield* run(withCause(from.cause, { kind: "assumed", stepId, side: otherSide(side), ...(look && { look }) }));
      if (turned(r)) add(r);
    }
  }

  add(yield* run(PLAN));
  for (let n = 0; ; n++) { // n: how many assumptions the rows being taken up make
    for (const o of todo) { todo.delete(o); ran.clear(); if (n === 0 || left.size) yield* expand({ ...o }); } // also goes through what is added on the way
    if (n === 0) reached([...found.values()]); // only now, as a row's run changes with its cause
    const from = [...found.values()].filter(o => guesses(o.cause) === n).sort((a, b) => cost(a.cause) - cost(b.cause));
    if (!left.size || !from.length) break;
    for (const o of from) { ran.clear(); yield* assume(o); }
  }
  // A later row can run all that an assumed one was added for. A list that was cut keeps its length, which says that it was.
  if (found.size < LIMIT) for (const o of [...found.values()].reverse()) {
    const rest = [...found.values()].filter(q => q !== o);
    if (guesses(o.cause) && [...o.sim.spans.keys()].every(id => !runs(o.sim, id) || rest.some(q => runs(q.sim, id)))) found.delete(o.key);
  }
  return [...found.values()].sort((a, b) => a.cause.length - b.cause.length); // the plan was found first, and stays first
}

const drain = <T>(s: Search<T>): T => { for (;;) { const r = s.next(); if (r.done) return r.value; } };

/** Every way something real can make the auto go, the plan first, and what must be assumed to get to the other steps. At most LIMIT. */
export const outcomes = (p: Project): Outcome[] => drain(search(p));

/** Each way the branches can go by shots alone, once, the plan first: no camera that fails, and nothing assumed. */
export function routesOf(p: Project, list: Outcome[]): Outcome[] {
  const out = new Map<string, Outcome>();
  for (const o of list) {
    const key = o.picks.map(k => `${k.stepId}:${k.side}`).join(), cause = [o.cause, ...o.also].find(way => way.every(c => c.kind === "miss" || c.kind === "asPlanned"));
    if (cause && !out.has(key)) out.set(key, cause === o.cause ? o : { ...o, cause, opts: optsOf(cause), sim: simulate(unforced(p), optsOf(cause)) });
  }
  return [...out.values()];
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

/** The steps that run in none of the outcomes, without what is inside them, of those that `count`. None when the list may not be complete. The rows' other causes run only while there is a step to say this of. */
export function* unreached(p: Project, list: Outcome[], count: (s: Step) => boolean = () => true): Search<Step[]> {
  const left = new Set<string>();
  if (list.length > 0 && list.length < LIMIT) walk(p.steps, s => { if (!list.some(o => runs(o.sim, s.id))) left.add(s.id); });
  const outer = () => {
    const out: Step[] = [];
    walk(p.steps, (s, _, parent) => { if (left.has(s.id) && !(parent && left.has(parent.id)) && count(s)) out.push(s); });
    return out;
  };
  const real = unforced(p);
  for (const cause of list.flatMap(o => o.also)) {
    if (!outer().length) break;
    const sim = simulate(real, optsOf(cause));
    for (const id of left) if (runs(sim, id)) left.delete(id);
    yield;
  }
  return outer();
}
export const neverRuns = (p: Project, list: Outcome[]): Step[] => drain(unreached(p, list));

/** The HIVE branches with no look to go by, from the steps alone: none before it, and none that it or a group around it waits for. */
export function picksWithoutLook(p: Project): Branching[] {
  const looks = looksBefore(p.steps), out: Branching[] = [];
  walk(p.steps, s => {
    if (s.kind !== "pickByHive" || looks.get(s.id)!.length) return;
    let seen = false;
    for (let hit = findStep(p, s.id); hit; hit = hit.parent && findStep(p, hit.parent.id)) {
      const { step, list } = hit, waits = reach(resolveDeps(list), [step.id]);
      walk(list.filter(o => o !== step && waits.has(o.id)), o => { seen ||= o.kind === "look"; });
    }
    if (!seen) out.push(s);
  });
  return out;
}
