import { findStep, insertStep, isBranch, moveStep, newProject, newStep, removeStep, updateStep, validateStepName } from "../src/model/project";
import type { Branching, Project, Step, StepKind } from "../src/model/types";
import type { SimOptions } from "../src/sim/build";
import { simulate } from "../src/sim/simulate";
import { against, chooseSide, focusBranch, ghosted, ghostPaths, pickReason, sideLabels, startPose, swapKind, swapProblem, unrunPaths, visibleSel } from "../src/ui/branch";
import { frameAt } from "../src/ui/fieldGeom";
import { branchAfterTip, nested } from "./fixtures/projects";

type Side = "a" | "b" | null;
const add = (p: Project, kind: StepKind, cfg: (s: any) => void = () => {}, owner: string | null = null, side: Side = null): [Project, string] => {
  const s = newStep(p, kind);
  cfg(s);
  return [insertStep(p, owner, side, 999, s), s.id];
};
const to = (...pts: [number, number][]) => (s: any) => { s.params.waypoints = pts.map(([x, y]) => ({ x, y, deg: 0 })); };
const branch = (p: Project, id: string) => findStep(p, id)!.step as Branching;
const force = (p: Project, id: string, side: "a" | "b") => updateStep(p, id, s => ({ ...s, params: { ...s.params, force: side } }) as Step);
const xy = ({ x, y }: { x: number; y: number }) => [x, y];
const pickOf = (p: Project) => p.steps.find(isBranch)!.id;

/** branchAfterTip, whose branch runs its Down side (b). */
const tipped = () => { const p = branchAfterTip(); return { p, pick: pickOf(p) }; };

describe("ghostPaths", () => {
  it("are the other side's waypoints, from where the robot is when the branch starts", () => {
    const { p, pick } = tipped(), [q] = add(p, "drive", to([800, 2000]), pick, "a"), sim = simulate(q);
    const paths = ghostPaths(q, sim, pick, "a");
    expect(paths.map(l => l.map(xy))).toEqual([[xy(frameAt(sim, sim.spans.get(pick)!.start)), [800, 2000]]]);
    expect(ghostPaths(q, sim, pick, "b")).toEqual([]);
  });
  it("chain, through sections", () => {
    let { p, pick } = tipped(), group: string;
    [p, group] = add(p, "section", () => {}, pick, "b");
    [p] = add(p, "drive", to([900, 3000], [800, 2000]), group);
    [p] = add(p, "drive", to([700, 1500]), group);
    const [one, two] = ghostPaths(p, simulate(p), pick, "b");
    expect(one!.slice(1).map(xy)).toEqual([[900, 3000], [800, 2000]]);
    expect(two!.map(xy)).toEqual([[800, 2000], [700, 1500]]);
  });
  it("take a flower to its intake pose, its own or the default, and skip a drive with no points", () => {
    let { p, pick } = tipped();
    [p] = add(p, "flower", s => { s.params.intakePose = { x: 1000, y: 500, deg: 90 }; }, pick, "a");
    [p] = add(p, "drive", () => {}, pick, "a");
    [p] = add(p, "flower", s => { s.params.flower = 2; }, pick, "a");
    expect(ghostPaths(p, simulate(p), pick, "a").map(l => xy(l[1]!))).toEqual([[1000, 500], [463.5, 2400.3]]);
  });
  it("follow the shown side of a branch inside", () => {
    let { p, pick } = tipped(), inner: string;
    [p, inner] = add(p, "pickBySide", () => {}, pick, "a");
    [p] = add(p, "drive", to([500, 500]), inner, "a");
    [p] = add(p, "drive", to([600, 600]), inner, "b");
    const ends = (q: Project) => ghostPaths(q, simulate(q), pick, "a").map(l => xy(l.at(-1)!));
    expect(ends(p)).toEqual([[500, 500]]);
    expect(ends(force(p, inner, "b"))).toEqual([[600, 600]]);
  });
});

describe("unrunPaths", () => {
  it("are the shown side's, with their steps, only where the run never gets", () => {
    let { p, pick } = tipped(), id: string;
    [p, id] = add(p, "drive", to([500, 1000]), pick, "b");
    expect(unrunPaths(p, simulate(p))).toEqual([]);
    const late = insertStep(p, null, null, 0, { ...newStep(p, "wait"), params: { ms: 30000 } } as Step), paths = (q: Project) => unrunPaths(q, simulate(q)).map(l => [l.id, xy(l.pts.at(-1)!)]);
    expect(paths(late)).toEqual([]); // it shows Up, which is empty
    expect(paths(force(late, pick, "b"))).toEqual([[id, [500, 1000]]]);
  });
});

