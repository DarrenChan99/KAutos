import { insertStep, newProject, newStep } from "../src/model/project";
import type { Pose, Project, Step, StepKind } from "../src/model/types";
import { crashes, touching } from "../src/sim/crash";
import { simulate } from "../src/sim/simulate";
import { problems, survey, runProblems, type Problem } from "../src/ui/problems";
import { startPresets } from "../src/ui/start";
import { flowerTrip, shootOnly, tipOnce } from "./fixtures/projects";

const add = (p: Project, kind: StepKind, params: object = {}): Project => {
  const s = newStep(p, kind);
  Object.assign(s.params, params);
  return insertStep(p, null, null, 999, s);
};
const drive = (p: Project, ...points: [number, number, number][]) => add(p, "drive", { waypoints: points.map(([x, y, deg]) => ({ x, y, deg })) });
const ids = (p: Project, x: number, y: number, deg = 0) => touching(p, { x, y, deg }).map(o => o.id);
const list = (p: Project) => problems(p, simulate(p), { state: "checking" });
const keys = (found: Problem[]) => found.map(q => q.key.replace(/^.*?:/, ""));
const from = (p: Project, start: Pose): Project => ({ ...p, start });
const T = newProject("T");

describe("touching", () => {
  it("is clear at every saved pose", () => { for (const q of T.poses.filter(o => !o.name.endsWith("ZERO_POSITION"))) expect([q.name, ids(T, q.x, q.y, q.deg).filter(id => id !== "midline")]).toEqual([q.name, []]); });
  it("a wall, by any corner", () => {
    expect(ids(T, 252.5, 2900)).toEqual([]);
    expect(ids(T, 245, 2900)).toEqual(["wall"]);
    expect(ids(T, 245, 2900, 90)).toEqual([]); // sideways it is narrower
    expect(ids(T, 280, 2900, 35)).toEqual(["wall"]); // turned, a corner sticks out
  });
  it("a HIVE leg, but not the room between the legs", () => {
    expect(ids(T, 1250, 1800)).toEqual(["leg0"]);
    expect(ids(T, 1000, 1800, 90)).toEqual([]);
    expect(ids(T, 1600, 1800, 90)).toEqual([]);
  });
  it("the whole HIVE when the robot is too tall to go under", () => {
    const tall = { ...T, robot: { ...T.robot, height: 777 } };
    expect(ids(tall, 1600, 1800, 90)).toEqual(["hive"]);
    expect(ids(tall, 1000, 1800, 90)).toEqual([]);
  });
  it("a flower and the midline", () => {
    expect(ids(T, 1200, 300, 90)).toEqual(["flower1"]);
    expect(ids(T, 1700, 900)).toEqual(["midline"]);
    expect(ids(T, 1540, 900)).toEqual([]);
  });
});

