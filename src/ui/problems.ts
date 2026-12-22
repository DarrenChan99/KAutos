import { exportOpMode, exportSection } from "../export/java";
import { cap, num } from "../export/fmt";
import { findCycles, resolveDeps } from "../model/deps";
import { findStep, isBranch, walk } from "../model/project";
import type { Branching, Project, Step } from "../model/types";
import { picksWithoutLook, PLAN, sameCause, search, unreached, type Cause, type Outcome } from "../sim/outcomes";
import { looksBefore } from "../sim/build";
import type { SimResult } from "../sim/simulate";
import type { SimEvent } from "../sim/world";
import { frameAt } from "./fieldGeom";
import { fmtS, pathLength } from "./format";
import { plural, sideName, whenText } from "./labels";
import { startOf } from "./tree";

export type ExportTarget = "opmode" | { section: string };
export type Exported = { ok: true; name: string; text: string } | { ok: false; reason: string };

/** The Java and its file name, or why there is none. */
export function safeExport(p: Project, sim: SimResult, target: ExportTarget = "opmode"): Exported {
  try {
    if (target === "opmode") return { ok: true, name: `${p.name}.java`, text: exportOpMode(p, sim) };
    const { method, callLines } = exportSection(p, target.section, sim);
    return { ok: true, name: `build${cap(findStep(p, target.section)!.step.name)}.java`, text: `${method}\n\n// Call from the parent list:\n${callLines}` };
  } catch (e) {
    const [, reason] = /^KAutos export: (.*)$/s.exec(e instanceof Error ? e.message : "") ?? [];
    if (reason === undefined) console.error(e); // a fault of the app's own
    return { ok: false, reason: reason ?? "Something went wrong inside KAutos. Undo your last change, or report it" };
  }
}

/** `key`: one per step and rule. `cause`: the run it happens in at `t`; without one it is so whatever happens. `fix`: what the app can do about it. */
export interface Problem { key: string; severity: "error" | "warning"; title: string; detail: string; stepId?: string; t?: number; cause?: Cause[]; fix?: "look" }

/** A drive that is over at once skips a path longer than this. */
const LONG_MM = 200;
/** A drive that ends this near its start ends where it starts. */
const SAME_MM = 50;

/** The length of the path a drive skipped, because it began near enough to its last point, and how near; or null. */
function skipped(sim: SimResult, s: Step): { mm: number; near: number } | null {
  const span = sim.spans.get(s.id), from = sim.driveStarts.get(s.id);
  if (s.kind !== "drive" || !from || span?.end !== span?.start || s.params.waypoints.length < 2) return null;
  const mm = pathLength(from, s.params.waypoints), last = s.params.waypoints.at(-1)!;
  return mm > LONG_MM ? { mm, near: Math.hypot(last.x - from.x, last.y - from.y) } : null;
}

const NO_LOOK = "picks without looking at the HIVE";
const assumes = (s: Branching) => `The robot assumes Cell A is up, so it takes the ${sideName(s, s.kind === "pickByHive" && s.params.cell === "A" ? "a" : "b")} side`;

/** Why a HIVE branch had no reading to go by, or null when it had one, or when the camera is what is being tested. */
function unseen(p: Project, sim: SimResult, cause: Cause[], s: Branching): Pick<Problem, "detail" | "fix"> | null {
  if (sim.picks.get(s.id)?.why !== "noReading") return null;
  const at = sim.spans.get(s.id)!.start, nameOf = (id: string) => findStep(p, id)!.step.name;
  const gaveUp = sim.events.filter(e => e.type === "look" && !e.up && e.t <= at).map(e => e.stepId);
  if (cause.some(c => c.kind === "blind" && gaveUp.includes(c.look))) return null;
  const late = looksBefore(p.steps).get(s.id)!.filter(id => sim.spans.has(id) && !gaveUp.includes(id)).at(-1);
  if (late) {
    const { list } = findStep(p, s.id)!, beside = list[list.indexOf(s) - 1]?.id === late;
    return { detail: `It starts before ${nameOf(late)} is done. ${beside ? "Set" : `Move ${nameOf(late)} just before it, and set`} Starts to After previous` };
  }
  if (gaveUp.length) return { detail: `${nameOf(gaveUp.at(-1)!)} gives up before it can read. Set its Give up after to ${num(p.robot.hiveLookMs)} ms or more` };
  return { detail: assumes(s), fix: "look" };
}