describe("startPose", () => {
  it("is the sim's own start for a drive that ran", () => {
    const { p } = tipped(), sim = simulate(p), id = p.steps.find(s => s.kind === "drive")!.id;
    expect(startPose(p, sim, id)).toEqual(sim.driveStarts.get(id));
  });
  it("on the side that didn't run, is where the path before it on that side ends", () => {
    let { p, pick } = tipped(), one: string, two: string;
    [p, one] = add(p, "drive", to([800, 2000]), pick, "a");
    [p, two] = add(p, "drive", to([500, 1000]), pick, "a");
    const sim = simulate(p);
    expect(xy(startPose(p, sim, one))).toEqual(xy(frameAt(sim, sim.spans.get(pick)!.start)));
    expect(xy(startPose(p, sim, two))).toEqual([800, 2000]);
  });
  it("after a flower is where the push leaves the robot, as when the flower runs", () => {
    for (const flower of [1, 2] as const) {
      let { p, pick } = tipped(), id: string;
      [p] = add(p, "flower", s => { s.params.flower = flower; }, pick, "a");
      [p, id] = add(p, "drive", to([800, 1500]), pick, "a");
      const ran = simulate(p, { force: { [pick]: "a" } }).driveStarts.get(id)!, planned = startPose(p, simulate(p), id);
      expect(Math.hypot(ran.x - planned.x, ran.y - planned.y)).toBeLessThan(60); // a drive may stop 50 mm short
    }
  });
  it("carries on from the steps before a branch the run never reaches", () => {
    let p = newProject("T"), pick: string, id: string;
    [p] = add(p, "wait", s => { s.params.ms = 30000; });
    [p] = add(p, "drive", to([900, 2500]));
    [p, pick] = add(p, "pickByHive");
    [p, id] = add(p, "drive", to([500, 1000]), pick, "b");
    expect(xy(startPose(p, simulate(p), id))).toEqual([900, 2500]);
  });
});

it("sideLabels", () => {
  const p = newProject("T");
  expect(sideLabels(newStep(p, "pickByHive") as Branching)).toEqual(["Up", "Down"]);
  expect(sideLabels(newStep(p, "pickBySide") as Branching)).toEqual(["Low y", "High y"]);
});

describe("pickReason", () => {
  const { p, pick } = tipped();
  const of = (q: Project, opts?: SimOptions) => pickReason(q, simulate(q, opts), branch(q, pick));
  const shoot2 = p.steps.filter(s => s.kind === "shoot")[1]!.id;
  const untipped = (q: Project, opts: SimOptions = {}) => of(q, { misses: { [shoot2]: 1 }, ...opts });

  it("says what the look saw", () => {
    expect(of(p)).toEqual({ why: "look1 saw that Cell A is down", clash: null });
    expect(untipped(p)).toEqual({ why: "look1 saw that Cell A is up", clash: null });
  });
  it("a forced side is yours, and says when the HIVE is the other way", () => {
    expect(of(force(p, pick, "b"))).toEqual({ why: "Chosen by you", clash: null });
    expect(of(force(p, pick, "a"))).toEqual({ why: "Chosen by you", clash: "In this run Cell A is down by then" });
    expect(untipped(force(p, pick, "b"))).toEqual({ why: "Chosen by you", clash: "In this run Cell A is still up" });
  });
  it("a camera that saw nothing leaves the robot with what it assumed, or an older look", () => {
    const look1 = p.steps.find(s => s.kind === "look")!.id;
    expect(of(p, { blind: [look1] })).toEqual({ why: "No look saw the HIVE, so the robot assumes Cell A is up", clash: "In this run Cell A is down by then" });
    const again = insertStep(p, null, null, 1, { ...newStep(p, "look"), name: "early" });
    expect(of(again, { blind: [look1] })).toEqual({ why: "The last look saw nothing, so an earlier one decides", clash: "In this run Cell A is down by then" });
  });
  it("with no look, a branch on Cell B goes by the assumption that A is up", () => {
    const q = removeStep(p, p.steps.find(s => s.kind === "look")!.id);
    expect(of(updateStep(q, pick, s => ({ ...s, params: { cell: "B" } }) as Step))).toEqual({ why: "No look saw the HIVE, so the robot assumes Cell B is down", clash: "In this run Cell B is up by then" });
  });
  it("a look that reads it wrong says why", () => {
    const look1 = p.steps.find(s => s.kind === "look")!.id;
    expect(untipped(p, { misread: [look1] })).toEqual({ why: "look1 is too far away and reads Cell A as down", clash: "In this run Cell A is still up" });
  });
  it("against says what was really so where the run went the other way", () => {
    const look1 = p.steps.find(s => s.kind === "look")!.id, [q, id] = add(newProject("T"), "pickBySide");
    expect(against(p, simulate(p), branch(p, pick))).toBeNull();
    expect(against(p, simulate(p, { blind: [look1] }), branch(p, pick))).toBe("Cell A is down");
    expect(against(q, simulate(q), branch(q, id))).toBeNull();
    expect(against(q, simulate(q, { assume: { [id]: { side: "a" } } }), branch(q, id))).toBe("the robot is at high y");
  });
  it("a side branch goes by where the robot is", () => {
    const [q, id] = add(newProject("T"), "pickBySide"), side = (r: Project) => pickReason(r, simulate(r), branch(r, id));
    expect(side(q)).toEqual({ why: `The robot is at y ${Math.round(q.start.y)} mm`, clash: null });
    expect(pickReason(q, simulate(q, { assume: { [id]: { side: "a" } } }), branch(q, id))).toEqual({ why: "Assumed for this test", clash: "In this run the robot is at high y" });
    expect(side(force(q, id, "a"))).toEqual({ why: "Chosen by you", clash: "In this run the robot is at high y" });
  });
  it("has nothing to say about a branch the run never reaches", () => {
    const late = insertStep(p, null, null, 0, { ...newStep(p, "wait"), params: { ms: 30000 } } as Step);
    expect(of(late)).toBeNull();
  });
});

