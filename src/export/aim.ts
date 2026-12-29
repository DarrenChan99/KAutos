import type { Vec } from "../field/geom";
import { findCycles, reach, resolveDeps } from "../model/deps";
import { isBranch, walk, type Hit } from "../model/project";
import type { Branching, Project, Step } from "../model/types";
import { FLOWER_ARM_DELAY_MS, flowerPoses, looksBefore } from "../sim/build";
import type { SimResult } from "../sim/simulate";
import { other } from "../sim/world";

type Mover = Extract<Step, { kind: "drive" | "flower" }>;
/** Somewhere the robot could be: at the start pose, where a step ends, or during one that isn't sure to be over. */
export interface Place { how: "start" | "after" | "during"; step?: Mover }
/** What an auto target could be, with the places for each Cell. `side`: the shot is on a side of this branch and nothing there surely moves the robot first. */
export interface Aims { A: Place[]; B: Place[]; side?: Branching }

/** What the steps and what they wait for say of their order, however long each takes. */
function order(p: Project) {
  const hits = new Map<Step, Hit[]>(); // each step with all it is in, the outermost first
  walk(p.steps, (step, list, parent) => { hits.set(step, [...(parent ? hits.get(parent)! : []), { step, list, parent }]); });
  const lists = new Map<Step[], { waits: Map<string, string[]>; loop: Set<string> }>();
  const of = (list: Step[]) => { let l = lists.get(list); if (!l) lists.set(list, l = { waits: resolveDeps(list), loop: findCycles(list) }); return l; };
  const waits = ({ step, list }: Hit) => of(list).waits.get(step.id)!.map(id => list.find(s => s.id === id)!);
  /** In a loop, or waiting for one: it never runs, and neither does what is in it. */
  const isDead = (s: Step) => hits.get(s)!.some(({ step, list }) => [...reach(of(list).waits, [step.id])].some(id => of(list).loop.has(id)));

  const known = new Map<Step, Set<Step>>();
  /** What has surely ended, if it runs at all, once `s` is done. The robot marks an intake done when its stop step ends, even one that never started. */
  const over = (s: Step): Set<Step> => {
    const old = known.get(s);
    if (old) return old;
    known.set(s, new Set()); // in a loop nothing is sure
    const hit = hits.get(s)!.at(-1)!, out = new Set<Step>(), stop = s.kind === "intake" ? hit.list.find(x => x.id === s.params.stopAfter) : undefined;
    if (!stop || (s.kind === "intake" && s.params.timeMs !== undefined)) {
      walk([s], x => { out.add(x); });
      for (const w of waits(hit)) for (const x of over(w)) out.add(x);
      if (stop) for (const x of out) if (!over(stop).has(x)) out.delete(x); // it ends by its time or by its stop
    } else for (const x of over(stop)) out.add(x);
    out.add(s);
    known.set(s, out);
    return out;
  };
  /** What has surely ended, if it runs at all, when `s` starts. */
  const before = (s: Step): Set<Step> => new Set(hits.get(s)!.flatMap(waits).flatMap(w => [...over(w)]));

  const isIn = (s: Step, list: Step[]) => hits.get(s)!.some(h => h.list === list);
  const isApart = (a: Step, b: Step) => hits.get(a)!.some(({ list, parent }) => parent && isBranch(parent) && isIn(b, parent.branches.a === list ? parent.branches.b : parent.branches.a));
  const movers = [...hits.keys()].filter(isMover).filter(m => !isDead(m));
  return { hits, waits, isDead, before, isIn, isApart, movers };
}

const isMover = (s: Step): s is Mover => s.kind === "flower" || s.kind === "drive" && s.params.waypoints.length > 0;

/** The drives and flowers that could run at the same time, in pairs. */
export function overlaps(p: Project): [Mover, Mover][] {
  const { movers, before, isApart } = order(p);
  return movers.flatMap((b, i) => movers.slice(0, i).filter(a => !isApart(a, b) && !before(a).has(b) && !before(b).has(a)).map((a): [Mover, Mover] => [a, b]));
}

/** How long a raise takes on the robot from its start, with some to spare: IntakeModuleRaise waits 400 ms, and the arm and the pivot move within that. The sim takes longer when the arm is down. */
const RAISE_MS = 500;
/** How far two steps that don't wait for each other can drift between the sim and the robot. */
const DRIFT_MS = 1000;

/** How long the arm takes between up and down on the robot, by KServo's speed: 199 ms. */
const ARM_MS = 200;