/** The HIVE branch a step is in that took the wrong side for the Cell really up, or null. */
function wrongPick(p: Project, sim: SimResult, id: string): Branching | null {
  for (let s = findStep(p, id)!.parent; s; s = findStep(p, s.id)!.parent) {
    const pick = s.kind === "pickByHive" && sim.picks.get(s.id);
    if (s.kind === "pickByHive" && pick) return (pick.side === "a") === (pick.actual === s.params.cell) ? null : s;
  }
  return null;
}

/** What to do about a shot into the down Cell, or null when that is said of the branch that chose wrongly. */
function wastedFix(p: Project, sim: SimResult, cause: Cause[], e: SimEvent, told: Problem[]): string | null {
  if (e.wasted! + (e.missed ?? 0) < e.balls!) return "The HIVE tips first, so shoot with fewer balls"; // some went in
  const wrong = wrongPick(p, sim, e.stepId), nameOf = (id: string) => findStep(p, id)!.step.name;
  if (wrong) {
    if (told.some(q => q.key === `${wrong.id}:blind`)) return null;
    const { look } = sim.picks.get(wrong.id)!, unseen = cause.filter(c => c.kind === "blind" && c.stepId === wrong.id).at(-1);
    if (unseen?.kind === "blind") return `Check on the robot that ${nameOf(unseen.look)} can see the HIVE`;
    if (look && sim.events.some(x => x.stepId === look && x.misread)) return `Drive within ${num(p.robot.hiveLookMaxMm)} mm before ${nameOf(look)}`;
  }
  return sameCause(cause, PLAN) ? `Set its target to Cell ${e.cell === "A" ? "B" : "A"}` : "Add a look and a HIVE branch just before it";
}

