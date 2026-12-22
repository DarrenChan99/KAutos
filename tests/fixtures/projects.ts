import { insertStep, newProject, newStep, updateStep } from "../../src/model/project";
import type { Project, Step, StepKind } from "../../src/model/types";
import { DEFAULT_POSES } from "../../src/field/field";

type Cfg = (s: any) => void;

/** Append a new step of `kind` to `owner`'s list (top level when null), configured by `cfg`. */
function add(p: Project, kind: StepKind, cfg: Cfg = () => {}, owner: string | null = null, branch: "a" | "b" | null = null): [Project, Step] {
  const s = newStep(p, kind);
  cfg(s);
  return [insertStep(p, owner, branch, Number.MAX_SAFE_INTEGER, s), s]; // splice past the end appends
}

export function shootOnly(): Project {
  const [p] = add(newProject("ShootOnly"), "shoot", s => { s.params.target = "A"; });
  return p;
}

function tipSteps(p: Project): Project {
  let drive: Step;
  [p] = add(p, "shoot", s => { s.params.target = "A"; });
  const { x, y, deg } = DEFAULT_POSES.find(q => q.name === "GARDEN_POS")!;
  [p, drive] = add(p, "drive", s => { s.params.waypoints = [{ x, y, deg, pose: "GARDEN_POS" }]; });
  [p] = add(p, "intake", s => { s.after = { mode: "withPrev" }; s.params.side = "back"; s.params.stopAfter = drive.id; });
  [p] = add(p, "shoot", s => { s.after = { mode: "custom", ids: [drive.id] }; s.params.target = "A"; });
  return p;
}

export const tipOnce = (): Project => tipSteps(newProject("TipOnce"));

export function longWait(): Project {
  const [p] = add(newProject("LongWait"), "wait", s => { s.params.ms = 30000; });
  return p;
}

export function branchAfterTip(): Project {
  let p = tipSteps(newProject("BranchAfterTip")), pick: Step;
  [p] = add(p, "look", s => { s.params.cell = "A"; });
  [p, pick] = add(p, "pickByHive", s => { s.params.cell = "A"; });
  [p] = add(p, "wait", s => { s.name = "upWait"; s.params.ms = 100; s.after = { mode: "none" }; }, pick.id, "a");
  [p] = add(p, "wait", s => { s.name = "downWait"; s.params.ms = 100; s.after = { mode: "none" }; }, pick.id, "b");
  return p;
}

/**
 * shoot1 → section `trip` [tripWait (entry), tripDrive, pickByHive `hive` (hiveUp | hiveDown)] →
 * pickBySide `side` (lowWait | highWait), plus two top-level waits that depend on each other.
 */
export function nested(): Project {
  let p = newProject("Nested"), trip: Step, hive: Step, side: Step, cycA: Step;
  [p] = add(p, "shoot", s => { s.params.target = "A"; });
  [p, trip] = add(p, "section", s => { s.name = "trip"; s.params.description = "Drive out and check the Hive"; });
  [p] = add(p, "wait", s => { s.name = "tripWait"; s.params.ms = 200; }, trip.id);
  [p] = add(p, "drive", s => { s.name = "tripDrive"; s.params.waypoints = [{ x: 700, y: 2600, deg: 0 }]; }, trip.id);
  [p, hive] = add(p, "pickByHive", s => { s.name = "hive"; }, trip.id);
  [p] = add(p, "wait", s => { s.name = "hiveUpWait"; s.params.ms = 100; }, hive.id, "a");
  [p] = add(p, "wait", s => { s.name = "hiveDownWait"; s.params.ms = 100; }, hive.id, "b");
  [p, side] = add(p, "pickBySide", s => { s.name = "side"; });
  [p] = add(p, "wait", s => { s.name = "lowWait"; s.params.ms = 100; }, side.id, "a");
  [p] = add(p, "wait", s => { s.name = "highWait"; s.params.ms = 100; }, side.id, "b");
  [p, cycA] = add(p, "wait", s => { s.name = "cycA"; });
  [p] = add(p, "wait", s => { s.name = "cycB"; s.after = { mode: "custom", ids: [cycA.id] }; });
  const cycB = p.steps[p.steps.length - 1]!;
  return updateStep(p, cycA.id, s => ({ ...s, after: { mode: "custom", ids: [cycB.id] } }));
}

/** preload shoot A → pivot back down → arm DOWN → flower 2 → arm UP → drive back to the start → shoot (auto). */
export function flowerTrip(): Project {
  let p = newProject("FlowerTrip");
  [p] = add(p, "shoot", s => { s.params.target = "A"; });
  [p] = add(p, "pivot", s => { s.params = { side: "back", pos: "down" }; });
  [p] = add(p, "arm", s => { s.params.pos = "DOWN"; });
  [p] = add(p, "flower", s => { s.params.flower = 2; });
  [p] = add(p, "arm", s => { s.params.pos = "UP"; });
  const { x, y, deg } = DEFAULT_POSES.find(q => q.name === "ROBOT_START_POS")!;
  [p] = add(p, "drive", s => { s.params.waypoints = [{ x, y, deg, pose: "ROBOT_START_POS" }]; });
  [p] = add(p, "shoot");
  return p;
}