/** When a step sends the flower arm down, from its start: `after` it, for `ms`. `armAt`: where the arm is by then. */
function armDown(s: Step, armAt: (after: number) => string | undefined): { after: number; ms: number } | null {
  if (s.kind === "flower") return { after: FLOWER_ARM_DELAY_MS, ms: ARM_MS + 100 }; // then to HOVER and back, which are tiny moves of about 30 ms
  if (s.kind !== "arm" || s.params.pos === "UP") return null;
  const after = s.params.waitBeforeMs ?? 0, was = armAt(after);
  return { after, ms: was === s.params.pos ? 0 : was === "UP" ? ARM_MS : 40 };
}

interface Ran { step: Step; start: number; end: number }
interface Stuck { raise: Step; by: Step; fights: boolean }
/**
 * The Pivot ups that may never end on the robot in this run, each with what keeps it from ending. IntakeModuleRaise asks for the raise once, so a lower()
 * of that side during it, which an intake, a flower or a Pivot down does once as it starts, leaves it waiting. And a back raise that finds the arm down
 * first sends it up in every loop, while a step that is moving the arm down sends it down in every loop (`fights`), so neither servo is ever done.
 */
export function stuckRaises(p: Project, sim: SimResult): Stuck[] {
  const { hits, waits, before } = order(p), all = [...hits.keys()], at = new Map(all.map((s, i) => [s, i]));
  const ran = all.flatMap((step): Ran[] => { const span = sim.spans.get(step.id); return span && span.start >= 0 ? [{ step, start: span.start, end: span.end ?? Infinity }] : []; });
  const lowers = (s: Step, side: "front" | "back") => s.kind === "intake" ? s.params.side === side || s.params.side === "both"
    : s.kind === "flower" ? side === "back" || !s.params.flowerSideOnly : s.kind === "pivot" && s.params.side === side && s.params.pos === "down";
  /** An intake is over with its stop step, even if it never ran. */
  const isStopped = (s: Step, old: Set<Step>) => s.kind === "intake" && [...old].some(x => x.id === s.params.stopAfter);
  /** Has `a` surely started when `b` does, in the same loop at the latest? */
  const follows = (b: Step, a: Step) => { const old = before(b); return hits.get(a)!.flatMap(waits).every(w => old.has(w) || isStopped(w, old)); };
  /**
   * How long after `a` starts `b` does at least, however the two drift, or -Infinity. What `b` waits for only gets slower on the robot,
   * so the time since one of those that starts with or after `a` is sure.
   */
  const gap = (a: Ran, b: Ran) => {
    const old = before(b.step);
    return Math.max(...ran.filter(x => (x === b || old.has(x.step)) && x.start >= a.start && follows(x.step, a.step)).map(x => b.start - x.start));
  };

  return ran.flatMap(up => {
    const { step: raise, start: from, end: to } = up;
    if (raise.kind !== "pivot" || raise.params.pos !== "up") return [];
    const { side, pos } = raise.params, during = sim.frames.filter(f => f.t >= from && f.t < to), armUp = during[0]?.arm === "UP";
    // A side that was never lowered doesn't wait for the arm. The sim shows a Pivot down only once it is done.
    const isRaised = armUp && ran.some(x => x.step.kind === "pivot" && x.step.params.side === side && x.step.params.pos === pos && x.start <= from && x.end > from && at.get(x.step)! < at.get(raise)!); // by one listed before it
    const isDown = side === "back" && !isRaised && (during.some(f => f.back.down) || ran.some(x => x.step.kind === "pivot" && lowers(x.step, side) && x.start <= from && x.end > from));
    return ran.flatMap((other): Stuck[] => {
      const { step: by, start } = other, lower = lowers(by, side), old = before(raise), then = before(by);
      const arm = isDown && armDown(by, ms => sim.frames.find(f => f.t >= start + ms)?.arm);
      if (!lower && !arm || old.has(by) || isStopped(by, old) || then.has(raise)) return [];
      // Every pivot step takes the same time, so with one over that started after the raise, the raise is over too.
      if (ran.some(({ step: x, start: t }) => x.kind === "pivot" && then.has(x) && t >= from && at.get(x)! > at.get(raise)! && follows(x, raise))) return [];
      // How long after the raise it starts on the robot: `soonest` to `latest`.
      const at0 = start - from, after = gap(up, other), ahead = gap(other, up);
      const soonest = -ahead === at0 ? at0 : Math.max(after, at0 - DRIFT_MS), latest = after === at0 ? at0 : Math.min(-ahead, at0 + DRIFT_MS);
      /** In the same loop the robot goes down the list. */
      const isListedFirst = at.get(by)! < at.get(raise)!;
      if (lower && soonest < RAISE_MS && (latest > 0 || latest === 0 && at0 === 0 && !isListedFirst)) return [{ raise, by, fights: false }];
      if (!arm) return [];
      // A raise looks at the arm once. If that is up, it leaves it alone, whatever moves it later. If not, it sends it up until it is there.
      const first = soonest + arm.after, last = latest + arm.after + arm.ms, until = armUp ? 0 : ARM_MS;
      return first > until || first === until && !isListedFirst || last < 0 || last === 0 && isListedFirst ? [] : [{ raise, by, fights: true }];
    });
  });
}

