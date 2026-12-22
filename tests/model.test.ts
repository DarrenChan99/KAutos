import { INTAKE_MS, newProject, newStep, newStepAt, newStepsAt, updateStep, validateStepName, validatePoseName, insertStep, removeStep, moveStep, findStep } from "../src/model/project";
import { resolveDeps, findCycles } from "../src/model/deps";
import { History } from "../src/model/history";
import type { Project, Step, StepKind } from "../src/model/types";
import { simulate } from "../src/sim/simulate";

const wait = (id: string, after: Step["after"]): Step => ({ id, name: id, kind: "wait", after, params: { ms: 1 } });

test("newStep names", () => {
  let p = newProject();
  const d1 = newStep(p, "drive");
  expect(d1.name).toBe("drive1");
  expect(newStep(p, "shoot").name).toBe("shoot1");
  p = insertStep(p, null, null, 0, d1);
  const d2 = newStep(p, "drive");
  expect(d2.name).toBe("drive2");
  expect([d1.color, d2.color]).toEqual(["#C7B8FF", "#5FE0CF"]);
});

test("newProject deep-copies defaults", () => {
  const a = newProject(), b = newProject();
  expect(a.field).not.toBe(b.field);
  expect(a.poses[0]).not.toBe(b.poses[0]);
});

test("validateStepName", () => {
  let p = newProject();
  const s = newStep(p, "shoot");
  p = insertStep(p, null, null, 0, s);
  const o = newStep(p, "wait");
  p = insertStep(p, null, null, 1, o);
  for (const n of ["intake", "auto", "class", "Drive", "2x", o.name]) expect(validateStepName(p, s.id, n)).not.toBeNull();
  expect(validateStepName(p, s.id, "trip1GoToGarden")).toBeNull();
  expect(validateStepName(p, s.id, s.name)).toBeNull();
});

test("resolveDeps", () => {
  const m = resolveDeps([
    wait("a", { mode: "prev" }), wait("b", { mode: "prev" }), wait("c", { mode: "withPrev" }),
    wait("d", { mode: "custom", ids: ["a", "missing"] }), wait("e", { mode: "none" }),
  ]);
  expect(Object.fromEntries(m)).toEqual({ a: [], b: ["a"], c: ["a"], d: ["a"], e: [] });
});

test("withPrev edge cases", () => {
  expect(resolveDeps([wait("a", { mode: "withPrev" })]).get("a")).toEqual([]);
  expect(resolveDeps([wait("a", { mode: "none" }), wait("b", { mode: "withPrev" })]).get("b")).toEqual([]);
});

test("findCycles", () => {
  const c = findCycles([wait("x", { mode: "custom", ids: ["y"] }), wait("y", { mode: "custom", ids: ["x"] }), wait("z", { mode: "prev" })]);
  expect([...c].sort()).toEqual(["x", "y"]);
});

test("removeStep cleans references", () => {
  let p = newProject();
  const a = wait("a", { mode: "prev" });
  const d = wait("d", { mode: "custom", ids: ["a"] });
  const i: Step = { id: "i", name: "i", kind: "intake", after: { mode: "prev" }, params: { side: "back", stopAfter: "a" } };
  const sec: Step = { id: "sec", name: "sec", kind: "section", after: { mode: "prev" }, params: {}, children: [wait("k", { mode: "prev" })] };
  p = { ...p, steps: [a, d, i, sec] };
  const q = removeStep(p, "a");
  expect(q.steps.find(s => s.id === "d")!.after).toEqual({ mode: "none" });
  expect((q.steps.find(s => s.id === "i") as any).params.stopAfter).toBeUndefined();
  const r = removeStep(q, "sec");
  expect(findStep(r, "k")).toBeNull();
});

