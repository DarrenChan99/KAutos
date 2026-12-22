import { addLook, findStep, insertStep, newProject, newStep, removeStep, updateStep, walk } from "../src/model/project";
import type { Branching, Project, Step, StepKind } from "../src/model/types";
import { LIMIT, neverRuns, optsOf, outcomes, PLAN, withMiss, type Cause } from "../src/sim/outcomes";
import { simulate } from "../src/sim/simulate";
import { entryAt, problems as merged, problemsIn, runProblems, safeExport, stillShown, survey, type Problem } from "../src/ui/problems";
import { branchAfterTip, flowerTrip, longWait, nested, shootOnly, tipOnce } from "./fixtures/projects";

type Side = "a" | "b" | null;
type To = [x: number, y: number, deg?: number][];
const add = (p: Project, kind: StepKind, params: object = {}, owner: string | null = null, side: Side = null, more: Partial<Step> = {}): [Project, string] => {
  const s = newStep(p, kind);
  Object.assign(s, more);
  Object.assign(s.params, params);
  return [insertStep(p, owner, side, 999, s), s.id];
};
const id = (p: Project, name: string): string => { let hit = ""; walk(p.steps, s => { if (s.name === name) hit = s.id; }); return hit; };
const params = (p: Project, name: string, v: object) => updateStep(p, id(p, name), s => ({ ...s, params: { ...s.params, ...v } }) as Step);
const robot = (p: Project, v: Partial<Project["robot"]>): Project => ({ ...p, robot: { ...p.robot, ...v } });
const to = (...points: To) => ({ waypoints: points.map(([x, y, deg = 0]) => ({ x, y, deg })) });
/** The camera can judge from anywhere. */
const clear = (p: Project) => robot(p, { hiveLookMaxMm: 5000 });

/** What the plan alone shows, at once. */
const problems = (p: Project) => { const sim = simulate(p); return merged(p, sim, safeExport(p, sim)); };
const found = (p: Project) => { const s = survey(p); for (;;) { const r = s.next(); if (r.done) return r.value; } };
/** What there is to show once every outcome is known. */
const all = (p: Project) => { const sim = simulate(p); return merged(p, sim, safeExport(p, sim), found(p).problems); };
const say = (list: Problem[]) => list.map(q => `${q.severity}: ${q.title}. ${q.detail}`);
const titles = (list: Problem[]) => list.map(q => q.title);

