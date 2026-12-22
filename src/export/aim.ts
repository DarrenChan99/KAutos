import type { Vec } from "../field/geom";
import { findCycles, reach, resolveDeps } from "../model/deps";
import { isBranch, walk, type Hit } from "../model/project";
import type { Branching, Project, Step } from "../model/types";
import { flowerPoses, looksBefore } from "../sim/build";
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

/**
 * What can keep a Pivot up from ever ending on the robot, with the pivot. IntakeModuleRaise asks for the raise once, so a lower() of that side after it,
 * which an intake, a flower or a Pivot down does once as it starts, leaves it waiting. And a back raise that finds the arm down keeps sending it up, while a
 * running flower keeps sending it down (`fights`), so neither servo is ever done.
 */
export function stuckRaises(p: Project): { raise: Step; by: Step; fights: boolean }[] {
  const { hits, waits, before, isApart, isDead } = order(p), all = [...hits.keys()], at = new Map(all.map((s, i) => [s, i]));
  const lowers = (s: Step, side: "front" | "back") => s.kind === "intake" ? s.params.side === side || s.params.side === "both"
    : s.kind === "flower" ? side === "back" || !s.params.flowerSideOnly : s.kind === "pivot" && s.params.side === side && s.params.pos === "down";
  return all.flatMap(raise => {
    if (raise.kind !== "pivot" || raise.params.pos !== "up" || isDead(raise)) return [];
    const { side } = raise.params, first = before(raise);
    /** Over when the raise starts. An intake is over with its stop step, even if it never ran. */
    const isOver = (s: Step) => first.has(s) || s.kind === "intake" && [...first].some(x => x.id === s.params.stopAfter);
    /** Started by then, in the same loop at the latest: the robot goes down the list, so there the order in it decides. */
    const hasStarted = (s: Step) => at.get(s)! < at.get(raise)! && hits.get(s)!.flatMap(waits).every(w => isOver(w) && at.get(w)! < at.get(s)!);
    return all.filter(s => lowers(s, side) && !isDead(s) && !isApart(s, raise) && !isOver(s) && !before(s).has(raise))
      .map(by => ({ raise, by, fights: hasStarted(by) })).filter(({ by, fights }) => !fights || by.kind === "flower" && side === "back");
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
    if (m.kind === "drive") return m.params.waypoints;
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