/** For each HIVE branch, the first drive or flower that could run after its look began and before the branch chooses. */
export function movesAfterLook(p: Project): { pick: Branching; look: Step; mover: Mover }[] {
  const { hits, movers, before, isApart, isDead } = order(p), looks = looksBefore(p.steps), all = [...hits.keys()];
  return all.flatMap(pick => {
    if (pick.kind !== "pickByHive" || isDead(pick)) return [];
    const waits = [...before(pick)];
    for (const look of all.filter(s => looks.get(pick.id)!.includes(s.id))) {
      // What waits for all that the branch waits for can't start before the branch does.
      const mover = movers.find(m => !isApart(m, pick) && !isApart(m, look) && !before(look).has(m) && !waits.every(w => before(m).has(w)));
      if (mover) return [{ pick, look, mover }];
    }
    return [];
  });
}

/**
 * The Cells an auto target could be, whatever the HIVE does and however long each step takes. It depends only on the half the robot is on, so this
 * collects every place the robot could be when the shot starts, from the steps and what they wait for. Both sides of a branch are possible, unless the shot is on one.
 */
export function aimsOf(p: Project, shot: Step): Aims {
  const { hits, isDead, before, isIn, isApart, movers: all } = order(p);
  /** Does it move the robot whichever sides its branches take? */
  const moves = (s: Step): boolean => !isDead(s) && (isMover(s) || s.kind === "section" && s.children.some(moves) || isBranch(s) && s.branches.a.some(moves) && s.branches.b.some(moves));
  /** Does `s` run whenever these do? */
  const runsWith = (s: Step, these: Step[]) => hits.get(s)!.every(h => !h.parent || !isBranch(h.parent) || these.some(x => isIn(x, h.list)));
  const path = (m: Mover): Vec[] => {
    if (m.kind === "drive") return m.params.waypoints.flatMap(w => [...(w.curve && w.bends ? w.bends : []), w]); // a Bezier stays within its points
    const [at, end] = flowerPoses(p, m);
    return [{ x: at.x, y: at.y + 100 }, at, end];
  };

  const out: Aims = { A: [], B: [] }, sureBefore = (s: Step) => [...before(s)].filter(moves);
  const add = (how: Place["how"], at: Vec, step?: Mover) => {
    const places = out[at.y > p.field.size / 2 ? "A" : "B"];
    if (!places.some(q => q.how === how && q.step === step)) places.push({ how, step });
  };
  const movers = all.filter(m => !isApart(m, shot) && !before(m).has(shot)), rests = new Set<Mover | "start">();
  // Where the robot could be when the shot starts, and when each drive it doesn't wait for does: a path begins where the robot is, and can lead back there.
  // With each, the drive to say: a path the shot does wait for only matters during another that began on it.
  const starts = new Map<Step, Mover | undefined>([[shot, undefined]]), waited = before(shot);
  for (const [s, on] of starts) {
    const done = before(s), sure = sureBefore(s);
    const rest = (from: Mover | "start", at: Vec) => {
      if (rests.has(from)) return;
      rests.add(from);
      if (on) add("during", at, on); else if (from === "start") add("start", at); else add("after", at, from);
    };
    if (!sure.some(n => runsWith(n, [s, shot]))) rest("start", p.start);
    for (const m of movers) {
      if (!done.has(m)) {
        const say = on && waited.has(m) ? on : m;
        for (const at of path(m)) add("during", at, say);
        if (!starts.has(m)) starts.set(m, say);
      } else if (!sure.some(n => runsWith(n, [s, shot, m]) && before(n).has(m))) rest(m, path(m).at(-1)!);
    }
  }
  const side = hits.get(shot)!.findLast(({ list, parent }) => parent?.kind === "pickBySide" && !sureBefore(shot).some(n => isIn(n, list) && runsWith(n, [shot])))?.parent;
  return side ? { ...out, side: side as Branching } : out;
}

/** The looks that could run with the robot on the other half than the Cell they look at. */
export function looksAcross(p: Project): Extract<Step, { kind: "look" }>[] {
  const { hits, isDead } = order(p);
  return [...hits.keys()].filter(s => s.kind === "look").filter(s => !isDead(s) && aimsOf(p, s)[other(s.params.cell)].length > 0);
}

/** The one Cell an auto target is, or null when it must be given one. */
export const cellOf = ({ A, B, side }: Aims): "A" | "B" | null => side || !A.length === !B.length ? null : A.length ? "A" : "B";