describe("one run", () => {
  it("clean auto has none", () => { expect(all(tipOnce())).toEqual([]); });
  it("cut", () => {
    const p = longWait();
    expect(problems(p)).toEqual([{
      key: expect.any(String), severity: "error", title: '"wait1" is still running at 27.3 s', detail: "Force park stops it there. Shorten the auto or end this step sooner",
      stepId: id(p, "wait1"), t: 27300, cause: PLAN,
    }]);
    expect(problems(params(p, "wait1", { ms: 27200 }))).toEqual([]);
  });
  it("cut names the step, not the groups around it or the intake that runs until it ends", () => {
    let [p, group] = add(shootOnly(), "section"), wait: string;
    [p, wait] = add(p, "wait", { ms: 30000 }, group);
    [p] = add(p, "intake", { stopAfter: wait }, group, null, { after: { mode: "withPrev" } });
    expect(titles(problems(p))).toEqual(['"wait1" is still running at 27.3 s']);
  });
  it("cycle", () => {
    const loops = problems(nested()).filter(q => q.severity === "error");
    expect(say(loops)).toEqual(["cycA", "cycB"].map(n => `error: "${n}" waits on itself. Its dependencies form a loop, so it never runs`));
  });
  it("wasted shot", () => {
    const p = params(shootOnly(), "shoot1", { target: "B" });
    expect(say(problems(p))).toEqual(['warning: "shoot1" shoots into the down Cell. 4 balls wasted at 2.0 s']);
    expect(problems(shootOnly())).toEqual([]);
  });
  it("timeout: a drive or a flower that gives up, at the time it did", () => {
    const [p] = add(newProject("T"), "drive", { ...to([800, 2000]), timeoutMs: 300 });
    expect(say(problems(p))).toEqual(['warning: "drive1" hit its timeout. It gave up at 0.3 s before reaching its last point']);
    expect(problems(params(p, "drive1", { timeoutMs: 3000 }))).toEqual([]);
    const [slow] = add(robot(newProject("T"), { vMax: 300 }), "flower"), [q] = problems(slow);
    expect(q!.detail).toBe("It gave up at 5.0 s before reaching its last point");
    expect(q!.t).toBeLessThan(simulate(slow).spans.get(id(slow, "flower1"))!.end!);
  });
  it("an empty shot is reported once until there are balls again", () => {
    let p = shootOnly();
    for (const kind of ["shoot", "shoot", "flower", "shoot", "shoot", "shoot"] as const) [p] = add(p, kind, kind === "shoot" ? { target: "A" } : {});
    const [first, ...rest] = problems(p);
    expect(first).toMatchObject({ title: '"shoot2" shoots with no balls', detail: "At 4.0 s the robot holds nothing", severity: "warning" });
    expect(titles(rest)).toEqual(['"shoot5" shoots with no balls']);
  });
  it("a look from too far away", () => {
    const [p] = add(newProject("T"), "look");
    expect(say(problems(p))).toEqual(['warning: "look1" is too far away to trust. At 1465 mm it may read a miss as a tip. Drive within 1350 mm first']);
    expect(problems(robot(p, { hiveLookMaxMm: 1470 }))).toEqual([]);
  });
  it("a HIVE branch with no look before it", () => {
    const p = clear(branchAfterTip()), bare = removeStep(p, id(p, "look1"));
    expect(problems(bare)).toMatchObject([{ title: '"pickByHive1" picks without looking at the HIVE', detail: "The robot assumes Cell A is up, so it always takes the Up side", fix: "look" }]);
    expect(problems(params(bare, "pickByHive1", { cell: "B" }))[0]!.detail).toBe("The robot assumes Cell A is up, so it always takes the Down side");
    expect(problems(p)).toEqual([]);
  });
  it("an intake that is stopped before it starts", () => {
    const make = (first: number) => {
      let p = newProject("T"), stop: string, late: string;
      [p, stop] = add(p, "wait", { ms: 500 });
      [p, late] = add(p, "wait", { ms: first }, null, null, { after: { mode: "none" } });
      [p] = add(p, "intake", { stopAfter: stop }, null, null, { after: { mode: "custom", ids: [late] } });
      return all(p); // it never runs either, which goes without saying
    };
    expect(say(make(2000))).toEqual(['warning: "intake1" is stopped before it starts. "wait1" ends at 0.5 s, too soon, so it collects nothing. Pick a later step to stop it']);
    expect(make(300)).toEqual([]);
  });
  it("an intake that finds no balls, where the robot has room for some", () => {
    let [p] = add(shootOnly(), "intake", { timeMs: 1000 });
    expect(say(problems(p))).toEqual(['warning: "intake1" collects no balls. There is room for 4, but it passes none from 2.0 s to 3.0 s']);
    [p] = add(newProject("Full"), "intake", { timeMs: 1000 });
    expect(problems(p)).toEqual([]);
  });
  it("a drive back to where it starts, which is over at once", () => {
    const { x, y } = newProject().start, loop = (...points: To) => add(newProject("T"), "drive", to(...points))[0];
    expect(say(problems(loop([800, 2800], [x, y])))).toEqual(['warning: "drive1" ends where it starts, so it doesn\'t move. It skips its 1235 mm path. Split it into two drives']);
    expect(problems(loop([800, 2800], [x, y - 200]))).toEqual([]);
    expect(problems(loop([800, 2800], [x, y, 90]))).toEqual([]); // it turns, so it drives
    expect(problems(loop([x + 60, y], [x, y]))).toEqual([]);     // a detour that is no loss
    expect(problems(params(loop([x, y - 300]), "drive1", { finalRadiusMm: 500 }))).toEqual([]); // near enough, as asked
  });
  it("one cause, one problem: not the intake of a drive that failed, or the shot after an intake that did", () => {
    const { x, y } = newProject().start;
    const make = (kind: "loop" | "late" | "empty") => {
      let [p, drive] = add(shootOnly(), "drive", kind === "loop" ? to([800, 2800], [x, y]) : { ...to([800, 2800]), ...(kind === "late" && { timeoutMs: 300 }) });
      [p] = add(p, "intake", { stopAfter: drive }, null, null, { after: { mode: "withPrev" } });
      [p] = add(p, "shoot", {}, null, null, { after: { mode: "custom", ids: [drive] } });
      return titles(problems(p));
    };
    expect(make("loop")).toEqual(['"drive1" ends where it starts, so it doesn\'t move']);
    expect(make("late")).toEqual(['"drive1" hit its timeout']);
    expect(make("empty")).toEqual(['"intake1" collects no balls']);
  });
});

