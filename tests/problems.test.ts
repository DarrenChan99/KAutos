import { addLook, findStep, insertStep, newProject, newStep, removeStep, updateStep, walk } from "../src/model/project";
import type { Branching, Project, Step, StepKind } from "../src/model/types";
import { LIMIT, neverRuns, optsOf, outcomes, PLAN, withMiss, type Cause } from "../src/sim/outcomes";
import { simulate } from "../src/sim/simulate";
import { askText, entryAt, exportNow, problems as merged, problemsIn, runProblems, othersNow, safeExport, stillShown, survey, type Problem } from "../src/ui/problems";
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
const problems = (p: Project) => merged(p, simulate(p), { state: "checking" });
const found = (p: Project) => { const s = survey(p); for (;;) { const r = s.next(); if (r.done) return r.value; } };
/** What there is to show once every outcome is known. */
const all = (p: Project) => { const { list, problems } = found(p); return merged(p, simulate(p), safeExport(p, list), problems); };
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
    expect(say(problems(p))).toEqual(['warning: "shoot1" shoots into the down Cell. 4 balls wasted at 2.0 s. Set its target to Cell A']);
    expect(problems(shootOnly())).toEqual([]);
  });
  it("timeout: a drive or a flower that gives up, at the time it did", () => {
    const [p] = add(newProject("T"), "drive", { ...to([800, 2000]), timeoutMs: 300 });
    expect(say(problems(p))).toEqual(['warning: "drive1" hit its timeout. It gave up at 0.3 s before reaching its last point. Raise its time limit or shorten its path']);
    expect(problems(params(p, "drive1", { timeoutMs: 5000 }))).toEqual([]);
    const [slow] = add(robot(newProject("T"), { vMax: 300 }), "flower"), [q] = problems(slow);
    expect(q!.detail).toBe("It gave up at 5.0 s before reaching its last point. Start it closer to Flower 1");
    expect(q!.t).toBeLessThan(simulate(slow).spans.get(id(slow, "flower1"))!.end!);
  });
  it("an empty shot is reported once until there are balls again", () => {
    let p = shootOnly();
    for (const kind of ["shoot", "shoot", "flower", "shoot", "shoot", "shoot"] as const) [p] = add(p, kind, kind === "shoot" ? { target: "A" } : {});
    const [first, ...rest] = problems(p);
    expect(first).toMatchObject({ title: '"shoot2" shoots with no balls', detail: "At 4.0 s the robot holds nothing. Collect balls before it, or delete it", severity: "warning" });
    expect(titles(rest)).toEqual(['"shoot5" shoots with no balls']);
  });
  it("a look from too far away", () => {
    const [p] = add(newProject("T"), "look");
    expect(say(problems(p))).toEqual(['warning: "look1" is too far away to trust. At 1465 mm it may read a miss as a tip. Drive within 1350 mm first']);
    expect(problems(robot(p, { hiveLookMaxMm: 1470 }))).toEqual([]);
  });
  it("a shot that tips the HIVE before its last balls land", () => {
    const p = robot(shootOnly(), { tipThreshold: 3 });
    expect(say(problems(p))).toEqual(['warning: "shoot1" shoots into the down Cell. 1 ball wasted at 2.0 s. The HIVE tips first, so shoot with fewer balls']);
    expect(problems(robot(p, { capacity: 3 }))).toEqual([]);
  });
  it("a flower that is already empty, unless the robot has no room anyway", () => {
    const visits = (...more: StepKind[]) => { let p = shootOnly(); for (const kind of ["flower", ...more] as StepKind[]) [p] = add(p, kind, kind === "shoot" ? { target: "A" } : {}); return p; };
    const [q, ...rest] = problems(visits("shoot", "flower", "shoot")).filter(x => !x.title.includes("wasted") && !x.title.includes("down Cell"));
    expect(say([q!])).toEqual([expect.stringMatching(/^warning: "flower2" collects no balls\. Nothing is left in Flower 1 at \d+\.\d s\. Pick the other flower or delete this step$/)]);
    expect(rest).toEqual([]); // the shot after it goes without saying
    expect(problems(visits("flower"))).toEqual([]);
  });
  it("a HIVE branch that doesn't wait for the look before it", () => {
    const base = clear(branchAfterTip()), pick = id(base, "pickByHive1"), look = id(base, "look1");
    const beside = updateStep(base, pick, s => ({ ...s, after: { mode: "withPrev" } }) as Step);
    expect(problems(beside)).toMatchObject([{ title: '"pickByHive1" picks without looking at the HIVE', detail: "It starts before look1 is done. Set Starts to After previous", stepId: pick }]);
    expect(problems(beside)[0]!.fix).toBeUndefined();
    let [far] = add(base, "wait", { ms: 20 }, null, null, { after: { mode: "none" } });
    far = { ...far, steps: [...far.steps.filter(s => s.id !== pick), far.steps.find(s => s.id === pick)!] }; // now it only waits for wait1
    far = updateStep(far, look, s => ({ ...s, after: { mode: "none" } }) as Step);
    expect(problems(far).find(q => q.stepId === pick)!.detail).toBe("It starts before look1 is done. Move look1 just before it, and set Starts to After previous");
  });
  it("a HIVE branch that waits for a look listed after it", () => {
    const base = clear(branchAfterTip()), pick = id(base, "pickByHive1"), look = id(base, "look1"), i = base.steps.findIndex(s => s.id === look);
    let p: Project = { ...base, steps: [...base.steps.slice(0, i), base.steps[i + 1]!, base.steps[i]!, ...base.steps.slice(i + 2)] };
    const shot = base.steps[i - 1]!.id;
    p = updateStep(p, look, s => ({ ...s, after: { mode: "custom", ids: [shot] } }) as Step);
    p = updateStep(p, pick, s => ({ ...s, after: { mode: "custom", ids: [look] } }) as Step);
    expect(simulate(p).picks.get(pick)!.why).toBe("reading");
    expect(all(p)).toEqual([]);
    expect(titles(all({ ...p, startDelayMs: 28000 })).filter(t => t.includes("looking"))).toEqual([]); // nor when it isn't reached
    const branch = findStep(p, pick)!.step, group = { ...newStep(p, "section"), after: branch.after, children: [{ ...branch, after: { mode: "prev" } }] } as Step;
    expect(all({ ...p, steps: p.steps.map(s => s === branch ? group : s) })).toEqual([]); // or when its group waits
  });
  it("a look on a side that isn't taken is no look", () => {
    let [p, side] = add(shootOnly(), "pickBySide"), pick: string;
    [p] = add(p, "look", {}, side, simulate(p).chosen.get(side) === "a" ? "b" : "a");
    [p, pick] = add(p, "pickByHive");
    expect(problems(clear(p))).toMatchObject([{ stepId: pick, fix: "look" }]);
  });
  it("a look that gives up before it can read, but not a camera that is being tested", () => {
    const base = clear(branchAfterTip()), pick = id(base, "pickByHive1"), look = id(base, "look1");
    expect(problems(params(base, "look1", { timeoutMs: 200 }))).toMatchObject([{ stepId: pick, detail: "look1 gives up before it can read. Set its Give up after to 300 ms or more" }]);
    const blind: Cause[] = [{ kind: "blind", stepId: pick, look }], sim = simulate(base, optsOf(blind));
    expect(sim.picks.get(pick)!.why).toBe("noReading");
    expect(runProblems(base, sim, blind)).toEqual([]);
  });
  it("a HIVE branch with no look that no outcome reaches", () => {
    const base = clear(branchAfterTip()), bare = { ...removeStep(base, id(base, "look1")), startDelayMs: 28000 };
    expect(say(all(bare))).toContain('warning: "pickByHive1" picks without looking at the HIVE. Without a look, the robot goes by the last thing its camera saw, or takes Cell A as up if it saw nothing. So it may take either side');
    expect(titles(all({ ...base, startDelayMs: 28000 })).filter(t => t.includes("looking"))).toEqual([]);
    const pick = findStep(base, id(base, "pickByHive1"))!.step, look = findStep(base, id(base, "look1"))!.step;
    const grouped = (ids: string[], last: Step): Project => {
      const inner = { ...newStep(base, "section"), name: "inner", children: [pick] } as Step, outer = { ...inner, id: "outer", name: "outer", after: { mode: "custom", ids }, children: [inner] } as Step;
      return { ...base, startDelayMs: 28000, steps: [outer, last] };
    };
    const blind = (p: Project) => titles(all(p)).filter(t => t.includes("looking"));
    expect(blind(grouped([look.id], look))).toEqual([]); // a group around it waits
    expect(blind(grouped([], look))).toHaveLength(1);
    const holder = { ...newStep(base, "section"), id: "holder", name: "holder", children: [look] } as Step;
    expect(blind(grouped(["holder"], holder))).toEqual([]);
    const own = updateStep(removeStep(base, look.id), pick.id, s => ({ ...s, branches: { a: [look], b: [] } }) as Step);
    expect(blind({ ...own, startDelayMs: 28000 })).toHaveLength(1); // a look inside the branch comes too late
  });
  it("a HIVE branch with no look before it", () => {
    const p = clear(branchAfterTip()), bare = removeStep(p, id(p, "look1"));
    expect(problems(bare)).toMatchObject([{ title: '"pickByHive1" picks without looking at the HIVE', detail: "Without a look, the robot goes by the last thing its camera saw, or takes Cell A as up if it saw nothing. So it may take either side", fix: "look" }]);
    expect(problems(params(bare, "pickByHive1", { cell: "B" }))[0]!.detail).toBe("Without a look, the robot goes by the last thing its camera saw, or takes Cell A as up if it saw nothing. So it may take either side");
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
    expect(say(problems(p))).toEqual(['warning: "intake1" collects no balls. There is room for up to 4, but it passes none from 2.0 s to 3.0 s']);
    [p] = add(newProject("Full"), "intake", { timeMs: 1000 });
    expect(problems(p)).toEqual([]);
  });
  it("a drive with no path, but not while it is being drawn", () => {
    const [p, d] = add(shootOnly(), "drive"), exp = safeExport(p, outcomes(p));
    expect(exp).toEqual({ state: "failed", reason: '"drive1" has no path. Draw its path or delete it' });
    expect(say(all(p))).toEqual(['error: "drive1" has no path. Draw its path or delete it']); // once, not again as a failed export
    expect(merged(p, simulate(p), exp, [], d)).toEqual([]);
  });
  it("a time limit under what the robot is likely to need", () => {
    const [p, d] = add(newProject("T"), "drive", to([800, 2000])), { start, end } = simulate(p).spans.get(d)!, need = Math.ceil((end! - start + 600 + 900) / 100) * 100;
    expect(say(problems(params(p, "drive1", { timeoutMs: need - 100 })))).toEqual([`warning: "drive1" may run out of time. Its time limit is ${need - 100} ms, but the robot may need up to ${need} ms. Raise it, or clear it to let KAutos choose`]);
    expect(problems(params(p, "drive1", { timeoutMs: need }))).toEqual([]);
  });
  it("a back intake after a flower, until a Pivot up", () => {
    let [p] = add(shootOnly(), "flower", { flower: 2 });
    const partly = (p: Project) => say(problems(p)).filter(t => t.includes("raised")), [bare] = add(p, "intake", { timeMs: 500 });
    expect(partly(bare)).toEqual(['warning: "intake1" may run partly raised. After a flower the back intake may still be partly raised. Add a Pivot up step for it, and let that finish before this one starts']);
    expect(partly(add(bare, "intake", { timeMs: 500 })[0])).toHaveLength(1); // the same Pivot up is for both
    expect(partly(add(p, "intake", { timeMs: 500, side: "front" })[0])).toEqual([]);
    [p] = add(p, "pivot", { side: "back", pos: "down" });
    expect(partly(add(p, "intake", { timeMs: 500 })[0])).toHaveLength(1); // it is already down for the robot, so this does nothing
    [p] = add(p, "pivot", { side: "back", pos: "up" });
    expect(partly(add(p, "intake", { timeMs: 500 })[0])).toEqual([]);
  });
  it("a drive between a branch's look and the branch", () => {
    const newer = (p: Project) => say(problems(clear(p))).filter(t => t.includes("something newer"));
    let [p] = add(newProject("T"), "drive", to([800, 2900]));
    [p] = add(p, "look");
    const [plain] = add(p, "pickByHive");
    expect(newer(add(plain, "drive", to([800, 2500]))[0])).toEqual([]);
    [p] = add(p, "drive", to([800, 2500]));
    const [late] = add(p, "pickByHive");
    expect(newer(late)).toEqual(['warning: "pickByHive1" may go by something newer than its look. "drive2" can run between "look1" and this branch. The robot goes by the last thing its camera saw, so it may take the other side. Put the look just before the branch']);
    let [beside] = add(plain, "drive", to([800, 2500]), null, null, { after: { mode: "withPrev" } });
    expect(newer(beside)).toEqual([]); // starts with the branch, which has chosen by then
    [beside] = add(newProject("T"), "drive", to([800, 2500]));
    [beside] = add(beside, "look", {}, null, null, { after: { mode: "withPrev" } });
    [beside] = add(beside, "pickByHive");
    expect(newer(beside)).toEqual([expect.stringMatching(/ Set "look1"'s Starts to After previous$/)]);
  });
  describe("a Pivot up that the robot never finishes", () => {
    type Make = [kind: StepKind, more?: object, after?: "prev" | "withPrev" | "none"];
    const make = (...list: Make[]) => say(problems(clear(list.reduce((p, [kind, more = {}, mode = "prev"]) => add(p, kind, more, null, null, { after: { mode } })[0], newProject("T"))))).filter(t => t.includes("never finish"));
    const up = (after: Make[2] = "prev", side = "back"): Make => ["pivot", { side, pos: "up" }, after], suck = (side = "back", after: Make[2] = "prev"): Make => ["intake", { side, timeMs: 500 }, after];
    const flower = (after: Make[2] = "prev", flowerSideOnly = true): Make => ["flower", { flower: 2, flowerSideOnly }, after], arm = (pos: string, after: Make[2] = "prev", more = {}): Make => ["arm", { pos, ...more }, after];
    const drive = (after: Make[2] = "prev", y = 2000): Make => ["drive", to([800, y]), after], wait = (ms: number): Make => ["wait", { ms }, "withPrev"];
    const lowered = (by: string) => [`error: "pivot1" may never finish. "${by}" can start while it is still rising. That stops it on the robot, and what waits for it may wait until force park. Make "${by}" wait for "pivot1"`];
    const fought = (by: string) => [`error: "pivot1" may never finish. "${by}" can move the arm down while this raises it. On the robot neither ends, and what waits for them may wait until force park. Make one wait for the other`];

    it.each<[string, Make[]]>([
      ["a back intake seconds after it", [["shoot"], flower(), up(), drive("withPrev"), ["shoot"], drive("prev", 2600), suck("back", "withPrev")]],
      ["a flower for both sides after a shot", [up("prev", "front"), ["shoot", {}, "withPrev"], flower("prev", false)]],
      ["both intakes after a shot", [up("prev", "front"), ["shoot", {}, "withPrev"], drive(), suck("both", "withPrev")]],
      ["a back intake after a 5 s wait beside it", [flower(), up(), wait(5000), suck()]],
      ["an intake after it", [up(), suck()]],
      ["an intake on the other side", [up(), suck("front", "withPrev")]],
      ["a flower on the other side", [up("prev", "front"), flower("withPrev")]],
      ["an intake listed first, which has lowered it by then", [suck(), up("withPrev")]],
      ["a flower listed first: it is up before the arm moves", [flower(), up("withPrev")]],
      ["the arm going up", [suck(), arm("UP"), up("withPrev")]],
      ["the arm, with the back intake never lowered", [arm("DOWN"), up("withPrev")]],
      ["the arm, with the back intake lowered only as it ends", [arm("DOWN"), up("withPrev"), suck()]],
      ["the arm, for a front Pivot up", [suck("both"), arm("DOWN"), up("withPrev", "front")]],
      ["the arm listed after it: it saw the arm up, so it leaves it alone", [suck(), up(), arm("DOWN", "withPrev")]],
      ["the arm down before it", [suck(), arm("DOWN"), up()]],
      ["the arm sent down when it is down", [suck(), arm("DOWN"), arm("DOWN"), up("withPrev")]],
      ["both intakes after a front and a back Pivot up", [up("prev", "front"), up("withPrev"), suck("both")]],
      ["the arm down seconds before it", [suck(), arm("DOWN"), wait(3000), up()]],
      ["a flower for both sides after a drive beside it", [up("prev", "front"), drive("withPrev"), flower("prev", false)]],
      ["both intakes after a drive beside it", [up("prev", "front"), drive("withPrev"), suck("both")]],
      ["a flower after a drive beside it", [drive(), suck(), up(), drive("withPrev", 2600), flower()]],
      ["an intake after a drive and a look", [flower(), up(), drive("withPrev"), ["look"], drive("prev", 2600), suck("back", "withPrev")]],
      ["an intake after a drive, with the arm down before it", [suck(), arm("DOWN"), up(), drive("withPrev"), suck()]],
    ])("not with %s", (_, list) => expect(make(...list)).toEqual([]));

    it("not with an intake after a drive beside it, however short the drive is", () => {
      const starts = [1, 2].flatMap(n => [2, 3, 4, 5, 6, 8, 10, 12, 14].map(d => {
        let p = shootOnly(), drove = "", rose = "";
        [p, drove] = add(p, "flower", { flower: n });
        const sim = simulate(p), { x, y, deg } = sim.frames.find(f => f.t === sim.spans.get(drove)!.end)!;
        const at = Math.round(y + d * 100);
        [p, rose] = add(p, "pivot", { side: "back", pos: "up" });
        [p, drove] = add(p, "drive", to([Math.round(x), at, deg]), null, null, { after: { mode: "withPrev" } });
        [p] = add(p, "drive", to([Math.round(x), at + 400, deg]));
        [p] = add(p, "intake", { timeMs: 500 }, null, null, { after: { mode: "withPrev" } });
        const { spans } = simulate(p), ms = spans.get(drove)!.end! - spans.get(rose)!.start;
        return { ms, says: titles(problems(p)).filter(t => t.includes("never finish")) };
      })).filter(x => x.ms > 500 && x.ms <= 1500);
      expect(starts.length).toBeGreaterThanOrEqual(8);
      expect(starts.filter(x => x.says.length)).toEqual([]);
    });

    it.each<[string, Make[], string[]]>([
      ["an intake beside it", [up(), suck("back", "withPrev")], lowered("intake1")],
      ["both intakes beside it", [up("prev", "front"), suck("both", "withPrev")], lowered("intake1")],
      ["an intake 400 ms after it starts", [up(), wait(400), suck()], lowered("intake1")],
      ["a Pivot down beside it", [up(), ["pivot", { side: "back", pos: "down" }, "withPrev"]], lowered("pivot2")],
      ["a flower for both sides beside it", [up("prev", "front"), flower("withPrev", false)], lowered("flower1")],
      ["a flower that is moving the arm", [flower(), wait(1100), up()], fought("flower1")],
      ["the arm going down", [suck(), arm("DOWN"), up("withPrev")], fought("arm1")],
      ["the arm going to Hover", [suck(), arm("HOVER"), up("withPrev")], fought("arm1")],
      ["the arm, down already and sent down again", [suck(), arm("DOWN"), up(), arm("HOVER", "withPrev")], fought("arm2")],
    ])("with %s", (_, list, says) => expect(make(...list)).toEqual(says));

    it("with an intake after a branch whose other side has a pivot", () => {
      let [p] = add(newProject("T"), "pivot", { side: "back", pos: "up" }), pick = "";
      [p] = add(p, "wait", { ms: 200 }, null, null, { after: { mode: "withPrev" } });
      [p, pick] = add(p, "pickBySide");
      const taken = simulate(p).chosen.get(pick);
      [p] = add(p, "pivot", { side: "front", pos: "up" }, pick, taken === "a" ? "b" : "a");
      [p] = add(p, "intake", { timeMs: 500 });
      expect(say(problems(p)).filter(t => t.includes("never finish"))).toEqual(lowered("intake1"));
    });
    it.each([[400, 1100], [1100, 400]])("with an intake that doesn't wait for it, when either could be first: %i and %i ms", (rise, lower) => {
      let [p, a] = add(newProject("T"), "wait", { ms: rise }), b = "";
      [p, b] = add(p, "wait", { ms: lower }, null, null, { after: { mode: "none" } });
      [p] = add(p, "pivot", { side: "back", pos: "up" }, null, null, { after: { mode: "custom", ids: [a] } });
      [p] = add(p, "intake", { timeMs: 500 }, null, null, { after: { mode: "custom", ids: [b] } });
      expect(say(problems(p)).filter(t => t.includes("never finish"))).toEqual(lowered("intake1"));
    });
  });
  it("an intake that its drive stops is over before the Pivot up after that drive", () => {
    let [p, drive] = add(newProject("T"), "drive", to([800, 2500]));
    [p] = add(p, "intake", { stopAfter: drive }, null, null, { after: { mode: "withPrev" } });
    [p] = add(p, "pivot", { side: "back", pos: "up" });
    expect(titles(problems(p)).filter(t => t.includes("never finish"))).toEqual([]);
  });
  it("a look at the Cell on the other half", () => {
    const other = (p: Project) => say(problems(clear(p))).filter(t => t.includes("other half")), [near] = add(newProject("T"), "look");
    expect(other(near)).toEqual([]);
    expect(other(params(near, "look1", { cell: "B" }))).toEqual(['warning: "look1" may look at a Cell on the other half. The camera faces the Cell on the robot\'s own half, and the robot can be on Cell A\'s half here. Look at Cell A, or drive to Cell B\'s half first']);
  });
  it("two drives at once, in place of their timeouts", () => {
    let [p] = add(newProject("T"), "drive", to([800, 2000]));
    [p] = add(p, "drive", to([300, 3000]), null, null, { after: { mode: "withPrev" } });
    const both = 'warning: "drive2" can run at the same time as "drive1". The robot can only follow one path at a time. Set Starts to After previous, or make one wait for the other';
    expect(titles(problems(p))).not.toContain('"drive1" hit its timeout');
    expect(say(all(p))).toEqual([both]);
    let [sides, pick] = add(newProject("T"), "pickBySide");
    for (const side of ["a", "b"] as const) [sides] = add(sides, "drive", to([800, 2900]), pick, side);
    expect(all(sides).filter(q => q.title.includes("same time"))).toEqual([]);
  });
  it("an intake that starts while a shot is feeding", () => {
    const at = (ms: number) => {
      let [p, wait] = add(shootOnly(), "wait", { ms }, null, null, { after: { mode: "none" } });
      [p] = add(p, "intake", { timeMs: 100, side: "front" }, null, null, { after: { mode: "custom", ids: [wait] } });
      return say(problems(p)).filter(t => t.includes("feeding"));
    };
    expect(at(1200)).toEqual(['warning: "intake1" starts while "shoot1" is feeding. The robot closes the stopper when an intake starts, so balls may stay in. Start it after "shoot1"']);
    expect([at(400), at(2000)]).toEqual([[], []]); // before the stopper opens, and as the shot ends
  });
  it("a drive whose whole path is close enough, which is over at once", () => {
    const { x, y } = newProject().start, loop = (...points: To) => add(newProject("T"), "drive", to(...points))[0];
    expect(problems(loop([800, 2800], [x, y]))).toEqual([]);
    const near = params(loop([x, y - 200], [x, y]), "drive1", { finalRadiusMm: 500 });
    expect(say(problems(near))).toEqual(['warning: "drive1" doesn\'t move. Its path is 400 mm and Close enough is 500 mm, so it is over at once. Set Close enough below 400 mm']);
    expect(problems(params(near, "drive1", { finalRadiusMm: 390 }))).toEqual([]);
    expect(problems(loop([800, 2800], [x, y, 90]))).toEqual([]); // it turns, so it drives
    expect(problems(loop([x + 60, y], [x, y]))).toEqual([]);     // a detour that is no loss
    expect(problems(params(loop([x, y - 300]), "drive1", { finalRadiusMm: 500 }))).toEqual([]); // near enough, as asked
  });
  it("one cause, one problem: not the intake of a drive that failed, or the shot after an intake that did", () => {
    const { x, y } = newProject().start;
    const make = (kind: "loop" | "late" | "empty") => {
      let [p, drive] = add(shootOnly(), "drive", kind === "loop" ? { ...to([x, y - 200], [x, y]), finalRadiusMm: 500 } : { ...to([800, 2800]), ...(kind === "late" && { timeoutMs: 300 }) });
      [p] = add(p, "intake", { stopAfter: drive }, null, null, { after: { mode: "withPrev" } });
      [p] = add(p, "shoot", {}, null, null, { after: { mode: "custom", ids: [drive] } });
      return titles(problems(p));
    };
    expect(make("loop")).toEqual(['"drive1" doesn\'t move']);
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
    expect(waste.detail).toMatch(/^When shoot2 misses 1 ball: 4 balls wasted at \d+\.\d s\. Add a look and a HIVE branch just before it$/);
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
    const list = merged(p, sim, { state: "failed", reason: "no" }, [q("w-miss", "warning", 1, miss), q("w2", "warning", 9), q("w1", "warning", 5), q("e-miss", "error", 1, miss), q("e", "error", 9)]);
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
  it("an assumed outcome speaks only for the steps nothing real gets to", () => {
    let [p, side] = add(newProject("T"), "pickBySide");
    [p] = add(p, "shoot", { target: "B" }, side, "a"); // the robot is at high y
    [p] = add(p, "shoot", { target: "A" });            // empty after shoot1, but shoot1 never comes before it
    expect(say(all(p))).toEqual(['warning: "shoot1" shoots into the down Cell. Assuming the robot is at low y at pickBySide1: 4 balls wasted at 2.0 s. Set its target to Cell A']);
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

it("other outcomes' problems: the found ones, after an edit those that may still be, and none once the search has failed", () => {
  const p = params(shootOnly(), "shoot1", { target: "B" }), edited = { ...p }, problem = runProblems(p, simulate(p), withMiss(PLAN, "x", 1)), was = { auto: p, problems: problem };
  expect(othersNow(was, p, false, p, [PLAN])).toBe(problem);
  expect(othersNow(was, edited, false, edited, [PLAN])).toEqual(problem);
  expect(othersNow(was, edited, true, edited, [PLAN])).toEqual([]);
  expect(othersNow(null, p, false, p, [PLAN])).toEqual([]);
});

it("a missing look that only a miss reaches is gone once it is added, and stays through another edit", () => {
  const p = branchAfterTip(), bare = removeStep(p, id(p, "look1")), pick = id(bare, "pickByHive1");
  const old: Problem[] = [{ key: `${pick}:blind`, severity: "warning", title: "", detail: "", stepId: pick, fix: "look", cause: withMiss(PLAN, id(p, "shoot2"), 1) }];
  expect(stillShown(old, params(bare, "shoot2", { target: "A" }), [PLAN])).toEqual(old);
  expect(stillShown(old, addLook(bare, pick), [PLAN])).toEqual([]);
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
    const sim = simulate(p), exp = safeExport(p, outcomes(p));
    expect(exp).toEqual({ state: "failed", reason: expect.stringMatching(/^duplicate Java identifier "a"/) });
    expect(say(merged(p, sim, exp))).toEqual([expect.stringMatching(/^error: Java export failed\. duplicate Java identifier "a"/)]);
  });
  it("isn't a problem of a new auto, which first asks where the robot starts", () => {
    const p: Project = { ...newProject("New"), unplaced: true }, exp = safeExport(p, outcomes(p));
    expect(exp).toMatchObject({ state: "failed" });
    expect(merged(p, simulate(p), exp)).toEqual([]);
  });
  it("a fault of the app's own is logged, and said in plain words", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {}), p = shootOnly(), twice = newProject("Twice");
    expect(safeExport({ ...p, steps: null as never }, outcomes(p))).toEqual({ state: "failed", reason: "Something went wrong inside KAutos. Undo your last change, or report it" });
    expect(log).toHaveBeenCalledTimes(1);
    twice.steps.push({ ...newStep(twice, "wait"), name: "a" }, { ...newStep(twice, "wait"), name: "a" });
    safeExport(twice, outcomes(twice));
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
  it("opmode and section targets", () => {
    const p = nested(), list = outcomes(p), whole = safeExport(p, list), part = safeExport(p, list, { section: id(p, "trip") });
    expect(whole).toMatchObject({ state: "ready", name: "Nested.java" });
    expect(part).toMatchObject({ state: "ready", name: "buildTrip.java" });
    if (part.state === "ready") { expect(part.text).toMatch(/private KActionSet build/); expect(part.text).toContain("\n\n// Call from the parent list:\n"); }
  });
});

it("exports only the auto its runs were worked out for", () => {
  const p = shootOnly(), was = { auto: p, list: outcomes(p) }, edited = params(p, "shoot1", { target: "B" });
  expect(exportNow(was, p, false)).toMatchObject({ state: "ready", text: expect.stringContaining("shoot1.setTargetPoint(ShooterConfig.TARGET_POINT_1);") });
  expect([exportNow(was, edited, false), exportNow(null, p, false)]).toEqual([{ state: "checking" }, { state: "checking" }]);
  expect(titles(merged(edited, simulate(edited), exportNow(was, edited, false)))).toEqual(['"shoot1" shoots into the down Cell']); // no export failure while it is checking
  expect(exportNow(was, p, true).state).toBe("failed");
});

it("asks for a Cell in plain words", () => {
  let p = branchAfterTip();
  [p] = add(p, "drive", to([600, 800]), id(p, "pickByHive1"), "a");
  [p] = add(p, "shoot");
  const ask = (q: Project) => { const e = safeExport(q, outcomes(q)); return e.state === "asking" ? e.shots.map(s => askText(q, s)) : e.state; };
  expect(ask(p)).toEqual(["shoot3 aims at Cell A after drive1, but at Cell B after drive2."]);
  expect(ask(params(p, "shoot3", { target: "B" }))).toBe("ready");
  let [q] = add(newProject("T"), "drive", to([600, 800]));
  [q] = add(q, "shoot", {}, null, null);
  q = { ...q, steps: q.steps.map(s => ({ ...s, after: { mode: "none" } })) };
  expect(ask(q)).toEqual(["shoot1 aims at Cell A from the start pose, but at Cell B during drive1, which it doesn't wait for."]);
  let [o] = add({ ...newProject("T"), start: { x: 600, y: 2600, deg: 0 } }, "drive", to([600, 900])); // drive2 may start while drive1 is under way
  [o] = add(o, "shoot");
  [o] = add(o, "pivot", {}, null, null, { after: { mode: "none" } });
  [o] = add(o, "drive", to([600, 2500]));
  expect(ask(o)).toEqual(["shoot1 aims at Cell A during drive2, which it doesn't wait for, but at Cell B after drive1 or during drive2, which it doesn't wait for."]);
  let [r, side] = add(newProject("T"), "pickBySide");
  [r] = add(r, "shoot", {}, side, "a");
  expect(ask(r)).toEqual(["shoot1 is on the Low y side of pickBySide1, and no drive or flower there is sure to be over before it, so KAutos can't tell which Cell it aims at."]);
});

describe("the banner's entry", () => {
  /** Keys in capitals are errors. */
  const at = (...keys: string[]) => (was: { key: string; at: number; stepped?: boolean }) => entryAt(keys.map(key => ({ key, severity: key < "a" ? "error" : "warning" }) as Problem), was);
  it("stays on the one being read while others come and go, and then on the one in its place", () => {
    expect(at("a", "b", "c")({ key: "b", at: 0 })).toBe(1);
    expect(at("a", "c")({ key: "b", at: 1 })).toBe(1);
    expect(at("a")({ key: "b", at: 1 })).toBe(0);
    expect(at("a", "b")({ key: "", at: 0 })).toBe(0);
  });
  it("an error takes it from a warning, unless the user stepped to that and it is still there", () => {
    expect(at("E", "a", "b")({ key: "b", at: 1 })).toBe(0);
    expect(at("E", "a", "b")({ key: "b", at: 1, stepped: true })).toBe(2);
    expect(at("E", "a", "c")({ key: "b", at: 1, stepped: true })).toBe(0);
    expect(at("D", "E", "a")({ key: "E", at: 0 })).toBe(1); // already on an error
  });
});

it("problemsIn counts what is inside groups and both sides of a branch", () => {
  const p = nested(), list = all(p), at = (name: string) => problemsIn(list, [findStep(p, id(p, name))!.step]).length;
  expect([at("trip"), at("hive"), at("cycA"), at("shoot1")]).toEqual([1, 1, 1, 0]);
});

describe("advice for a shot into the down Cell removes the warning in the run it names", () => {
  const wasted = (list: Problem[]) => list.filter(q => q.key.endsWith(":wasted"));
  const again = (p: Project, q: Problem) => wasted(runProblems(p, simulate(p, optsOf(q.cause!)), q.cause!));
  /** After the trip a fifth garden ball is left, for one ball to shoot; a flower gives four. */
  const base = (): Project => { const p = clear(branchAfterTip()), { gardenBalls } = p.field; return { ...p, field: { ...p.field, gardenBalls: [...gardenBalls, gardenBalls.at(-1)!] } }; };
  const load = (p: Project, balls: 1 | 4, owner: string | null = null, side: Side = null) => balls === 4 ? add(p, "flower", {}, owner, side)[0] : add(p, "intake", { side: "back", timeMs: 500 }, owner, side)[0];
  const upShot = (from: Project, balls: 1 | 4) => { const pick = id(from, "pickByHive1"); return add(load(from, balls, pick, "a"), "shoot", { target: "A" }, pick, "a")[0]; };
  const asked = (from: Project) => {
    const [p, pick] = add(add(from, "look")[0], "pickByHive");
    return add(add(p, "shoot", { target: "A" }, pick, "a")[0], "shoot", { target: "B" }, pick, "b")[0];
  };

  it("one that tips the HIVE itself, though the branch before it was right", () => {
    const [q] = wasted(all(upShot(base(), 4)));
    expect(q!.detail).toMatch(/^When shoot2 misses 1 ball: 3 balls wasted at \d+\.\d s\. The HIVE tips first, so shoot with fewer balls$/);
    expect(again(upShot(base(), 1), q!)).toEqual([]);
  });
  it("one that tips it in the plan", () => {
    const p = robot(shootOnly(), { tipThreshold: 3 }), [q] = wasted(all(p));
    expect(q).toMatchObject({ cause: PLAN, detail: expect.stringMatching(/The HIVE tips first, so shoot with fewer balls$/) });
    expect(again(robot(p, { capacity: 3 }), q!)).toEqual([]);
  });
  it("one at the wrong Cell in the plan", () => {
    const p = params(shootOnly(), "shoot1", { target: "B" }), [q] = wasted(all(p));
    expect(q!.detail).toMatch(/Set its target to Cell A$/);
    expect(again(params(p, "shoot1", { target: "A" }), q!)).toEqual([]);
  });
  it("one that is right in the plan, but not after a miss", () => {
    const p = load(base(), 1), [q] = wasted(all(add(p, "shoot", { target: "B" })[0]));
    expect(q!.detail).toMatch(/^When shoot2 misses 1 ball: 1 ball wasted at \d+\.\d s\. Add a look and a HIVE branch just before it$/);
    expect(again(asked(p), q!)).toEqual([]);
  });
  it("one where the camera saw nothing: another look could be as blind", () => {
    const p = upShot(base(), 1), [q] = wasted(all(p));
    expect(q!.detail).toMatch(/^When the camera can't see the HIVE: 1 ball wasted at \d+\.\d s\. Check on the robot that look1 can see the HIVE$/);
    expect(wasted(runProblems(p, simulate(p)))).toEqual([]);
  });
  it("one where the look was too far away to tell", () => {
    const make = (mm: number) => { const p = robot(base(), { hiveLookMaxMm: mm, tipThreshold: 20 }), pick = id(p, "pickByHive1"); return add(load(p, 4, pick, "b"), "shoot", { target: "B" }, pick, "b")[0]; };
    const [q] = wasted(all(make(1350)));
    expect(q!.detail).toMatch(/^When .* reads Cell A as down: 4 balls wasted at \d+\.\d s\. Drive within 1350 mm before look1$/);
    expect(again(make(5000), q!)).toEqual([]);
  });
  it("one where the branch had no look is not said: the branch is", () => {
    const p = upShot(base(), 4), bare = removeStep(p, id(p, "look1")), list = problems(bare);
    expect(simulate(bare).events).toContainEqual(expect.objectContaining({ type: "shot", wasted: 4 }));
    expect(list).toMatchObject([{ key: `${id(p, "pickByHive1")}:blind` }]);
    expect(wasted(problems(addLook(bare, id(p, "pickByHive1"))))).toEqual([]);
  });
});

describe("what a HIVE branch went by × right or wrong × plan or another outcome", () => {
  type Item = "look" | "short" | "tip" | "back" | "side" | "pick" | "beside";
  /** Each shot tips the HIVE with its four balls. "short": a look that gives up too soon; "back": a trip that tips it back; "side": what follows is on the side the plan doesn't take; "beside": a branch that starts with the step before. Both sides fetch four balls and shoot at the Cell that is up there. */
  const auto = (...items: Item[]): Project => {
    let p = robot(clear(newProject("T")), { tipThreshold: 4 }), owner: string | null = null, side: Side = null;
    const put = (kind: StepKind, params: object = {}, more: Partial<Step> = {}) => { let made: string; [p, made] = add(p, kind, params, owner, side, more); return made; };
    for (const item of items) {
      if (item === "look") put("look");
      else if (item === "short") put("look", { timeoutMs: 200 });
      else if (item === "tip") put("shoot", { target: "A" });
      else if (item === "back") { put("flower", { flower: 2 }); put("shoot", { target: "B" }); }
      else if (item === "side") { owner = put("pickBySide"); side = simulate(p).chosen.get(owner) === "a" ? "b" : "a"; }
      else {
        const pick = put("pickByHive", {}, item === "beside" ? { after: { mode: "withPrev" } } : {});
        for (const [s, target] of [["a", "A"], ["b", "B"]] as const) { [p] = add(p, "flower", {}, pick, s); [p] = add(p, "shoot", { target }, pick, s); }
      }
    }
    return p;
  };
  const OLD = "goes by an old look at the HIVE", NONE = "picks without looking at the HIVE", ADD = "Without a look, the robot goes by the last thing its camera saw, or takes Cell A as up if it saw nothing. So it may take either side";
  const longer = (name: string) => (p: Project) => params(p, name, { timeoutMs: 300 }), added = (p: Project) => addLook(p, id(p, "pickByHive1"));
  const move = (p: Project) => { const look = findStep(p, id(p, "look1"))!.step, rest = p.steps.filter(s => s !== look); return { ...p, steps: rest.toSpliced(-1, 0, look) }; };
  const after = (p: Project) => updateStep(p, id(p, "pickByHive1"), s => ({ ...s, after: { mode: "prev" } }) as Step);
  type Row = [what: string, p: Project, why: string, right: boolean, planned: boolean, says: string | null, follow?: (p: Project) => Project];
  const rows: Row[] = [
    ["a true reading", auto("tip", "look", "pick"), "reading", true, true, null],
    ["a true reading", auto("tip", "look", "pick"), "reading", true, false, null],
    ["a reading from before the tip", auto("look", "tip", "pick"), "reading", false, true, `${OLD}. shoot1 tips the HIVE after look1 has looked. Move look1 to after shoot1, just before this branch`, move],
    ["a reading from before the tip", auto("look", "tip", "back", "pick"), "reading", false, false, `${OLD}. When shoot2 misses 1 ball: shoot1 tips the HIVE after look1 has looked. Move look1 to after shoot1, just before this branch`, move],
    ["the same, with a new look not waited for", auto("look", "tip", "look", "beside"), "reading", false, true, `${OLD}. It starts before look2 is done. Set Starts to After previous`, after],
    ["an older reading, still true", auto("look", "short", "pick"), "oldReading", true, true, null],
    ["an older reading, still true", auto("look", "tip", "short", "pick"), "oldReading", true, false, null],
    ["an older reading from before the tip", auto("look", "tip", "short", "pick"), "oldReading", false, true, `${OLD}. look2 gives up before it can read, so it goes by look1, from before the tip. Set look2's Give up after to 300 ms or more`, longer("look2")],
    ["an older reading from before the tip", auto("look", "tip", "back", "short", "pick"), "oldReading", false, false, `${OLD}. When shoot2 misses 1 ball: look2 gives up before it can read, so it goes by look1, from before the tip. Set look2's Give up after to 300 ms or more`, longer("look2")],
    ["both looks before the tip", auto("look", "short", "tip", "pick"), "oldReading", false, true, `${OLD}. shoot1 tips the HIVE after look1 has looked. Add a look just before this branch`, added],
    ["no look", auto("pick"), "noReading", true, true, `${NONE}. ${ADD}`, added],
    ["no look", auto("tip", "pick"), "noReading", false, true, `${NONE}. ${ADD}`, added],
    ["no look", auto("side", "pick"), "noReading", true, false, `${NONE}. Assuming the robot is at low y at pickBySide1: without a look, the robot goes by the last thing its camera saw, or takes Cell A as up if it saw nothing. So it may take either side`, added],
    ["no look", auto("tip", "side", "pick"), "noReading", false, false, `${NONE}. Assuming the robot is at low y at pickBySide1: without a look, the robot goes by the last thing its camera saw, or takes Cell A as up if it saw nothing. So it may take either side`, added],
    ["a look not waited for", auto("tip", "look", "beside"), "noReading", false, true, `${NONE}. It starts before look1 is done. Set Starts to After previous`, after],
    ["a look that gives up", auto("tip", "short", "pick"), "noReading", false, true, `${NONE}. look1 gives up before it can read. Set its Give up after to 300 ms or more`, longer("look1")],
    ["a look that gives up before the tip", auto("short", "tip", "pick"), "noReading", false, true, `${NONE}. look1 gives up before it can read, and before shoot1 tips the HIVE. Add a look just before this branch`, added],
  ];
  it.each(rows)("%s", (_, p, why, right, planned, says, follow) => {
    const pick = id(p, "pickByHive1"), { list, problems: every } = found(p), step = findStep(p, pick)!.step as Extract<Step, { kind: "pickByHive" }>;
    const rowsOf = list.filter(o => o.sim.picks.get(pick)?.why === why && (o.sim.chosen.get(pick) === (o.sim.picks.get(pick)!.actual === step.params.cell ? "a" : "b")) === right && (o.cause === PLAN || o.cause[0]!.kind === "asPlanned") === planned);
    expect(rowsOf.length).toBeGreaterThan(0);
    const own = every.filter(q => q.stepId === pick);
    if (says) expect(say(own)).toEqual([`warning: "pickByHive1" ${says}`]);
    if (!says) for (const o of rowsOf) expect(runProblems(p, o.sim, o.cause).filter(q => q.stepId === pick)).toEqual([]);
    if (says && !right) for (const o of rowsOf) expect(runProblems(p, o.sim, o.cause).filter(q => q.key.endsWith(":wasted") && step.branches.a.concat(step.branches.b).some(s => s.id === q.stepId))).toEqual([]); // the branch says it
    if (follow) expect(found(follow(p)).problems.filter(q => q.stepId === pick)).toEqual([]);
  });
  it("a look that another branch goes by stays where it is", () => {
    let p = auto("look", "pick", "tip"), pick: string;
    p = { ...p, steps: p.steps.map(s => s.kind === "pickByHive" ? { ...s, branches: { a: [], b: [] } } : s) };
    [p, pick] = add(p, "pickByHive");
    [p] = add(p, "shoot", { target: "B" }, pick, "b");
    const [q] = found(p).problems.filter(x => x.stepId === pick);
    expect(q).toMatchObject({ detail: "shoot3 tips the HIVE after look1 has looked. Add a look just before this branch", fix: "look" });
    expect(found(addLook(p, pick)).problems.filter(x => x.stepId === pick)).toEqual([]);
  });
  it("a tip after an unwaited look right before the branch asks for another look", () => {
    const p = auto("tip", "look", "pick"), beside = updateStep(p, id(p, "look1"), s => ({ ...s, after: { mode: "withPrev" } }) as Step), pick = id(p, "pickByHive1");
    const waits = updateStep(beside, pick, s => ({ ...s, after: { mode: "custom", ids: [id(p, "shoot1"), id(p, "look1")] } }) as Step);
    const [q] = found(waits).problems.filter(x => x.stepId === pick);
    expect(q!.detail).toMatch(/Add a look just before this branch$/);
    expect(found(addLook(waits, pick)).problems.filter(x => x.stepId === pick)).toEqual([]);
  });

  it("a look that misread, and then two tips: the distance is why, not the tips", () => {
    const p = robot(auto("look", "tip", "back", "pick"), { hiveLookMaxMm: 300 }), cause: Cause[] = [{ kind: "misread", stepId: id(p, "look1") }], sim = simulate(p, optsOf(cause)), pick = id(p, "pickByHive1");
    expect(sim.picks.get(pick)).toMatchObject({ why: "reading", side: "b", actual: "A" });
    const list = runProblems(p, sim, cause);
    expect(list.filter(q => q.stepId === pick)).toEqual([]);
    expect(list.find(q => q.key === `${id(p, "shoot4")}:wasted`)!.detail).toMatch(/Drive within 300 mm before look1$/);
  });
  it.each([["noReading", true, auto("look", "pick")], ["noReading", false, auto("tip", "look", "pick")], ["oldReading", true, auto("look", "look", "pick")], ["oldReading", false, auto("look", "tip", "look", "pick")]])("the camera being tested, %s, right %s: only a wasted shot is said, with the camera", (why, right, p) => {
    const pick = id(p, "pickByHive1"), looks = p.steps.filter(s => s.kind === "look").map(s => s.id), cause: Cause[] = [{ kind: "blind", stepId: pick, look: looks.at(-1)! }], sim = simulate(p, optsOf(cause));
    expect(sim.picks.get(pick)).toMatchObject({ why, side: "a", actual: right ? "A" : "B" });
    const list = runProblems(p, sim, cause);
    expect(list.filter(q => q.key.endsWith(":blind"))).toEqual([]);
    expect(list.filter(q => q.key.endsWith(":wasted")).map(q => q.detail.replace(/.*\. /, ""))).toEqual(right ? [] : [`Check on the robot that look${looks.length} can see the HIVE`]);
  });
  it("another look that was done before the one it goes by isn't called late", () => {
    const p = auto("look", "look", "tip", "pick"), swapped = updateStep(updateStep(p, id(p, "look2"), s => ({ ...s, after: { mode: "none" } }) as Step), id(p, "look1"), s => ({ ...s, after: { mode: "custom", ids: [id(p, "look2")] } }) as Step);
    const waits = updateStep(swapped, id(p, "shoot1"), s => ({ ...s, after: { mode: "custom", ids: [id(p, "look1")] } }) as Step);
    expect(problems(waits).find(q => q.stepId === id(p, "pickByHive1"))!.detail).toBe("shoot1 tips the HIVE after look1 has looked. Add a look just before this branch");
  });

  /** A shot wasted whole, by what decided it. The camera and distance rows are above, with the partial ones. */
  const shotIn = (p: Project, side: "a" | "b", ...targets: ("A" | "B")[]) => {
    const pick = id(p, "pickByHive1");
    p = updateStep(p, pick, s => ({ ...s, branches: { a: [], b: [] } }) as Step);
    for (const [i, target] of targets.entries()) { [p] = add(p, "flower", { flower: i + 1 }, pick, side); [p] = add(p, "shoot", { target }, pick, side); }
    return p;
  };
  const wastes = (p: Project, name: string) => found(p).problems.filter(q => q.key === `${id(p, name)}:wasted`);
  it("a branch that was right, and a shot at the other Cell", () => {
    const p = shotIn(auto("tip", "look", "pick"), "b", "A");
    expect(wastes(p, "shoot2")).toMatchObject([{ cause: PLAN, detail: expect.stringMatching(/Set its target to Cell B$/) }]);
    expect(wastes(params(p, "shoot2", { target: "B" }), "shoot2")).toEqual([]);
    const kids = findStep(p, id(p, "pickByHive1"))!.step as Branching, group = { ...newStep(p, "section"), children: kids.branches.b } as Step;
    expect(wastes(updateStep(p, kids.id, s => ({ ...s, branches: { a: [], b: [group] } }) as Step), "shoot2")[0]!.detail).toMatch(/Set its target to Cell B$/); // also from inside a group
    const miss = shotIn(auto("tip", "look", "pick"), "a", "B"); // Up only after a miss
    expect(wastes(miss, "shoot2")[0]!.detail).toMatch(/^When shoot1 misses 1 ball: .* Set its target to Cell A$/);
  });
  it("a branch that was right, and a shot before this one that tipped the HIVE", () => {
    const p = shotIn(auto("tip", "look", "pick"), "b", "B", "B");
    expect(wastes(p, "shoot3")[0]!.detail).toMatch(/Add a look and a HIVE branch just before it$/);
  });
  it("no branch decides it: the other Cell, unless a miss that is listed too would make that wrong", () => {
    const [p] = add(add(auto("tip"), "flower")[0], "shoot", { target: "A" }), aim = (q: Project) => params(q, "shoot2", { target: "B" });
    expect(wastes(p, "shoot2")).toMatchObject([{ cause: PLAN, detail: expect.stringMatching(/Set its target to Cell B$/) }]);
    expect(wastes(aim(p), "shoot2")).toEqual([]);
    const later = add(add(shotIn(auto("tip", "look", "pick"), "b"), "flower")[0], "shoot", { target: "A" })[0]; // its branch lists the miss
    expect(wastes(later, "shoot2")).toMatchObject([{ cause: PLAN, detail: expect.stringMatching(/Add a look and a HIVE branch just before it$/) }]);
    expect(wastes(aim(later), "shoot2")).toHaveLength(1);
    expect(wastes(shotIn(auto("tip", "look", "pick"), "b", "B"), "shoot2")).toEqual([]);
  });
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
  expect(runProblems(p, simulate(p, optsOf(miss)), miss)[0]!.detail).toBe("When shoot1 misses 1 ball: 3 balls wasted at 2.0 s. Set its target to Cell A");
  expect(runProblems(p, simulate(p), cause)[0]!.detail).toMatch(/^Assuming /);
});