/** What goes wrong in one run. A step that only suffers from another's problem is left out. */
export function runProblems(p: Project, sim: SimResult, cause: Cause[] = PLAN): Problem[] {
  const out: Problem[] = [], steps = new Map<string, Step>(), when = sameCause(cause, PLAN) ? null : whenText(p, cause);
  walk(p.steps, s => { steps.set(s.id, s); });
  const add = (rule: string, s: Step, t: number, title: string, detail: string, { severity = "warning", fix }: Partial<Pick<Problem, "severity" | "fix">> = {}) => out.push({
    key: `${s.id}:${rule}`, severity, title: `"${s.name}" ${title}`, detail: when ? `${when}: ${detail[0]!.toLowerCase()}${detail.slice(1)}` : detail, stepId: s.id, t, cause, ...(fix && { fix }),
  });

  const noBalls: number[] = []; // when each intake that failed was over
  for (const s of steps.values()) {
    const span = sim.spans.get(s.id), stop = s.kind === "intake" && s.params.stopAfter ? steps.get(s.params.stopAfter) : undefined;
    // A group is cut because a step in it is, and an intake because the step that stops it isn't over.
    if (span?.cut && s.kind !== "section" && !isBranch(s) && !stop) add("cut", s, sim.forceParkT, `is still running at ${num(sim.forceParkT / 1000)} s`, "Force park stops it there. Shorten the auto or end this step sooner", { severity: "error" });
    if (span?.timedOut !== undefined) add("timeout", s, span.timedOut, "hit its timeout", `It gave up at ${fmtS(span.timedOut)} before reaching its last point. ${s.kind === "flower" ? `Start it closer to Flower ${s.params.flower}` : "Raise its time limit or shorten its path"}`);
    const skip = skipped(sim, s);
    if (skip && s.kind === "drive") {
      const path = `skips its ${Math.round(skip.mm)} mm path`, near = Math.floor(skip.near);
      if (skip.near <= SAME_MM) add("skip", s, span!.start, "ends where it starts, so it doesn't move", `It ${path}. Split it into two drives`);
      else add("skip", s, span!.start, "doesn't move", `It starts ${near} mm from its last point and Close enough is ${num(s.params.finalRadiusMm)} mm, so it ${path}. Set Close enough below ${near} mm`);
    }
    const blind = isBranch(s) && unseen(p, sim, cause, s);
    if (blind) add("blind", s, span!.start, NO_LOOK, blind.detail, blind);

    if (s.kind !== "intake") continue;
    const stopT = stop && startOf(sim, `${s.id}:stop`), failed = stop && (skipped(sim, stop) !== null || sim.spans.get(stop.id)?.timedOut !== undefined);
    if (stop && stopT != null && (!span || span.start === stopT)) {
      noBalls.push(stopT);
      if (!failed) add("stopped", s, stopT, "is stopped before it starts", `"${stop.name}" ends at ${fmtS(stopT)}, too soon, so it collects nothing. Pick a later step to stop it`);
    } else if (span && span.end !== null && !span.cut && !span.disabled) {
      const { start, end } = span, during = sim.frames.filter(f => f.t >= start && f.t < end), room = p.robot.capacity - Math.min(...during.map(f => f.held));
      if (!during.length || room <= 0 || sim.events.some(e => e.type === "collect" && e.t >= start && e.t <= end)) continue; // whichever intake took it
      noBalls.push(end);
      if (!failed) add("nothing", s, start, "collects no balls", `There is room for up to ${room}, but it passes none from ${fmtS(start)} to ${fmtS(end)}`);
    }
  }

  let since = -1, dry = false; // when the robot last had balls, and whether a shot without any has been said since
  for (const e of sim.events) {
    const s = steps.get(e.stepId);
    if (e.type === "collect" || e.balls) { since = e.t; dry = false; }
    if (e.type === "look" && e.far && s?.kind === "look") {
      const { x, y } = frameAt(sim, e.t), to = s.params.cell === "A" ? p.field.cellA : p.field.cellB;
      add("far", s, e.t, "is too far away to trust", `At ${Math.round(Math.hypot(to.x - x, to.y - y))} mm it may read a miss as a tip. Drive within ${num(p.robot.hiveLookMaxMm)} mm first`);
    }
    if (e.type === "flower" && !e.balls && s?.kind === "flower" && frameAt(sim, e.t).held < p.robot.capacity) {
      noBalls.push(e.t);
      add("nothing", s, e.t, "collects no balls", `Nothing is left in Flower ${s.params.flower} at ${fmtS(e.t)}. Pick the other flower or delete this step`);
    }
    if (e.type !== "shot" || !s) continue;
    if (e.wasted) {
      const fix = wastedFix(p, sim, cause, e, out);
      if (fix) add("wasted", s, e.t, "shoots into the down Cell", `${plural(e.wasted, "ball")} wasted at ${fmtS(e.t)}. ${fix}`);
    }
    if (e.balls) continue;
    if (!dry && !noBalls.some(t => t >= since && t <= e.t)) add("empty", s, e.t, "shoots with no balls", `At ${fmtS(e.t)} the robot holds nothing. Collect balls before it, or delete it`);
    dry = true;
  }
  return out;
}

/** What is wrong with the steps themselves, whatever happens. */
function setupProblems(p: Project): Problem[] {
  const out: Problem[] = [], seen = new Set<Step[]>();
  walk(p.steps, (_, list) => {
    if (seen.has(list)) return;
    seen.add(list);
    const loop = findCycles(list);
    for (const s of list) if (loop.has(s.id)) out.push({ key: `${s.id}:loop`, severity: "error", title: `"${s.name}" waits on itself`, detail: "Its dependencies form a loop, so it never runs", stepId: s.id });
  });
  return out;
}

const runsIn = (list: Outcome[], id: string): boolean => list.some(o => startOf(o.sim, id) !== null);