describe("every outcome", () => {
  it("a problem only a miss reaches names the miss, and runs with it", () => {
    let p = clear(branchAfterTip());
    [p] = add(p, "flower");
    [p] = add(p, "shoot", { target: "B" }); // right after a tip
    const list = all(p), waste = list.find(q => q.title === '"shoot3" shoots into the down Cell')!;
    expect(waste.detail).toMatch(/^When shoot2 misses 1 ball: 4 balls wasted at \d+\.\d s$/);
    expect(simulate(p, optsOf(waste.cause!)).events).toContainEqual(expect.objectContaining({ type: "shot", stepId: waste.stepId, t: waste.t, wasted: 4 }));
    expect(titles(problems(p))).not.toContain(waste.title);
  });
  it("one entry per step and rule, as it happens in the plan where it does", () => {
    const looks = all(branchAfterTip()).filter(q => q.title.includes("look1"));
    expect(say(looks)).toEqual(['warning: "look1" is too far away to trust. At 1742 mm it may read a miss as a tip. Drive within 1350 mm first']);
    expect(outcomes(branchAfterTip()).length).toBeGreaterThan(1);
  });
  it("errors first, then what the plan does, then by time", () => {
    const q = (key: string, severity: Problem["severity"], t: number, cause: Cause[] = PLAN): Problem => ({ key, severity, title: key, detail: "", t, cause });
    const miss = withMiss(PLAN, "x", 1), p = shootOnly(), sim = simulate(p);
    const list = merged(p, sim, { ok: false, reason: "no" }, [q("w-miss", "warning", 1, miss), q("w2", "warning", 9), q("w1", "warning", 5), q("e-miss", "error", 1, miss), q("e", "error", 9)]);
    expect(list.map(x => x.key)).toEqual(["e", "export", "e-miss", "w1", "w2", "w-miss"]);
  });
  it("a step that no outcome runs", () => {
    const base = clear(branchAfterTip());
    let [p, inner] = add(base, "pickByHive", {}, id(base, "pickByHive1"), "a");
    [p] = add(p, "wait", {}, inner, "b");
    [p] = add(p, "wait", {}, inner, "b");
    expect(say(all(p))).toEqual([`warning: "wait1" never runs. No outcome takes the Down side of "pickByHive2". Add a look just before that branch`]); // wait2 comes after it
    expect(all(addLook(p, inner))).toEqual([]);
  });
  it("what never runs because of a listed problem isn't listed too", () => {
    let [p, group] = add(longWait(), "section");
    [p] = add(p, "wait", {}, group);
    expect(titles(all(p))).toEqual(['"wait1" is still running at 27.3 s']);
    expect(titles(all(nested())).filter(t => t.includes("never"))).toEqual([]); // a loop, and a branch with no look
    expect(neverRuns(nested(), outcomes(nested())).length).toBeGreaterThan(0);
  });
  it("a start delay that leaves no time is said once", () => {
    const p = { ...tipOnce(), startDelayMs: 28000 };
    expect(say(all(p))).toEqual(['warning: "shoot1" never runs. The time is up before it starts. Shorten the start delay']);
  });
  it("claims nothing when the list was cut at its limit", () => {
    const base = clear(branchAfterTip());
    let [p, inner] = add(base, "pickByHive", {}, id(base, "pickByHive1"), "a");
    [p] = add(p, "wait", {}, inner, "b");
    for (let i = 0, side: string; i < 30; i++) { [p, side] = add(p, "pickBySide"); [p] = add(p, "arm", {}, side, "a"); }
    expect(outcomes(p)).toHaveLength(LIMIT);
    expect(titles(all(p)).filter(t => t.includes("never runs"))).toEqual([]);
  });
  it("neverRuns leaves out a step that runs only under another cause of a row", () => {
    const p = clear(branchAfterTip()), list = outcomes(p), up = id(p, "upWait"), row = list.find(o => o.also.length)!;
    const hidden = list.map(o => ({ ...o, sim: { ...o.sim, spans: new Map([...o.sim.spans].filter(([k]) => k !== up)) } }));
    expect(simulate(p, optsOf(row.also[0]!)).spans.has(up)).toBe(true);
    expect(neverRuns(p, hidden)).toEqual([]);
    expect(neverRuns(p, hidden.map(o => ({ ...o, also: [] }))).map(s => s.name)).toEqual(["upWait"]);
  });
  it("until the search catches up, keeps what other outcomes had, but not what the new run shows better", () => {
    let p = branchAfterTip();
    [p] = add(p, "flower");
    [p] = add(p, "shoot", { target: "B" });
    const old = found(p).problems, kept = stillShown(old, p, [PLAN]), gone = removeStep(p, id(p, "shoot3"));
    expect(titles(kept)).toContain('"shoot3" shoots into the down Cell');
    expect(titles(kept)).not.toContain('"look1" is too far away to trust');
    expect(titles(stillShown(old, gone, [PLAN]))).not.toContain('"shoot3" shoots into the down Cell');
  });
});

