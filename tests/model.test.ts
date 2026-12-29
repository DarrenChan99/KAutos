import { addsLoop, INTAKE_MS, repair, newProject, newStep, newStepAt, newStepsAt, updateStep, validateProjectName, validateStepName, validatePoseName, insertStep, removeStep, moveStep, findStep } from "../src/model/project";
import { neighbours, resolveDeps, findCycles } from "../src/model/deps";
import { Draft, History } from "../src/model/history";
import type { After, Project, Step, StepKind } from "../src/model/types";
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

describe("Draft", () => {
  type Auto = { points: number[]; savedAt?: number };
  const add = (n: number) => (p: Auto): Auto => ({ points: [...p.points, n] });
  const make = () => new Draft<Auto>({ points: [] }, (a, b) => String(a.points) === String(b.points));
  /** Every state undo passes through, latest first. */
  const past = (d: Draft<Auto>) => { const out = [d.shown.points]; while (d.canUndo) { d.undo(); out.push(d.shown.points); } return out; };

  it("live changes then a commit are one entry", () => {
    const d = make();
    d.live(add(1)); d.live(add(2));
    expect([d.shown.points, d.isLive]).toEqual([[1, 2], true]);
    d.commit(); d.commit();
    expect(d.isLive).toBe(false);
    expect(past(d)).toEqual([[1, 2], []]);
  });
  it("a push commits a pending live change as its own entry", () => {
    const d = make();
    d.live(add(1)); d.push(add(2));
    expect(past(d)).toEqual([[1, 2], [1], []]);
  });
  it("what changes nothing adds no entry", () => {
    const d = make(), first = d.shown;
    d.live(p => ({ ...p, savedAt: 1 })); d.commit(); d.push(p => ({ ...p, savedAt: 2 }));
    expect(d.shown).toBe(first);
    expect(d.canUndo).toBe(false);
  });
  it("discard drops only the live change and returns it", () => {
    const d = make();
    d.push(add(1)); d.live(add(2));
    expect(d.discard()?.points).toEqual([1, 2]);
    expect([d.shown.points, d.discard()]).toEqual([[1], null]);
    expect(past(d)).toEqual([[1], []]);
  });
  it("undo in a draw session takes the whole session, and redo brings it back", () => {
    const d = make();
    d.push(add(1)); d.live(add(2)); d.live(add(3));
    d.undo();
    expect([d.shown.points, d.isLive]).toEqual([[1], false]);
    d.redo();
    expect(d.shown.points).toEqual([1, 2, 3]);
  });
  it("redo in a draw session keeps the session: what was undone before it is gone", () => {
    const d = make();
    d.push(add(1)); d.undo(); d.live(add(2)); d.redo();
    expect([d.shown.points, d.canRedo]).toEqual([[2], false]);
  });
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
  expect(r.after).toEqual({ mode: "custom", ids: ["a", "b"] }); // what m waited for, not m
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
  const set = (p: Project, params: Partial<Intake["params"]>) => updateStep(p, intakeOf(p).id, s => ({ ...s, params: { side: "back", ...params } } as Step));
  test("when an edit takes its ending away, or names a step that never ends before it", () => {
    const start = driven(), [, intake, shoot] = start.steps;
    const waiting = updateStep(start, shoot!.id, s => ({ ...s, after: { mode: "custom", ids: [intake!.id] } }));
    const inLoop: Step[] = [wait("x", { mode: "custom", ids: ["y"] }), wait("y", { mode: "custom", ids: ["x"] })];
    for (const p of [set(start, {}), set(start, { stopAfter: "gone" }), set(start, { stopAfter: intake!.id }), set(waiting, { stopAfter: shoot!.id }),
      set({ ...start, steps: [...start.steps, ...inLoop] }, { stopAfter: "x" })]) {
      expect(intakeOf(p).params).toEqual({ side: "back", timeMs: INTAKE_MS });
    }
    expect(intakeOf(set(start, { timeMs: 700 })).params).toEqual({ side: "back", timeMs: 700 });
    const other = updateStep(start, shoot!.id, s => ({ ...s, after: { mode: "none" } }));
    expect(intakeOf(set(other, { stopAfter: shoot!.id })).params).toEqual({ side: "back", stopAfter: shoot!.id });
  });
  describe("by the clock when the step that stops them is over before they start", () => {
    const top = { owner: null, branch: null } as const;
    const w = (id: string, after: Step["after"] = { mode: "prev" }): Step => ({ ...wait(id, after), params: { ms: 100 } } as Step);
    const grab = (after: Step["after"], params = {}): Step => ({ id: "g", name: "g", kind: "intake", after, params: { side: "back", stopAfter: "d", ...params } });
    const of = (...steps: Step[]): Project => ({ ...newProject(), steps });
    const timed = (p: Project) => { expect(intakeOf(p).params).toEqual({ side: "back", timeMs: INTAKE_MS }); expect(simulate(p).spans.get("g")!.end).not.toBeNull(); };
    const beside = of(w("d"), grab({ mode: "withPrev" })), overlapping = of(w("d"), w("b", { mode: "none" }), grab({ mode: "prev" }));
    test("edited", () => timed(updateStep(beside, "g", s => ({ ...s, after: { mode: "prev" } }))));
    test("edited, through another step", () => timed(updateStep(overlapping, "b", s => ({ ...s, after: { mode: "prev" } }))));
    test("a step inserted between", () => timed(insertStep(beside, top.owner, top.branch, 1, w("n"))));
    test("a step between removed", () => timed(removeStep(overlapping, "b")));
    test("a step between moved away", () => timed(moveStep(overlapping, "b", top.owner, top.branch, 2)));
    test("opened", () => timed(repair(of(w("d"), grab({ mode: "prev" })))));
    test("with a time of its own, which it keeps", () => {
      const p = of(w("d"), grab({ mode: "prev" }, { timeMs: 700 }));
      expect(simulate(p).spans.get("g")).toMatchObject({ start: 100, end: 100 }); // stopped as it starts
      expect(intakeOf(repair(p)).params).toEqual({ side: "back", timeMs: 700 });
    });
    test("but not while they overlap", () => {
      for (const p of [repair(beside), repair(overlapping)]) expect(intakeOf(p).params).toEqual({ side: "back", stopAfter: "d" });
    });
  });
  test("when a saved auto with an endless one is opened", () => {
    const p = driven(), endless = { ...p, steps: p.steps.map(s => s.kind === "intake" ? { ...s, params: { side: "back" as const } } : s) };
    expect(simulate(endless).mainDoneT).toBeNull();
    expect(simulate(repair(endless)).mainDoneT).not.toBeNull();
  });
});