test("insertStep / moveStep into branches", () => {
  let p = newProject();
  const h: Step = { id: "h", name: "h", kind: "pickByHive", after: { mode: "prev" }, params: { cell: "A" }, branches: { a: [], b: [] } };
  p = insertStep(p, null, null, 0, h);
  p = insertStep(p, "h", "b", 0, wait("w", { mode: "prev" }));
  expect(findStep(p, "w")!.list.map(s => s.id)).toEqual(["w"]);
  expect(findStep(p, "w")!.parent!.id).toBe("h");
  p = insertStep(p, null, null, 1, wait("v", { mode: "prev" }));
  p = moveStep(p, "v", "h", "a", 0);
  expect((findStep(p, "v")!.parent as any).branches.a[0].id).toBe("v");
  expect(p.steps.map(s => s.id)).toEqual(["h"]);
});

test("History", () => {
  const h = new History(1);
  h.push(2); h.push(3);
  h.undo();
  expect(h.undo()).toBe(1);
  expect(h.redo()).toBe(2);
  h.push(9);
  expect(h.canRedo).toBe(false);
  const c = new History(0, 100);
  for (let i = 1; i <= 150; i++) c.push(i);
  let n = 0; while (c.canUndo) { c.undo(); n++; }
  expect(n).toBe(99); // 100 states kept
  expect(c.current).toBe(51);
});

test("validateStepName is project-wide unique", () => {
  let p = newProject();
  const sec: Step = { id: "sec", name: "sec", kind: "section", after: { mode: "prev" }, params: {}, children: [wait("k", { mode: "prev" })] };
  p = insertStep(p, null, null, 0, sec);
  p = insertStep(p, null, null, 1, wait("top", { mode: "prev" }));
  expect(validateStepName(p, "top", "k")).not.toBeNull();
  expect(validateStepName(p, "k", "top")).not.toBeNull();
  expect(validateStepName(p, "k", "k")).toBeNull();
});

test("moveStep across lists drops cross-list references", () => {
  const a = wait("a", { mode: "prev" });
  const m: Step = { id: "m", name: "m", kind: "intake", after: { mode: "custom", ids: ["a", "b"] }, params: { side: "back", stopAfter: "a" } };
  const b = wait("b", { mode: "prev" });
  const ref: Step = { id: "ref", name: "ref", kind: "intake", after: { mode: "custom", ids: ["m", "b"] }, params: { side: "back", stopAfter: "m" } };
  const sec: Step = { id: "sec", name: "sec", kind: "section", after: { mode: "prev" }, params: {}, children: [] };
  let p = { ...newProject(), steps: [a, b, m, ref, sec] };
  const q = moveStep(p, "m", "sec", null, 0);
  const moved = findStep(q, "m")!.step as any;
  expect(moved.after).toEqual({ mode: "none" });            // (a)
  expect(moved.params.stopAfter).toBeUndefined();           // (b)
  const r = findStep(q, "ref")!.step as any;                // (c)
  expect(r.after).toEqual({ mode: "custom", ids: ["b"] });
  expect(r.params.stopAfter).toBeUndefined();
  // same-list move keeps everything
  const s = moveStep(p, "m", null, null, 0);
  expect((findStep(s, "m")!.step as any).after).toEqual({ mode: "custom", ids: ["a", "b"] });
});

describe("intakes always end", () => {
  type Intake = Extract<Step, { kind: "intake" }>;
  const add = (p: Project, kind: StepKind, index = p.steps.length) => insertStep(p, null, null, index, newStepAt(p, null, null, index, kind));
  const intakeOf = (p: Project) => p.steps.find((s): s is Intake => s.kind === "intake")!;
  const span = (p: Project, kind: StepKind) => simulate(p).spans.get(p.steps.find(s => s.kind === kind)!.id)!;
  const driven = (): Project => {
    const p = add(add(add(newProject(), "drive"), "intake"), "shoot");
    return updateStep(p, p.steps[0]!.id, s => s.kind === "drive" ? { ...s, params: { ...s.params, waypoints: [{ x: 700, y: 2600, deg: 0 }] } } : s);
  };

  test("beside the drive before it", () => {
    const p = driven(), drive = span(p, "drive");
    expect(drive.end).toBeGreaterThan(0);
    expect(span(p, "intake")).toMatchObject({ start: drive.start, end: drive.end });
    expect(span(p, "shoot").start).toBeGreaterThanOrEqual(drive.end!);
    expect(simulate(p).mainDoneT).not.toBeNull();
  });
  test("after a fixed time anywhere else, or once its drive is deleted or left behind", () => {
    const start = driven(), drive = start.steps[0]!.id;
    let moved = add(start, "section");
    moved = moveStep(moved, drive, moved.steps.at(-1)!.id, null, 0);
    for (const p of [add(add(newProject(), "intake"), "shoot"), removeStep(start, drive), moved]) {
      expect(intakeOf(p).params).toMatchObject({ timeMs: INTAKE_MS });
      expect(simulate(p).mainDoneT).not.toBeNull();
    }
  });
  test("when reordering would make the drive wait for the intake", () => {
    const start = driven(), p = moveStep(start, start.steps[1]!.id, null, null, 0);
    expect(p.steps.map(s => s.kind)).toEqual(["intake", "drive", "shoot"]);
    expect(simulate(p).mainDoneT).not.toBeNull();
  });
});