describe("crashes", () => {
  it("none on a clean auto, nor for pushing into a flower and backing off", () => {
    for (const p of [shootOnly(), flowerTrip()]) expect(crashes(p, simulate(p))).toEqual([]);
  });
  it("nor for a robot of another size, or one that comes in crooked", () => {
    for (const length of [400, 504, 560]) for (const deg of [70, 80, 90, 100, 110]) {
      const base = { ...T, start: { x: 900, y: 900, deg: 90 }, robot: { ...T.robot, length } }, p = add(base, "flower", { flower: 1, intakePose: { x: 1209, y: 560, deg } });
      expect([length, deg, crashes(p, simulate(p)).filter(c => c.stepId !== null && c.into.id === "flower1")]).toEqual([length, deg, []]);
    }
  });
  it("but swiping its own flower from the side is one", () => {
    const p = add({ ...T, start: { x: 800, y: 260, deg: 90 } }, "flower", { flower: 1, intakePose: { x: 1209, y: 300, deg: 90 } });
    expect(crashes(p, simulate(p)).map(c => c.into.id)).toContain("flower1");
  });
  it("the straight way from the garden to the park clips flower 2", () => {
    const p = tipOnce();
    expect(crashes(p, simulate(p)).map(c => [c.stepId, c.into.id])).toEqual([[null, "flower2"]]);
  });
  it("so does turning right where the robot left a flower, but not backing straight out first", () => {
    const after = (...points: [number, number, number][]) => { const p = drive(add({ ...T, start: { x: 700, y: 2372, deg: 0 } }, "flower", { flower: 2 }), ...points); return crashes(p, simulate(p)).filter(c => c.stepId === p.steps[1]!.id).map(c => c.into.id); };
    expect(after([800, 2600, 90])).toEqual(["flower2"]);
    expect(after([500, 2372, 0], [800, 2372, 0])).toEqual([]);
  });
  it("names the step, the thing and the first moment, once", () => {
    const p = drive(T, [800, 1800, 0], [1250, 1800, 0]), sim = simulate(p), [c, ...rest] = crashes(p, sim).filter(x => x.into.id === "leg0");
    expect(c!.stepId).toBe(p.steps[0]!.id);
    expect(rest).toEqual([]);
    const at = sim.frames.findIndex(f => touching(p, { x: f.x, y: f.y, deg: f.deg }).some(o => o.id === "leg0"));
    expect(c!.t).toBe(sim.frames[at]!.t);
  });
  it("a corner may brush the wall in a turn, but the robot can't stop or drive on into it", () => {
    expect(crashes(drive(T, [787, 2800, 180]), simulate(drive(T, [787, 2800, 180])))).toEqual([]);
    for (const p of [drive(T, [200, 2800, 0]), drive(T, [787, 3500, 0]), drive(T, [787, 2800, 0], [100, 2800, 90])]) expect(crashes(p, simulate(p)).map(c => c.into.id)).toEqual(expect.arrayContaining(["wall"]));
  });
  it("a flower counts again for a drive that comes back to it", () => {
    let p = add(T, "flower", { flower: 1 });
    p = drive(p, [1200, 900, 90], [1200, 250, 90]);
    expect(crashes(p, simulate(p)).filter(c => c.stepId === p.steps[1]!.id).map(c => [c.stepId === p.steps[1]!.id, c.into.id])).toEqual([[true, "flower1"]]);
  });
  it("what the start pose already touches is not the first drive's doing", () => {
    const p = drive(from(T, { x: 1250, y: 1800, deg: 0 }), [800, 1800, 0]);
    expect(crashes(p, simulate(p))).toEqual([]);
  });
  it("the force park", () => {
    const p = drive(T, [900, 3000, 0], [1750, 2700, 90], [1750, 1800, 90]), hit = crashes({ ...p, robot: { ...p.robot, width: 200, length: 200 } }, simulate({ ...p, robot: { ...p.robot, width: 200, length: 200 } }));
    expect(hit.some(c => c.stepId === null && c.into.id === "leg0")).toBe(true);
  });
});

