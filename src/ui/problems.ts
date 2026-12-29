import { exportOpMode, exportSection } from "../export/java";
import { cap, num } from "../export/fmt";
import { looksAcross, movesAfterLook, overlaps, stuckRaises, type Place } from "../export/aim";
import { undecided, type Undecided } from "../export/values";
import { findCycles, resolveDeps } from "../model/deps";
import { addsLoop, findStep, isBranch, updateStep, walk } from "../model/project";
import type { Project, Step } from "../model/types";
import { isAssumed, picksWithoutLook, PLAN, sameCause, search, unreached, wasRight, type Cause, type Outcome } from "../sim/outcomes";
import { looksBefore, shotWaitMs } from "../sim/build";
import { isShaped } from "../sim/pursuit";
import { crashes, touching } from "../sim/crash";
import { obbCorners, obbOverlapsRect } from "../field/geom";
import type { SimResult } from "../sim/simulate";
import { other, type SimEvent } from "../sim/world";
import { frameAt } from "./fieldGeom";
import { fmtS, pathLength } from "./format";
import { lowerFirst, plural, whenText } from "../sim/words";
import { sideName } from "./labels";
import { startOf } from "./tree";

export type ExportTarget = "opmode" | { section: string };
/** "checking": the runs of this auto aren't all known yet. "asking": shots that must be given a Cell first. */
export type Exported =
  | { state: "ready"; name: string; text: string }
  | { state: "checking" }
  | { state: "asking"; shots: Undecided[] }
  | { state: "failed"; reason: string };

/** The Java and its file name, or why there is none. `list`: every way the auto can go. */
export function safeExport(p: Project, list: Outcome[], target: ExportTarget = "opmode"): Exported {
  try {
    const section = target === "opmode" ? undefined : target.section, shots = undecided(p, section);
    if (shots.length) return { state: "asking", shots };
    if (section === undefined) return { state: "ready", name: `${p.name}.java`, text: exportOpMode(p, list) };
    const { method, callLines } = exportSection(p, section, list);
    return { state: "ready", name: `build${cap(findStep(p, section)!.step.name)}.java`, text: `${method}\n\n// Call from the parent list:\n${callLines}` };
  } catch (e) {
    const [, reason] = /^KAutos export: (.*)$/s.exec(e instanceof Error ? e.message : "") ?? [];
    if (reason === undefined) console.error(e); // a fault of the app's own
    return { state: "failed", reason: reason ?? "Something went wrong inside KAutos. Undo your last change, or report it" };
  }
}

/** The export of the auto as it is now, never of an earlier version: `found` may be from before the last edit. `failed`: its runs couldn't be worked out. */
export const exportNow = (found: { auto: Project; list: Outcome[] } | null, auto: Project, failed: boolean, target?: ExportTarget): Exported =>
  failed ? { state: "failed", reason: "KAutos couldn't check every route this auto can take" }
  : found?.auto === auto ? safeExport(auto, found.list, target)
  : { state: "checking" };

/** What the export says about errors in the auto. It still gives the Java. */
export function errorsText(list: Problem[]): string | null {
  const n = list.filter(q => q.key !== "export" && q.severity === "error").length;
  return n ? `This auto has ${plural(n, "error")}. Fix ${n > 1 ? "them" : "it"} before it runs on the robot.` : null;
}

const anyOf = new Intl.ListFormat("en", { type: "disjunction" });
/** What a shot without one Cell depends on, in words. */
export function askText(p: Project, { step, aims: { A, B, side } }: Undecided): string {
  if (side) {
    const at = (["a", "b"] as const).find(k => { let here = false; walk(side.branches[k], s => { here ||= s.id === step.id; }); return here; })!;
    return `${step.name} is on the ${sideName(side, at)} side of ${side.name}, and no drive or flower there is sure to be over before it, so KAutos can't tell which Cell it aims at.`;
  }
  const where = (places: Place[]) => {
    const names = (how: Place["how"]) => anyOf.format(places.filter(q => q.how === how).map(q => q.step!.name)), after = names("after"), during = names("during");
    return anyOf.format([places.some(q => q.how === "start") && "from the start pose", after && `after ${after}`, during && `during ${during}, which it doesn't wait for`].filter(x => !!x) as string[]);
  };
  return `${step.name} aims at Cell A ${where(A)}, but at Cell B ${where(B)}.`;
}

