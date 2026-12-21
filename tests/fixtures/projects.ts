import { insertStep, newProject, newStep } from "../../src/model/project";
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
  [p, pick] = add(p, "pickByHive", s => { s.params.cell = "A"; });
  [p] = add(p, "wait", s => { s.name = "upWait"; s.params.ms = 100; s.after = { mode: "none" }; }, pick.id, "a");
  [p] = add(p, "wait", s => { s.name = "downWait"; s.params.ms = 100; s.after = { mode: "none" }; }, pick.id, "b");
  return p;
}
