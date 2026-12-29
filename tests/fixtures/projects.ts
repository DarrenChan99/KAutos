import { insertStep, newProject, newStep, updateStep } from "../../src/model/project";
import type { Project, Step, StepKind, Waypoint } from "../../src/model/types";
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

const to = (...points: [x: number, y: number, deg: number][]): Cfg => s => { s.params.waypoints = points.map(([x, y, deg]) => ({ x, y, deg })); };

/** Tips the HIVE and looks, then drives, visits a flower and shoots at auto targets on both sides of the branch. */
export function bothSides(): Project {
  let p = tipSteps(newProject("BothSides")), pick: Step;
  [p] = add(p, "look");
  [p, pick] = add(p, "pickByHive");
  const put = (side: "a" | "b") => (kind: StepKind, cfg?: Cfg) => { [p] = add(p, kind, cfg, pick.id, side); }, down = put("b"), up = put("a");
  down("drive", to([800, 2300, -60]));
  down("shoot");
  down("drive", to([1000, 1500, 90], [1200, 700, 90]));
  down("flower");
  down("drive", to([900, 1700, 0]));
  down("shoot");
  up("drive", to([500, 2900, 0], [850, 2700, 0]));
  up("shoot");
  up("flower", s => { s.params.flower = 2; });
  up("drive", to([700, 1900, 0], [600, 1300, 0]));
  up("shoot");
  return p;
}

/** Up after a miss: shoots at Cell A again, looks again, and branches again. Each inner side drives to a place of its own and shoots. */
export function branchInBranch(): Project {
  let p = tipSteps(newProject("BranchInBranch")), outer: Step, inner: Step;
  [p] = add(p, "look");
  [p, outer] = add(p, "pickByHive");
  [p] = add(p, "drive", to([800, 1500, 0]), outer.id, "b");
  [p] = add(p, "shoot", undefined, outer.id, "b");
  [p] = add(p, "flower", s => { s.params.flower = 2; }, outer.id, "a");
  [p] = add(p, "drive", to([800, 2600, 0]), outer.id, "a");
  [p] = add(p, "shoot", undefined, outer.id, "a");
  [p] = add(p, "look", undefined, outer.id, "a");
  [p, inner] = add(p, "pickByHive", undefined, outer.id, "a");
  for (const [side, y] of [["a", 2900], ["b", 1200]] as const) {
    [p] = add(p, "drive", to([600, y, 0]), inner.id, side);
    [p] = add(p, "shoot", undefined, inner.id, side);
  }
  return p;
}

/** Every shape a drive's path can have, in a straight run and in both sides of a branch. */
export function curves(): Project {
  let p = newProject("Curves"), pick: Step;
  const drive = (waypoints: Waypoint[]): Cfg => s => { s.params.waypoints = waypoints; s.params.follower = "followPath"; };
  [p] = add(p, "shoot", s => { s.params.target = "A"; });
  [p] = add(p, "drive", drive([
    { x: 700, y: 2900, deg: 180 },
    { x: 600, y: 1700, deg: 0, curve: "bezier", bends: [{ x: 300, y: 2700 }, { x: 300, y: 2000 }], heading: "tangent" },
    { x: 1191, y: 700, deg: 90, curve: "spline", bends: [{ x: 800, y: 1300 }, { x: 900, y: 900 }] },
  ]));
  [p] = add(p, "look", s => { s.params.cell = "A"; });
  [p, pick] = add(p, "pickByHive");
  [p] = add(p, "drive", drive([{ x: 500, y: 2600, deg: 0, curve: "spline", bends: [{ x: 700, y: 1600 }], heading: "reverse" }]), pick.id, "a");
  [p] = add(p, "drive", drive([{ x: 900, y: 2600, deg: 90, curve: "bezier", bends: [{ x: 500, y: 1600 }], heading: "constant" }]), pick.id, "b");
  return p;
}