describe("what is said", () => {
  it("a leg, a wall and a flower are errors; the midline is a warning", () => {
    const p = drive(T, [800, 1800, 0], [1250, 1800, 0]), [q] = list(p).filter(x => x.key.endsWith("hit-leg0"));
    expect(q).toMatchObject({ severity: "error", title: '"drive1" hits a HIVE leg', stepId: p.steps[0]!.id });
    expect(q!.detail).toMatch(/^At \d+\.\d s, with the robot at \d+, \d+\. Move its path away$/);
    expect(list(drive(T, [200, 2600, 45])).find(x => x.key.endsWith("hit-wall"))).toMatchObject({ severity: "error", title: '"drive1" hits a wall' });
    expect(list(drive(T, [1000, 900, 90], [1200, 250, 90])).find(x => x.key.endsWith("hit-flower1"))).toMatchObject({ severity: "error", title: '"drive1" hits Flower 1' });
    expect(list(drive(T, [1000, 900, 0], [1900, 800, 0])).find(x => x.key.endsWith("hit-midline"))).toMatchObject({ severity: "warning", title: '"drive1" crosses the midline' });
  });
  it("the force park has no step to go to, but a time", () => {
    const small = { ...T, robot: { ...T.robot, width: 200, length: 200 } }, p = drive(small, [900, 3000, 0], [1750, 2700, 90], [1750, 1800, 90]);
    const q = list(p).find(x => x.key === "park:hit-leg0")!;
    expect(q).toMatchObject({ severity: "warning", title: "The force park hits a HIVE leg" });
    expect(q.stepId).toBeUndefined();
    expect(q.t).toBeGreaterThanOrEqual(27300);
  });
  it("a side the plan doesn't take is checked too", () => {
    let p = add(T, "look");
    const pick = newStep(p, "pickByHive");
    p = insertStep(p, null, null, 999, pick);
    for (const side of ["a", "b"] as const) {
      const s = newStep(p, "drive") as Extract<Step, { kind: "drive" }>;
      s.params.waypoints = side === "a" ? [{ x: 800, y: 2900, deg: 0 }] : [{ x: 800, y: 1800, deg: 0 }, { x: 1250, y: 1800, deg: 0 }];
      p = insertStep(p, pick.id, side, 0, s);
    }
    p = { ...p, steps: [...add(T, "shoot", { target: "A" }).steps, ...p.steps] };
    const run = survey(p);
    let r = run.next();
    while (!r.done) r = run.next();
    expect(r.value.problems.some(q => q.key.endsWith("hit-leg0"))).toBe(true);
  });
});

describe("the start pose", () => {
  const said = (start: Pose, p = T) => keys(list(from(p, start)).filter(q => q.at));
  it("the usual one is fine", () => expect(list(T)).toEqual([]));
  it("must be near a wall, on its own side, out of the loading zone and clear of everything", () => {
    expect(said({ x: 900, y: 2700, deg: 0 })).toEqual(["wall"]);
    expect(said({ x: 1700, y: 3417.5, deg: 0 })).toEqual(["side"]);
    expect(said({ x: 260, y: 900, deg: 0 })).toEqual(["loading"]);
    expect(said({ x: 220, y: 3000, deg: 0 })).toEqual(["hit-wall"]);
    expect(said({ x: 1200, y: 260, deg: 90 })).toEqual(["hit-flower1"]);
    expect(said({ x: 1250, y: 1800, deg: 0 })).toContain("hit-leg0");
  });
  it("none for the spots a new auto offers, whichever way the robot faces", () => {
    for (const deg of [0, 90, 180, -90]) for (const { label, pose } of startPresets(T.field, T.robot, deg)) expect([label, deg, said(pose)]).toEqual([label, deg, []]);
  });
  it("nothing is said of a robot that isn't on the field yet", () => {
    const p: Project = { ...from(T, { x: 1250, y: 1800, deg: 0 }), unplaced: true };
    expect(list(p).filter(q => q.at || /hit-/.test(q.key))).toEqual([]);
  });
  it("counts the robot with its intakes raised", () => {
    expect(said({ x: 787, y: 3417.5, deg: 0 }, { ...T, robot: { ...T.robot, stowedLength: 470 } })).toEqual(["size"]);
    expect(said({ x: 787, y: 3417.5, deg: 0 }, { ...T, robot: { ...T.robot, height: 460 } })).toEqual(["size"]);
  });
  it("is said once, and points at the start", () => {
    const [q, ...rest] = list(from(T, { x: 900, y: 2700, deg: 0 }));
    expect(rest).toEqual([]);
    expect(q).toMatchObject({ severity: "warning", title: "The start pose isn't against a wall", at: "start" });
    expect(runProblems(from(T, { x: 900, y: 2700, deg: 0 }), simulate(T))).toEqual([]);
  });
});