describe("swapping HIVE and side", () => {
  it("keeps the steps and its place, and drops what the other kind has no use for", () => {
    const { p, pick } = tipped(), was = branch(force(p, pick, "a"), pick);
    const side = swapKind(was, "pickBySide");
    expect(side).toEqual({ id: was.id, name: was.name, after: was.after, kind: "pickBySide", params: {}, branches: was.branches });
    expect(swapKind(side, "pickByHive")).toMatchObject({ kind: "pickByHive", params: { cell: "A" }, branches: was.branches });
  });
  it("is off when a name it would generate is taken", () => {
    const { p, pick } = tipped(), taken = insertStep(p, null, null, 0, { ...newStep(p, "wait"), name: `${branch(p, pick).name}Low` });
    expect(swapProblem(p, branch(p, pick), "pickBySide")).toBeNull();
    expect(swapProblem(taken, branch(taken, pick), "pickBySide")).toMatch(/already used/);
    expect(validateStepName(taken, pick, branch(taken, pick).name)).toBeNull(); // fine as it is
  });
});

it("chooseSide sets a side, and null leaves it to the sim again", () => {
  const { p, pick } = tipped(), up = chooseSide(p, pick, "a");
  expect(simulate(up).chosen.get(pick)).toBe("a");
  expect(branch(chooseSide(up, pick, null), pick)).toEqual(branch(p, pick));
});

it("ghosted is the branch around the selection, or every branch on show", () => {
  let { p, pick } = tipped(), up: string, down: string;
  [p, up] = add(p, "pickBySide", () => {}, pick, "a");
  [p, down] = add(p, "pickBySide", () => {}, pick, "b"); // the side the run takes
  const at = (id?: string) => ghosted(p, simulate(p), id ? { kind: "step", id } : { kind: "none" }).map(b => b.id);
  expect(at()).toEqual([pick, down]);
  expect(at(branch(p, pick).branches.b[0]!.id)).toEqual([pick]);
  expect(at(up)).toEqual([up]);
});

describe("the selection", () => {
  const { p, pick } = tipped(), [up, down] = [branch(p, pick).branches.a[0]!.id, branch(p, pick).branches.b[0]!.id];
  const sel = (id: string) => ({ kind: "step", id }) as const, see = (q: Project, id: string) => visibleSel(q, simulate(q), sel(id));

  it("moves to the branch when its step is on the side that isn't shown", () => {
    expect(see(p, down)).toEqual(sel(down));
    expect(see(p, up)).toEqual(sel(pick));
    expect(see(force(p, pick, "a"), up)).toEqual(sel(up));
  });
  it("moves out as far as it must when branches are nested", () => {
    let q = p, inner: string, deep: string;
    [q, inner] = add(q, "pickBySide", () => {}, pick, "a");
    [q, deep] = add(q, "wait", () => {}, inner, "a"); // the robot is at high y
    expect(see(q, deep)).toEqual(sel(pick));
    expect(see(force(q, pick, "a"), deep)).toEqual(sel(inner));
  });
  it("goes with a deleted branch, and stays on a step that moved out of it", () => {
    expect(see(removeStep(p, pick), down)).toEqual({ kind: "none" });
    expect(see(moveStep(p, pick, null, null, 0), up)).toEqual(sel(up)); // now it branches before the tip, so Up runs
    expect(see(moveStep(p, up, null, null, 0), up)).toEqual(sel(up));
  });
  it("focusBranch is the nearest branch around it", () => {
    const q = nested(), at = (name: string) => { let id = ""; JSON.stringify(q.steps, (_, v) => { if (v?.name === name) id = v.id; return v; }); return focusBranch(q, sel(id))?.name; };
    expect([at("hive"), at("hiveDownWait"), at("tripDrive"), at("lowWait")]).toEqual(["hive", "hive", undefined, "side"]);
  });
});
