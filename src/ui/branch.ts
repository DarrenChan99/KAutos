import { findStep, isBranch, updateStep, validateStepName } from "../model/project";
import type { Branching, Pose, Project, Step } from "../model/types";
import { flowerPoses } from "../sim/build";
import type { SimResult } from "../sim/simulate";
import type { SimEvent } from "../sim/world";
import { frameAt, poseAt } from "./fieldGeom";
import { sideCondition } from "../sim/words";
import { sideName } from "./labels";
import { validSel, type Sel } from "./session";
import { shownSide, startOf } from "./tree";

type Side = "a" | "b";

export const sideLabels = (s: Branching): [string, string] => [sideName(s, "a"), sideName(s, "b")];

// ---- paths the run may never drive

interface Planned { id: string; pts: Pose[] }

/** The planned path of each drive and flower in a list, each from where the one before it ends.
 *  ponytail: list order, not dependencies; follow resolveDeps if drives ever run out of order. */
const chain = (p: Project, sim: SimResult, list: Step[], from: Pose): Planned[] => list.reduce<Planned[]>((out, s) => {
  const at = endOf(out) ?? from;
  if (s.kind === "section") return [...out, ...chain(p, sim, s.children, at)];
  if (isBranch(s)) return [...out, ...chain(p, sim, s.branches[shownSide(s, sim)], at)];
  const to = s.kind === "drive" ? s.params.waypoints : s.kind === "flower" ? flowerPoses(p, s) : [];
  return to.length ? [...out, { id: s.id, pts: [at, ...to] }] : out;
}, []);
const endOf = (paths: Planned[]) => paths.at(-1)?.pts.at(-1);

/** Where the robot is when a step starts: as it ran, or else where the paths before it end. */
export function startPose(p: Project, sim: SimResult, id: string): Pose {
  const t = startOf(sim, id);
  if (t !== null) return sim.driveStarts.get(id) ?? poseAt(sim, t);
  const { step, list, parent } = findStep(p, id)!, from = parent ? startPose(p, sim, parent.id) : p.start;
  return endOf(chain(p, sim, list.slice(0, list.indexOf(step)), from)) ?? from;
}

const sidePaths = (p: Project, sim: SimResult, b: Branching, side: Side) => chain(p, sim, b.branches[side], startPose(p, sim, b.id));

export const ghostPaths = (p: Project, sim: SimResult, branchId: string, side: Side): Pose[][] =>
  sidePaths(p, sim, findStep(p, branchId)!.step as Branching, side).map(l => l.pts);

/** The shown sides of the branches the run never reaches, which have no trails to show. */
export function unrunPaths(p: Project, sim: SimResult): Planned[] {
  const visit = (list: Step[]): Planned[] => list.flatMap(s =>
    s.kind === "section" ? visit(s.children) : !isBranch(s) ? []
    : sim.chosen.has(s.id) ? visit(s.branches[shownSide(s, sim)]) : sidePaths(p, sim, s, shownSide(s, sim)));
  return visit(p.steps);
}

// ---- which side, and why

/** What was really so where a branch took its side, in words. Null where that agrees with the side. */
export function against(p: Project, sim: SimResult, s: Branching): string | null {
  const side = sim.chosen.get(s.id), t = startOf(sim, s.id), pick = sim.picks.get(s.id);
  if (!side || t === null || (s.kind === "pickByHive" && !pick)) return null;
  const really = (s.kind === "pickByHive" ? pick!.actual === s.params.cell : poseAt(sim, t).y < p.field.size / 2) ? "a" : "b";
  return really === side ? null : sideCondition(s, really).replace(/^robot/, "the robot");
}