describe("addsLoop", () => {
  const custom = (...ids: string[]) => ({ mode: "custom" as const, ids });
  const grab: Step = { id: "g", name: "g", kind: "intake", after: { mode: "none" }, params: { side: "back", stopAfter: "a" } };
  const list = [wait("a", { mode: "none" }), wait("b", { mode: "prev" }), wait("c", { mode: "withPrev" }), grab];
  const after = (id: string, a: Step["after"]) => ({ ...list.find(s => s.id === id)!, after: a });
  test("waiting for a step that waits for this one, straight or through others", () => {
    expect(addsLoop(list, after("a", custom("b")))).toBe(true);
    expect(addsLoop(list, after("a", custom("c")))).toBe(true);
    expect(addsLoop(list, after("b", custom("a")))).toBe(false);
  });
  test("a follower that starts with this step would wait for itself", () => {
    expect(addsLoop(list, after("b", custom("c")))).toBe(true);
  });
  test("waiting for an intake that runs until this step", () => {
    expect(addsLoop(list, after("a", custom("g")))).toBe(true);
    expect(addsLoop(list, after("b", custom("g")))).toBe(false);
  });
});

test("repair fills in numbers an older auto lacks and keeps the rest", () => {
  const p = newProject(), { hiveLookMaxMm: _, ...old } = p.robot;
  const q = repair({ ...p, robot: { ...old, vMax: 1800, aMax: null } as unknown as Project["robot"], field: { ...p.field, size: 3500 } });
  expect(q.robot).toEqual({ ...p.robot, vMax: 1800 });
  expect(q.robot.hiveLookMaxMm).toBe(1350);
  expect(q.field).toEqual({ ...p.field, size: 3500 });
});