/** `key`: one per step and rule. `cause`: the run it happens in at `t`; without one it is so whatever happens. `fix`: what the app can do about it. `at`: it is about the start pose. */
export interface Problem { key: string; severity: "error" | "warning"; title: string; detail: string; stepId?: string; t?: number; cause?: Cause[]; fix?: "look"; at?: "start" }

/** A drive that is over at once skips a path longer than this. */
const LONG_MM = 200;

/** The length of the path a drive skipped, because all of it was close enough to its last point, or null. */
function skipped(sim: SimResult, s: Step): number | null {
  const span = sim.spans.get(s.id), from = sim.driveStarts.get(s.id);
  if (s.kind !== "drive" || !from || span?.end !== span?.start || s.params.waypoints.length < 2) return null;
  const mm = pathLength(from, s.params.waypoints);
  return mm > LONG_MM ? mm : null;
}

const NO_LOOK = "Without a look, the robot goes by the last thing its camera saw, or takes Cell A as up if it saw nothing. So it may take either side";

const namer = (p: Project) => (id: string): string => findStep(p, id)!.step.name;
/** The looks that saw nothing before `t`, and which of them the camera is made to miss in this run. */
function blanks(sim: SimResult, cause: Cause[], t: number): { all: string[]; tested: string[] } {
  const all = sim.events.filter(e => e.type === "look" && !e.up && e.t <= t).map(e => e.stepId);
  return { all, tested: all.filter(id => cause.some(c => c.kind === "blind" && c.look === id)) };
}

/** Another step needs this look where it is: a branch goes by it, or something waits for it. */
function isNeeded(p: Project, look: string, pick: string): boolean {
  let needed = [...looksBefore(p.steps)].some(([id, looks]) => id !== pick && looks.includes(look));
  walk(p.steps, s => { needed ||= s.id !== pick && (s.after.mode === "custom" && s.after.ids.includes(look) || s.kind === "intake" && s.params.stopAfter === look); });
  return needed;
}

/** What is wrong with what a HIVE branch went by: no reading, or one from before the HIVE tipped that led it to the wrong side. Null when it is fine, or when the camera being tested, or a look from too far away, is why. */
function lookProblem(p: Project, sim: SimResult, cause: Cause[], s: Step): Pick<Problem, "title" | "detail" | "fix"> | null {
  const pick = sim.picks.get(s.id);
  if (s.kind !== "pickByHive" || !pick || pick.why === "forced") return null;
  const at = sim.spans.get(s.id)!.start, past = sim.events.filter(e => e.t <= at), nameOf = namer(p), blank = blanks(sim, cause, at);
  const tipAt = past.findLastIndex(e => e.type === "tip"), readAt = past.findLastIndex(e => e.type === "look" && e.stepId === pick.look);
  const none = pick.why === "noReading", since = blank.all.filter(id => past.findLastIndex(e => e.type === "look" && e.stepId === id) > tipAt); // looks that saw nothing since the HIVE last tipped
  if (none ? blank.tested.length : wasRight(p, s.id, pick) || readAt < 0 || readAt > tipAt || past[readAt]!.misread || since.some(id => blank.tested.includes(id))) return null;
  const say = (detail: string, fix?: "look") => ({ title: none ? "picks without looking at the HIVE" : "goes by an old look at the HIVE", detail, ...(fix && { fix }) });

  const { list } = findStep(p, s.id)!, before = list[list.indexOf(s) - 1];
  const late = looksBefore(p.steps).get(s.id)!.filter(id => { const span = sim.spans.get(id); return span && id !== pick.look && !blank.all.includes(id) && (span.end === null || span.end >= at); }).at(-1);
  if (late) return say(`It starts before ${nameOf(late)} is done. ${before?.id === late ? "Set" : `Move ${nameOf(late)} just before it, and set`} Starts to After previous`);

  const ms = `Give up after to ${Math.ceil(p.robot.hiveLookMs)} ms or more`, weak = since.at(-1);
  if (weak) return say(none ? `${nameOf(weak)} gives up before it can read. Set its ${ms}` : `${nameOf(weak)} gives up before it can read, so it goes by ${nameOf(pick.look!)}, from before the tip. Set ${nameOf(weak)}'s ${ms}`);

  const add = "Add a look just before this branch";
  if (none) return blank.all.length ? say(`${nameOf(blank.all.at(-1)!)} gives up before it can read, and before ${nameOf(past[tipAt]!.stepId)} tips the HIVE. ${add}`, "look") : say(NO_LOOK, "look");
  const look = findStep(p, pick.look!)!.step, shot = nameOf(past[tipAt]!.stepId), old = `${shot} tips the HIVE after ${look.name} has looked`;
  const movable = pick.why === "reading" && s.after.mode === "prev" && look.after.mode === "prev" && !isNeeded(p, look.id, s.id);
  return movable ? say(`${old}. Move ${look.name} to after ${shot}, just before this branch`) : say(`${old}. ${add}`, "look");
}