/** Why the run took its side of a branch, and what is really so when that is the other way. Null if it never got there. */
export function pickReason(p: Project, sim: SimResult, s: Branching): { why: string; clash: string | null } | null {
  const t = startOf(sim, s.id), side = sim.chosen.get(s.id);
  if (t === null || !side) return null;
  if (s.kind === "pickBySide") {
    const { y } = poseAt(sim, t), low = y < p.field.size / 2, right = low === (side === "a");
    if (!s.params.force && right) return { why: `The robot is at y ${Math.round(y)} mm`, clash: null };
    return { why: s.params.force ? "Chosen by you" : "Assumed for this test", clash: right ? null : `In this run the robot is at ${low ? "low" : "high"} y` };
  }
  const pick = sim.picks.get(s.id);
  if (!pick) return null; // it was a side branch when this run was made
  const { cell } = s.params, is = (up: boolean) => `Cell ${cell} is ${up ? "up" : "down"}`;
  const up = pick.actual === cell, now = up ? "up" : "down";
  const saw = (e: SimEvent) => {
    const name = findStep(p, e.stepId)?.step.name ?? "A look";
    return e.misread ? `${name} is too far away and reads Cell ${e.cell} as down` : `${name} saw that ${is(side === "a")}`;
  };
  const look = sim.events.filter(e => e.type === "look" && e.up && e.t <= t).at(-1);
  return {
    why: pick.why === "forced" ? "Chosen by you"
      : pick.why === "reading" ? saw(look!)
      : pick.why === "oldReading" ? "The last look saw nothing, so an earlier one decides"
      : `No look saw the HIVE, so the robot assumes ${is(side === "a")}`,
    clash: up === (side === "a") ? null : `In this run Cell ${cell} is ${frameAt(sim, t).tips === 0 ? `still ${now}` : `${now} by then`}`,
  };
}

// ---- editing

/** The other kind of branch with the same steps. A side that was chosen means nothing to it. */
export function swapKind({ params: _, ...s }: Branching, kind: Branching["kind"]): Branching {
  return kind === "pickByHive" ? { ...s, kind, params: { cell: "A" } } : { ...s, kind, params: {} };
}

/** Why a branch can't become the other kind: each kind generates its own Java names. */
export const swapProblem = (p: Project, s: Branching, kind: Branching["kind"]): string | null =>
  validateStepName(updateStep(p, s.id, () => swapKind(s, kind)), s.id, s.name);

/** Shows a side whatever the HIVE does, or follows the sim again. Only the sim reads this, never the Java. */
export function chooseSide(p: Project, id: string, side: Side | null): Project {
  return updateStep(p, id, s => {
    if (!isBranch(s)) return s;
    const { force: _, ...params } = s.params;
    return { ...s, params: side ? { ...params, force: side } : params } as Step;
  });
}

// ---- selection

/** The nearest branch around the selection, itself included. */
export function focusBranch(p: Project, sel: Sel): Branching | null {
  if (sel.kind !== "step" && sel.kind !== "waypoint") return null;
  let hit = findStep(p, sel.id);
  while (hit && !isBranch(hit.step)) hit = hit.parent && findStep(p, hit.parent.id);
  return hit && hit.step as Branching;
}

/** Whose other side the field draws: the branch being worked on, or every branch in the list. */
export function ghosted(p: Project, sim: SimResult, sel: Sel): Branching[] {
  const all = (list: Step[]): Branching[] => list.flatMap(s =>
    s.kind === "section" ? all(s.children) : isBranch(s) ? [s, ...all(s.branches[shownSide(s, sim)])] : []);
  const focus = focusBranch(p, sel);
  return focus ? [focus] : all(p.steps);
}

/** The selection, or the branch that hides it: undo can flip a branch away from the selected step. */
export function visibleSel(p: Project, sim: SimResult, was: Sel): Sel {
  let sel = validSel(p, was);
  if (sel.kind !== "step" && sel.kind !== "waypoint") return sel;
  for (let hit = findStep(p, sel.id); hit?.parent; hit = findStep(p, hit.parent.id)) {
    const { parent, list } = hit;
    if (isBranch(parent) && parent.branches[shownSide(parent, sim)] !== list) sel = { kind: "step", id: parent.id };
  }
  return sel;
}