test("a name a step could generate is taken, whichever comes first", () => {
  let p = newProject();
  p = insertStep(p, null, null, 0, { ...newStep(p, "intake"), name: "grab" });
  const w = newStep(p, "wait");
  p = insertStep(p, null, null, 1, w);
  expect(validateStepName(p, w.id, "grabStop")).not.toBeNull(); // grab may be given a step to stop with later
  p = updateStep(p, w.id, s => ({ ...s, name: "intake1Stop" }));
  expect(newStep(p, "intake").name).toBe("intake2");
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

it("neighbours are what a step waits for and what waits for it", () => {
  const step = (id: string, after: Step["after"]): Step => ({ ...newStep(newProject(), "wait"), id, after });
  const list = [step("a", { mode: "prev" }), step("b", { mode: "prev" }), step("c", { mode: "withPrev" }), step("d", { mode: "custom", ids: ["a", "c"] })];
  const of = (id: string) => { const { waits, starts } = neighbours(list, id); return [waits, starts].map(l => l.map(s => s.id).join("")); };
  expect([of("a"), of("c"), of("d")]).toEqual([["", "bcd"], ["a", "d"], ["ac", ""]]);
});

it("an auto can't have the name of a class its Java uses", () => {
  for (const name of ["DriveTrain", "Cell", "PickBySideAction", "Math"]) expect(validateProjectName(name)).toBe(`"${name}" is a class the Java uses. Choose another name`);
  for (const name of ["TwoTips", "Red", "Auto"]) expect(validateProjectName(name)).toBeNull();
});

describe("what waited for a step that goes", () => {
  const list = (...steps: [id: string, after: After][]): Project => steps.reduce((p, [id, after]) => insertStep(p, null, null, 99, { ...newStep(p, "wait"), id, name: id, after }), newProject());
  const custom = (...ids: string[]): After => ({ mode: "custom", ids }), prev: After = { mode: "prev" }, withPrev: After = { mode: "withPrev" };
  const deps = (p: Project) => Object.fromEntries(resolveDeps(p.steps));
  test("waits for what that one waited for", () => {
    const p = list(["shot", prev], ["garden", custom("shot")], ["back", custom("garden")], ["look", custom("back")]);
    expect(deps(removeStep(p, "garden"))).toEqual({ shot: [], back: ["shot"], look: ["back"] });
    expect(deps(removeStep(p, "back"))).toEqual({ shot: [], garden: ["shot"], look: ["garden"] });
    expect(deps(removeStep(removeStep(p, "garden"), "back"))).toEqual({ shot: [], look: ["shot"] });
    expect(removeStep(p, "shot").steps[0]!.after).toEqual({ mode: "none" }); // it waited for nothing
  });
  test("keeps the others it waits for, each once", () => {
    const p = list(["a", prev], ["b", custom("a")], ["c", custom("a")], ["d", custom("a", "b", "c")]);
    expect(deps(removeStep(p, "b")).d).toEqual(["a", "c"]);
  });
  test("never waits for itself", () => expect(deps(removeStep(list(["a", custom("b")], ["b", custom("a")]), "a"))).toEqual({ b: [] }));
  test("a step beside it doesn't start with the one before", () => {
    expect(deps(removeStep(list(["shot", prev], ["drive", prev], ["intake", withPrev], ["raise", withPrev]), "drive"))).toEqual({ shot: [], intake: ["shot"], raise: ["shot"] });
    expect(deps(removeStep(list(["x", prev], ["shot", prev], ["drive", custom("x")], ["intake", withPrev]), "drive")).intake).toEqual(["x"]);
  });
  test("the same when it moves to another list", () => {
    const p = insertStep(list(["shot", prev], ["garden", custom("shot")], ["back", custom("garden")]), null, null, 99, { ...newStep(newProject(), "section"), id: "trip", name: "trip" });
    expect(deps(moveStep(p, "garden", "trip", null, 0)).back).toEqual(["shot"]);
  });
});