/** What to do about a shot into the down Cell, or null when that is said of the branch that chose wrongly. */
function wastedFix(p: Project, sim: SimResult, cause: Cause[], e: SimEvent, told: Problem[]): string | null {
  if (e.wasted! + (e.missed ?? 0) < e.balls!) return "The HIVE tips first, so shoot with fewer balls"; // some went in
  const nameOf = namer(p);
  let by = findStep(p, e.stepId)!.parent; // the HIVE branch that decided this shot
  while (by && by.kind !== "pickByHive") by = findStep(p, by.id)!.parent;
  const pick = by && sim.picks.get(by.id), from = by && pick ? sim.spans.get(by.id)!.start : -1;
  if (by && pick && !wasRight(p, by.id, pick)) {
    if (told.some(q => q.key === `${by.id}:blind`)) return null;
    const unseen = blanks(sim, cause, from).tested.at(-1);
    if (unseen) return `Check on the robot that ${nameOf(unseen)} can see the HIVE`;
    if (sim.events.some(x => x.stepId === pick.look && x.misread)) return `Drive within ${num(p.robot.hiveLookMaxMm)} mm before ${nameOf(pick.look!)}`;
  }
  // Which Cell is up here can differ between outcomes: in the plan once the HIVE has tipped, in another one once something was shot or looked at. Misses are only listed for autos with a HIVE branch.
  let hive = false;
  walk(p.steps, s => { hive ||= s.kind === "pickByHive"; });
  const sorts = !sameCause(cause, PLAN) ? ["tip", "shot", "look"] : hive ? ["tip"] : [], varies = sim.events.some(x => x.t > from && x.t <= e.t && x.stepId !== e.stepId && sorts.includes(x.type));
  return varies ? "Add a look and a HIVE branch just before it" : `Set its target to Cell ${e.cell === "A" ? "B" : "A"}`;
}