describe("the fixtures", () => {
  it.each([["shootOnly", shootOnly], ["tipOnce", tipOnce], ["branchAfterTip", branchAfterTip], ["flowerTrip", flowerTrip]])("%s has no errors in any outcome", (_, make) => {
    expect(all(make()).filter(q => q.severity === "error")).toEqual([]);
  });
});

describe("export", () => {
  it("export failure surfaces", () => {
    const p = newProject("Twice");
    p.steps.push({ ...newStep(p, "wait"), name: "a" }, { ...newStep(p, "wait"), name: "a" });
    const sim = simulate(p), exp = safeExport(p, sim);
    expect(exp).toEqual({ ok: false, reason: expect.stringMatching(/^duplicate Java identifier "a"/) });
    expect(say(merged(p, sim, exp))).toEqual([expect.stringMatching(/^error: Java export failed\. duplicate Java identifier "a"/)]);
  });
  it("opmode and section targets", () => {
    const p = nested(), sim = simulate(p), whole = safeExport(p, sim), part = safeExport(p, sim, { section: id(p, "trip") });
    expect(whole).toMatchObject({ ok: true, name: "Nested.java" });
    expect(part).toMatchObject({ ok: true, name: "buildTrip.java" });
    if (part.ok) { expect(part.text).toMatch(/private KActionSet build/); expect(part.text).toContain("\n\n// Call from the parent list:\n"); }
    expect(safeExport(p, sim, { section: "gone" }).ok).toBe(false);
  });
});

describe("the banner's entry", () => {
  const at = (...keys: string[]) => (was: { key: string; at: number }) => entryAt(keys.map(key => ({ key }) as Problem), was);
  it("stays on the one being read while others come and go, and then on the one in its place", () => {
    expect(at("a", "b", "c")({ key: "b", at: 0 })).toBe(1);
    expect(at("a", "c")({ key: "b", at: 1 })).toBe(1);
    expect(at("a")({ key: "b", at: 1 })).toBe(0);
    expect(at("a", "b")({ key: "", at: 0 })).toBe(0);
  });
});

it("problemsIn counts what is inside groups and both sides of a branch", () => {
  const p = nested(), list = all(p), at = (name: string) => problemsIn(list, [findStep(p, id(p, name))!.step]).length;
  expect([at("trip"), at("hive"), at("cycA"), at("shoot1")]).toEqual([1, 1, 1, 0]);
});

describe("addLook", () => {
  const bare = () => { const p = branchAfterTip(); return removeStep(p, id(p, "look1")); };
  const starts = (p: Project) => { const sim = simulate(p), t = (n: string) => sim.spans.get(id(p, n))!; return [t("look1").end, t("pickByHive1").start]; };
  it("puts a look at the branch's Cell just before it, and the branch goes by it", () => {
    const p = params(bare(), "pickByHive1", { cell: "B" }), q = addLook(p, id(p, "pickByHive1"));
    expect(q.steps.slice(-2)).toMatchObject([{ kind: "look", params: { cell: "B" } }, { kind: "pickByHive" }]);
    expect(simulate(q).picks.get(id(q, "pickByHive1"))).toMatchObject({ why: "reading", look: id(q, "look1") });
  });
  it("starts when the branch would have, and the branch waits for it", () => {
    const p = bare(), pick = id(p, "pickByHive1"), beside = updateStep(p, pick, s => ({ ...s, after: { mode: "withPrev" } }) as Branching);
    const q = addLook(beside, pick), [end, start] = starts(q);
    expect(simulate(q).spans.get(id(q, "look1"))!.start).toBe(simulate(beside).spans.get(pick)!.start);
    expect(start).toBe(end);
  });
});

it("a problem of a run being tested names it", () => {
  const p = params(shootOnly(), "shoot1", { target: "B" }), cause: Cause[] = [{ kind: "assumed", stepId: "x", side: "a" }];
  const miss = withMiss(PLAN, id(p, "shoot1"), 1);
  expect(runProblems(p, simulate(p, optsOf(miss)), miss)[0]!.detail).toBe("When shoot1 misses 1 ball: 3 balls wasted at 2.0 s");
  expect(runProblems(p, simulate(p), cause)[0]!.detail).toMatch(/^Assuming /);
});