/** What is wrong with steps no outcome runs, where nothing in `told` says so: that they never run, and a branch with no look before it. */
function* idleProblems(p: Project, list: Outcome[], told: Problem[]): Generator<void, Problem[], void> {
  const blind = picksWithoutLook(p).filter(s => !runsIn(list, s.id)), late = list.some(o => [...o.sim.spans.values()].some(s => s.cut && findStep(p, s.stepId)));
  /** A side that is never taken, and for a reason that isn't listed. */
  const shut = (s: Step) => {
    const { list: beside, parent } = findStep(p, s.id)!;
    if (!parent || !isBranch(parent)) return null;
    const side = parent.branches.a === beside ? "a" : "b";
    return list.some(o => o.sim.chosen.get(parent.id) === side) ? null : { parent, side, listed: blind.includes(parent) || told.some(q => q.key === `${parent.id}:blind`) } as const;
  };
  const steps = yield* unreached(p, list, s => {
    if (resolveDeps(findStep(p, s.id)!.list).get(s.id)!.some(id => !runsIn(list, id))) return false; // it waits for one that never runs
    if (runsIn(list, `${s.id}:stop`)) return false; // an intake that was stopped first
    const side = shut(s);
    return side ? !side.listed : !late;
  });
  const unread = blind.map((s): Problem => ({ key: `${s.id}:blind`, severity: "warning", title: `"${s.name}" ${NO_LOOK}`, detail: assumes(s), stepId: s.id, fix: "look" }));
  return unread.concat(steps.map(s => {
    const side = shut(s);
    return {
      key: `${s.id}:never`, severity: "warning", title: `"${s.name}" never runs`, stepId: s.id,
      detail: side ? `No outcome takes the ${sideName(side.parent, side.side)} side of "${side.parent.name}". Add a look just before that branch` : "The time is up before it starts. Shorten the start delay",
    };
  }));
}

/** The first of each key. */
const once = (list: Problem[]): Problem[] => {
  const all = new Map<string, Problem>();
  for (const q of list) if (!all.has(q.key)) all.set(q.key, q);
  return [...all.values()];
};

/** Works out the outcomes and what goes wrong in them, each problem in the plan or else the simplest outcome that has it. Pauses often. */
export function* survey(p: Project): Generator<void, { list: Outcome[]; problems: Problem[] }, void> {
  const list = yield* search(p), problems: Problem[] = [];
  for (const o of list) { problems.push(...runProblems(p, o.sim, o.cause)); yield; }
  problems.push(...yield* idleProblems(p, list, problems));
  return { list, problems: once(problems) };
}

/** What to show: `sim` is the plan, `others` what is known of other runs. One entry per step and rule, from the plan if it happens there. Errors come first, then what the plan does, then by time. */
export function problems(p: Project, sim: SimResult, exp: Exported, others: Problem[] = []): Problem[] {
  const failed: Problem[] = exp.ok ? [] : [{ key: "export", severity: "error", title: "Java export failed", detail: exp.reason }];
  const rank = (q: Problem) => (q.severity === "error" ? 0 : 2) + (!q.cause || sameCause(q.cause, PLAN) ? 0 : 1);
  return once([...setupProblems(p), ...runProblems(p, sim), ...failed, ...others]).sort((a, b) => rank(a) - rank(b) || (a.t ?? Infinity) - (b.t ?? Infinity) || 0); // Infinity − Infinity is NaN
}

/** After an edit, until the search is done again: the problems found before it, without those of steps that are gone or of the runs simulated `again`. */
export const stillShown = (found: Problem[], p: Project, again: Cause[][]): Problem[] =>
  found.filter(q => {
    const hit = q.stepId ? findStep(p, q.stepId) : null;
    if (q.stepId && !hit || q.cause && again.some(c => sameCause(c, q.cause!))) return false;
    return !(hit && q.fix === "look" && hit.list[hit.list.indexOf(hit.step) - 1]?.kind === "look"); // its look was just added
  });

/** What is known of the other outcomes: nothing when they couldn't be worked out. */
export const othersNow = (found: { auto: Project; problems: Problem[] } | null, auto: Project, failed: boolean, p: Project, again: Cause[][]): Problem[] =>
  !found || failed ? [] : found.auto === auto ? found.problems : stillShown(found.problems, p, again);

/** Those of the steps, and of everything inside them. */
export function problemsIn(list: Problem[], steps: Step[]): Problem[] {
  const ids = new Set<string>();
  walk(steps, s => { ids.add(s.id); });
  return list.filter(q => q.stepId && ids.has(q.stepId));
}

/** The entry the banner is on: the one being read for as long as it is there, then the one now in its place. An error (they come first) takes it from a warning, unless the user stepped to that. */
export function entryAt(list: Problem[], was: { key: string; at: number; stepped?: boolean }): number {
  const found = list.findIndex(q => q.key === was.key), at = found >= 0 ? found : Math.max(0, Math.min(was.at, list.length - 1));
  return list[at]?.severity === "warning" && list[0]!.severity === "error" && !(was.stepped && found >= 0) ? 0 : at;
}