test("validateStepName rejects names that clash with generated Java names", () => {
  let p = newProject();
  const intake: Step = { id: "in", name: "grab", kind: "intake", after: { mode: "prev" }, params: { side: "back", stopAfter: "w" } };
  const pick: Step = { id: "pk", name: "pick", kind: "pickByHive", after: { mode: "prev" }, params: { cell: "A" }, branches: { a: [], b: [] } };
  const side: Step = { id: "sd", name: "side", kind: "pickBySide", after: { mode: "prev" }, params: {}, branches: { a: [], b: [] } };
  for (const s of [wait("w", { mode: "prev" }), intake, pick, side]) p = insertStep(p, null, null, 99, s);
  // a new name equal to a generated one
  for (const n of ["grabStop", "pickUp", "pickDown", "sideLow", "sideHigh"]) expect(validateStepName(p, "w", n)).not.toBeNull();
  expect(validateStepName(p, "w", "pickLow")).toBeNull(); // pickByHive generates Up/Down only
  // renaming an intake / pick so its generated names hit an existing step
  expect(validateStepName(p, "in", "w")).not.toBeNull();          // plain clash
  p = insertStep(p, null, null, 99, wait("tripStop", { mode: "none" }));
  p = insertStep(p, null, null, 99, wait("tripUp", { mode: "none" }));
  expect(validateStepName(p, "in", "trip")).not.toBeNull();       // grab → trip makes tripStop
  expect(validateStepName(p, "pk", "trip")).not.toBeNull();       // pick → trip makes tripUp / buildTripUp
  expect(validateStepName(p, "sd", "trip")).toBeNull();           // tripLow / tripHigh are free
});

test("generated and template names are reserved", () => {
  const p = newProject(), s = newStep(p, "wait");
  for (const n of ["loopTimer", "loopMs", "timeToPark", "ballDetector", "imuModule", "odoExecutorService"]) expect(validateStepName(p, s.id, n)).not.toBeNull();
});

test("validatePoseName rejects template fields", () => {
  for (const n of ["AUTO_LENGTH_MS", "USE_LIMELIGHT", "FORCE_PARK_MS_LEFT", "ROBOT_START_POS", "PARK_POSITION"]) expect(validatePoseName(n)).not.toBeNull();
  expect(validatePoseName("GARDEN_POS")).toBeNull();
});

test("a HIVE branch from the menu brings a Look, unless one at that Cell is just before it", () => {
  const p = newProject(), kinds = (q: Project, index: number) => newStepsAt(q, null, null, index, "pickByHive").map(s => s.kind);
  expect(kinds(p, 0)).toEqual(["look", "pickByHive"]);
  const look = (cell: "A" | "B") => insertStep(p, null, null, 0, { ...newStep(p, "look"), params: { cell } } as Step);
  expect(kinds(look("A"), 1)).toEqual(["pickByHive"]);
  expect(kinds(look("A"), 0)).toEqual(["look", "pickByHive"]);
  expect(kinds(look("B"), 1)).toEqual(["look", "pickByHive"]);
});