/** What goes wrong in one run. A step that only suffers from another's problem is left out. */
export function runProblems(p: Project, sim: SimResult, cause: Cause[] = PLAN): Problem[] {
  const out: Problem[] = [], steps = new Map<string, Step>(), when = sameCause(cause, PLAN) ? null : whenText(p, cause);
  walk(p.steps, s => { steps.set(s.id, s); });
  const add = (rule: string, s: Step, t: number, title: string, detail: string, { severity = "warning", fix }: Partial<Pick<Problem, "severity" | "fix">> = {}) => out.push({
    key: `${s.id}:${rule}`, severity, title: `"${s.name}" ${title}`, detail: when ? `${when}: ${lowerFirst(detail)}` : detail, stepId: s.id, t, cause, ...(fix && { fix }),
  });

  const crossing = new Set([...sim.spans.values()].some(x => x.timedOut !== undefined) ? overlaps(p).flat().map(s => s.id) : []); // that they run at once is said instead
  const lifts = new Set<number>(); // when each flower lifted the back intake that an intake was already told about
  const noBalls: number[] = []; // when each intake that failed was over
  for (const s of steps.values()) {
    const span = sim.spans.get(s.id), stop = s.kind === "intake" && s.params.stopAfter ? steps.get(s.params.stopAfter) : undefined;
    // A group is cut because a step in it is, and an intake because the step that stops it isn't over.
    if (span?.cut && s.kind !== "section" && !isBranch(s) && !stop) add("cut", s, sim.forceParkT, `is still running at ${num(sim.forceParkT / 1000)} s`, "Force park stops it there. Shorten the auto or end this step sooner", { severity: "error" });
    if (span?.timedOut !== undefined && !crossing.has(s.id)) add("timeout", s, span.timedOut, "hit its timeout", `It gave up at ${fmtS(span.timedOut)} before reaching its last point. ${s.kind === "flower" ? `Start it closer to Flower ${s.params.flower}` : s.kind === "drive" && s.params.waypoints.some(isShaped) ? "The robot can get stuck in a very tight bend. Make its curve gentler, or raise its time limit" : "Raise its time limit or shorten its path"}`);
    const skip = skipped(sim, s);
    if (skip !== null && s.kind === "drive") add("skip", s, span!.start, "doesn't move", `Its path is ${Math.floor(skip)} mm and Close enough is ${num(s.params.finalRadiusMm)} mm, so it is over at once. Set Close enough below ${Math.floor(skip)} mm`);
    // Settling at the end takes the robot about 600 ms, and each point 900 ms at most. A limit someone chose is only questioned under that.
    const need = s.kind === "drive" && span && span.end !== null && !span.cut && span.timedOut === undefined ? Math.ceil((span.end - span.start + 600 + 900 * s.params.waypoints.length) / 100) * 100 : 0;
    if (s.kind === "drive" && s.params.timeoutMs !== undefined && s.params.timeoutMs < need) {
      add("limit", s, span!.start, "may run out of time", `Its time limit is ${num(s.params.timeoutMs)} ms, but the robot may need up to ${need} ms. Raise it, or clear it to let KAutos choose`);
    }
    if ((s.kind === "intake" || s.kind === "flower") && span && !span.disabled) {
      const shot = [...steps.values()].find(x => {
        const on = x.kind === "shoot" && sim.spans.get(x.id);
        return on && !on.disabled && sim.launches.some(l => l.stepId === x.id) && span.start >= on.start + shotWaitMs(x, p.robot) && span.start < (on.end ?? Infinity);
      });
      if (shot) add("feeding", s, span.start, `starts while "${shot.name}" is feeding`, `The robot closes the stopper when an intake starts, so balls may stay in. Start it after "${shot.name}"`);
    }
    if (s.kind === "intake" && s.params.side !== "front" && span && !span.disabled && frameAt(sim, span.start).back.partly) {
      const since = sim.frames.findLastIndex(f => f.t <= span.start && !f.back.partly), told = lifts.has(since);
      lifts.add(since);
      if (!told) add("partly", s, span.start, "may run partly raised", "After a flower the back intake may still be partly raised. Add a Pivot up step for it, and let that finish before this one starts");
    }
    const blind = lookProblem(p, sim, cause, s);
    if (blind) add("blind", s, span!.start, blind.title, blind.detail, blind);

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

  if ([...steps.values()].some(s => s.kind === "pivot" && s.params.pos === "up")) for (const { raise, by, fights } of stuckRaises(p, sim)) {
    add("stuck", raise, sim.spans.get(raise.id)!.start, "may never finish", fights ? `"${by.name}" can move the arm down while this raises it. On the robot neither ends, and what waits for them may wait until force park. Make one wait for the other`
      : `"${by.name}" can start while it is still rising. That stops it on the robot, and what waits for it may wait until force park. Make "${by.name}" wait for "${raise.name}"`, { severity: "error" });
  }

  if (!p.unplaced) for (const { stepId, t, into, at } of crashes(p, sim)) {
    const s = stepId === null ? null : steps.get(stepId)!, line = into.id === "midline", where = `At ${fmtS(t)}, with the robot at ${Math.round(at.x)}, ${Math.round(at.y)}`;
    const does = `${line ? "crosses" : "hits"} ${into.name}`, detail = line ? `${where}. The other side is the opponent's in auto (G402). Keep its path on your side` : `${where}. Move its path away`;
    if (s) add(`hit-${into.id}`, s, t, does, detail, { severity: line ? "warning" : "error" });
    else out.push({ key: `park:hit-${into.id}`, severity: "warning", title: `The force park ${does}`, detail: `${where}. It drives straight to the park pose from wherever the robot is, so end the auto somewhere clear of it`, t, cause });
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
    // The preload is a ball more than Cell A's first tip takes, so what is left of the shot that tips it is no mistake.
    const spare = p.robot.firstTipThreshold < p.robot.tipThreshold && e === sim.events.find(x => x.type === "shot") && sim.events.some(x => x.type === "tip" && x.stepId === e.stepId);
    if (e.wasted && !spare) {
      const fix = wastedFix(p, sim, cause, e, out);
      if (fix) add("wasted", s, e.t, "shoots into the down Cell", `${plural(e.wasted, "ball")} wasted at ${fmtS(e.t)}. ${fix}`);
    }
    if (e.balls) continue;
    if (!dry && !noBalls.some(t => t >= since && t <= e.t)) add("empty", s, e.t, "shoots with no balls", `At ${fmtS(e.t)} the robot holds nothing. Collect balls before it, or delete it`);
    dry = true;
  }
  return out;
}

/** The starting size limit, 18 in (R102). */
const START_MM = 457.2;
/** The start pose is where the robot's odometry starts, so a robot against the wall can be this far from it on paper. */
const AT_WALL_MM = 50;

/** What G304 and R102 don't allow about the start pose. The intakes are up at the start. */
function startProblems(p: Project): Problem[] {
  const { robot: { stowedLength, width, height }, field, start } = p, out: Problem[] = [];
  const add = (rule: string, title: string, detail: string, severity: Problem["severity"] = "warning") => out.push({ key: `start:${rule}`, severity, title, detail, at: "start" });
  const corners = obbCorners(start.x, start.y, start.deg, stowedLength, width), hits = touching(p, start, stowedLength);
  for (const o of hits) if (o.id !== "midline") add(`hit-${o.id}`, `The start pose is in ${o.name}`, "The robot doesn't fit there. Move the start pose", "error");
  if (hits.some(o => o.id === "midline")) add("side", "The start pose is over the midline", "The robot must start fully on its own side (G304)");
  if (Math.min(...corners.flatMap(c => [c.x, c.y, field.size - c.x, field.size - c.y])) > AT_WALL_MM) add("wall", "The start pose isn't against a wall", "The robot must touch the field wall at the start (G304)");
  if (obbOverlapsRect(corners, field.loadingZone)) add("loading", "The start pose is in the loading zone", "The robot can't start there (G304)");
  if (Math.max(stowedLength, width, height) > START_MM) add("size", "The robot is too big to start", "With its intakes up it must fit in a 457 mm cube (R102). Check its size in Settings");
  return out;
}

/** What is wrong with the start and the steps themselves, whatever happens. `drawing`: the drive whose path is being drawn. */
function setupProblems(p: Project, drawing?: string): Problem[] {
  const out: Problem[] = p.unplaced ? [] : startProblems(p), seen = new Set<Step[]>();
  walk(p.steps, (_, list) => {
    if (seen.has(list)) return;
    seen.add(list);
    const loop = findCycles(list);
    for (const s of list) if (loop.has(s.id)) out.push({ key: `${s.id}:loop`, severity: "error", title: `"${s.name}" waits on itself`, detail: "Its dependencies form a loop, so it never runs", stepId: s.id });
  });
  const add = (rule: string, s: Step, title: string, detail: string, severity: Problem["severity"] = "warning") => out.push({ key: `${s.id}:${rule}`, severity, title: `"${s.name}" ${title}`, detail, stepId: s.id });
  walk(p.steps, s => { if (isPathless(s) && s.id !== drawing) add("path", s, "has no path", "Draw its path or delete it", "error"); });
  for (const s of looksAcross(p)) {
    const { cell } = s.params, near = other(cell);
    add("half", s, "may look at a Cell on the other half", `The camera faces the Cell on the robot's own half, and the robot can be on Cell ${near}'s half here. Look at Cell ${near}, or drive to Cell ${cell}'s half first`);
  }
  for (const [a, b] of overlaps(p)) add("overlap", b, `can run at the same time as "${a.name}"`, "The robot can only follow one path at a time. Set Starts to After previous, or make one wait for the other");
  /** Would the look be late enough after the step before it? */
  const helps = (look: Step, pick: Step) => {
    const late: Step = { ...look, after: { mode: "prev" } };
    return look.after.mode !== "prev" && !addsLoop(findStep(p, look.id)!.list, late) && !movesAfterLook(updateStep(p, look.id, () => late)).some(m => m.pick.id === pick.id);
  };
  for (const { pick, look, mover } of movesAfterLook(p)) add("newer", pick, "may go by something newer than its look", `"${mover.name}" can run between "${look.name}" and this branch. The robot goes by the last thing its camera saw, so it may take the other side. ${helps(look, pick) ? `Set "${look.name}"'s Starts to After previous` : "Put the look just before the branch"}`);
  return out;
}

const isPathless = (s: Step): boolean => s.kind === "drive" && !s.params.waypoints.length;
const hasPathless = (p: Project): boolean => { let any = false; walk(p.steps, s => { any ||= isPathless(s); }); return any; };

/** Of the problems of a run made with `cause`, those to say. One that rests on an assumption speaks only for the steps nothing real gets to. */
export function worthSaying(found: Problem[], cause: Cause[], list: Outcome[]): Problem[] {
  const real = isAssumed(cause) ? list.filter(o => !isAssumed(o.cause)) : [];
  return found.filter(q => !q.stepId || !runsIn(real, q.stepId));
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
  const unread = blind.map((s): Problem => ({ key: `${s.id}:blind`, severity: "warning", title: `"${s.name}" picks without looking at the HIVE`, detail: NO_LOOK, stepId: s.id, fix: "look" }));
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
  for (const o of list) { problems.push(...worthSaying(runProblems(p, o.sim, o.cause), o.cause, list)); yield; }
  problems.push(...yield* idleProblems(p, list, problems));
  return { list, problems: once(problems) };
}

/** What to show: `sim` is the plan, `others` what is known of other runs. One entry per step and rule, from the plan if it happens there. `drawing`: a drive that gets its path just now. Errors come first, then what the plan does, then by time. */
export function problems(p: Project, sim: SimResult, exp: Exported, others: Problem[] = [], drawing?: string): Problem[] {
  // Of an unplaced auto the field already asks where it starts, and a drive without a path has an entry of its own.
  const failed: Problem[] = exp.state !== "failed" || p.unplaced || hasPathless(p) ? [] : [{ key: "export", severity: "error", title: "Java export failed", detail: exp.reason }];
  const rank = (q: Problem) => (q.severity === "error" ? 0 : 2) + (!q.cause || sameCause(q.cause, PLAN) ? 0 : 1);
  return once([...setupProblems(p, drawing), ...runProblems(p, sim), ...failed, ...others]).sort((a, b) => rank(a) - rank(b) || (a.t ?? Infinity) - (b.t ?? Infinity) || 0); // Infinity − Infinity is NaN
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
