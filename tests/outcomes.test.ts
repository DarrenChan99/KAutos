import { findStep, insertStep, newProject, newStep, removeStep, updateStep, walk } from "../src/model/project";
import type { Branching, Project, Step, StepKind } from "../src/model/types";
import { holds, LIMIT, neverRuns, optsOf, outcomes, picksWithoutLook, withMiss, type Cause, type Outcome } from "../src/sim/outcomes";
import { simulate } from "../src/sim/simulate";
import { against } from "../src/ui/branch";
import { causeText } from "../src/sim/words";
import { outcomeTitle } from "../src/ui/labels";
import { assumable, randomAuto, reachable, seeded, stepsRun, way } from "./fixtures/brute";
import { branchAfterTip, nested, shootOnly } from "./fixtures/projects";

type Side = "a" | "b" | null;
const add = (p: Project, kind: StepKind, cfg: (s: any) => void = () => {}, owner: string | null = null, side: Side = null): [Project, string] => {
  const s = newStep(p, kind);
  cfg(s);
  return [insertStep(p, owner, side, 999, s), s.id];
};
const named = (p: Project, name: string): Step => { let hit!: Step; walk(p.steps, s => { if (s.name === name) hit = s; }); return hit; };
const id = (p: Project, name: string) => named(p, name).id;
const params = (p: Project, name: string, v: object) => updateStep(p, id(p, name), s => ({ ...s, params: { ...s.params, ...v } }) as Step);
const robot = (p: Project, v: Partial<Project["robot"]>): Project => ({ ...p, robot: { ...p.robot, ...(v.tipThreshold && { firstTipThreshold: v.tipThreshold }), ...v } });
/** The camera can judge from anywhere, so no look is misread. */
const clear = (p: Project) => robot(p, { hiveLookMaxMm: 5000 });

const say = (p: Project, cause: Cause[]) => cause.map(c => c.kind === "asPlanned" ? "plan" : `${c.kind} ${findStep(p, c.stepId)!.step.name}${c.kind === "miss" ? ` ${c.balls}` : c.kind === "assumed" ? ` ${c.side}` : ""}`).join(" + ");
/** The sides taken, with a "!" where the robot is wrong about the HIVE. */
const sides = (p: Project, o: Outcome) => o.picks.map(k => k.side + (against(p, o.sim, findStep(p, k.stepId)!.step as Branching) && o.sim.picks.has(k.stepId) ? "!" : "")).join("");
/** What gives each row: the sides it takes, its cause, and any others. */
const table = (p: Project) => Object.fromEntries(outcomes(p).map(o => [sides(p, o), [o.cause, ...o.also].map(c => say(p, c))]));

/** 4 + 4 balls, a look, a branch: twice over. */
const twice = () => { let p = branchAfterTip(), pick: string; [p] = add(p, "look"); [p, pick] = add(p, "pickByHive"); [p] = add(p, "wait", undefined, pick, "a"); return p; };
/** A look and a branch before anything is shot. */
const early = () => { let p = newProject("Early"); [p] = add(p, "look"); [p] = add(p, "pickByHive"); return p; };

/** Steps in a row, with every shot at Cell A. */
const line = (...kinds: StepKind[]) => kinds.reduce((p, kind) => add(p, kind, s => { if (kind === "shoot") s.params.target = "A"; })[0], newProject("Line"));
/** 4 + 4 balls, then four times a look and a branch with drives and shots on both sides. */
const fourBranches = () => {
  let p = branchAfterTip();
  for (const name of ["look1", "pickByHive1"]) p = removeStep(p, id(p, name));
  const to = (x: number, y: number) => (s: any) => { s.params.waypoints = [{ x, y, deg: 0 }]; }, at = (cell: string) => (s: any) => { s.params.target = cell; };
  for (let i = 0, pick: string; i < 4; i++) {
    [p] = add(p, "look");
    [p, pick] = add(p, "pickByHive");
    [p] = add(p, "drive", to(800, 2600), pick, "a");
    [p] = add(p, "shoot", at("A"), pick, "a");
    [p] = add(p, "drive", to(600, 2600), pick, "b");
    if (i < 3) [p] = add(p, "shoot", at("B"), pick, "b");
  }
  return p;
};
const SEEDS = [78, 295, 808, 1847, 253, 318, 602, 1263];

describe("outcomes", () => {
  it("4 + 4 balls, a look and a branch: as planned, or one miss, or a camera that sees nothing", () => {
    expect(table(clear(branchAfterTip()))).toEqual({ b: ["plan"], a: ["miss shoot2 1", "miss shoot1 1"], "a!": ["blind pickByHive1"] });
  });
  it("the miss leaves the HIVE as it was and runs the Up side", () => {
    const p = branchAfterTip(), miss = outcomes(p)[1]!;
    expect(miss.sim.score.tips).toBe(0);
    expect([miss.sim.spans.has(id(p, "upWait")), miss.sim.spans.has(id(p, "downWait"))]).toEqual([true, false]);
  });
  it("a look from too far away can hide the miss", () => {
    expect(table(branchAfterTip())).toEqual({ b: ["plan"], a: ["miss shoot2 1", "miss shoot1 1"], "a!": ["blind pickByHive1"], "b!": ["miss shoot2 1 + misread look1"] });
    expect(table(robot(early(), { hiveLookMaxMm: 200 }))).toEqual({ a: ["plan"], "b!": ["misread look1"] });
  });
  it("two branches in a row, each with its look", () => {
    expect(table(clear(twice()))).toEqual({
      bb: ["plan"], aa: ["miss shoot2 1", "miss shoot1 1"], "a!b": ["blind pickByHive1"], "a!a!": ["blind pickByHive1 + blind pickByHive2"],
    });
  });
  it("branches that share a look can't disagree", () => {
    let p = clear(branchAfterTip());
    [p] = add(p, "pickByHive");
    expect(Object.keys(table(p))).toEqual(["bb", "aa", "a!a!"]);
  });
  it("a nested branch counts only where the run gets to it", () => {
    let p = clear(branchAfterTip());
    let side: string;
    [p, side] = add(p, "pickBySide", undefined, id(p, "pickByHive1"), "a");
    [p] = add(p, "wait", undefined, side, "a");
    const got = table(p);
    expect(Object.keys(got).sort()).toEqual(["a!b", "aa", "ab", "b"]);
    expect(got.aa).toEqual(["miss shoot2 1 + assumed pickBySide1 a"]); // the robot is at high y
  });
  it("needs misses in several shots when one shot's aren't enough, from the last one back", () => {
    const p = robot(clear(branchAfterTip()), { tipThreshold: 4 }); // shoot1 tips it, and shoot2 could still do so alone
    expect(table(p).a![0]).toBe("miss shoot2 4 + miss shoot1 1");
  });
  it("assumes a side only for a step nothing real gets to, and the HIVE agrees with it", () => {
    const [q, side] = add(newProject("T"), "pickBySide"), [low] = add(q, "wait", undefined, side, "a");
    expect(table(q)).toEqual({ b: ["plan"] });
    expect(table(low)).toEqual({ b: ["plan"], a: ["assumed pickBySide1 a"] });

    const p = clear(early()), pick = id(p, "pickByHive1"), [down] = add(p, "wait", undefined, pick, "b"), [, o] = outcomes(down);
    expect(table(p)).toEqual({ a: ["plan"] });
    expect(table(down)).toEqual({ a: ["plan"], b: ["assumed pickByHive1 b"] });
    expect(o!.sim.picks.get(pick)).toEqual({ side: "b", why: "reading", actual: "B", look: id(p, "look1") });
    expect(o!.sim.frames.at(-1)!.up).toBe("B");
  });
  it("goes on from an assumption, by a real cause before a second one", () => {
    let p = clear(line("pickBySide")), pick: string;
    const side = id(p, "pickBySide1");
    [p] = add(p, "look", undefined, side, "a");
    [p, pick] = add(p, "pickByHive", undefined, side, "a");
    [p] = add(p, "wait", undefined, pick, "b");
    expect(table(p)).toEqual({ b: ["plan"], ab: ["assumed pickBySide1 a + assumed pickByHive1 b"] });
    expect(table(robot(p, { hiveLookMaxMm: 200 }))).toEqual({ b: ["plan"], "ab!": ["assumed pickBySide1 a + misread look1"] });
    [p] = add(p, "wait", undefined, pick, "a");
    expect(Object.keys(table(p))).toEqual(["b", "aa", "ab"]); // now each of them runs a step of its own
  });
  it("lists no other causes for the plan", () => {
    const p = robot(line("shoot", "flower", "look", "shoot", "pickByHive"), { tipThreshold: 4, hiveLookMaxMm: 200 });
    expect(way(simulate(p, optsOf([{ kind: "miss", stepId: id(p, "shoot1"), balls: 1 }, { kind: "misread", stepId: id(p, "look1") }])))).toBe(way(simulate(p)));
    expect(table(p)["b"]).toEqual(["plan"]);
  });
  it("never assumes what the robot can't see: with no look it only ever takes one side, right or wrong", () => {
    const p = branchAfterTip();
    expect(table(removeStep(p, id(p, "look1")))).toEqual({ "a!": ["plan"], a: ["miss shoot2 1", "miss shoot1 1"] });
  });
  it("a side chosen for viewing changes nothing", () => {
    const p = branchAfterTip(), forced = params(p, "pickByHive1", { force: "a" });
    expect(table(forced)).toEqual(table(p));
  });
  it("a look read wrong is a real cause even when the HIVE turns after it and the robot ends up right", () => {
    expect(table(robot(line("look", "shoot", "flower", "pickByHive", "look"), { tipThreshold: 2, hiveLookMaxMm: 200 })).b).toEqual(["misread look1"]);
  });
  it("lists no misses that do nothing: a shot after the look can't change what it saw", () => {
    const p = robot(clear(line("shoot", "flower", "shoot", "look", "flower", "shoot", "pickByHive")), { tipThreshold: 2 });
    expect(table(p).a).toEqual(["miss shoot2 4 + miss shoot1 3"]);
  });
  it("or a shot before it that was wasted anyway", () => {
    let p = robot(clear(line("shoot", "flower", "shoot", "flower", "shoot", "look", "pickByHive")), { tipThreshold: 3, capacity: 3 });
    p = params(p, "shoot3", { target: "B" }); // one ball: flower1 has run out
    expect(table(p).a).toEqual(["miss shoot2 3 + miss shoot1 1"]);
  });
  it("shows the cause with the fewest parts, whichever was found first", () => {
    let p = robot(clear(line("shoot", "flower", "shoot", "look", "flower", "shoot", "pickByHive")), { tipThreshold: 4 });
    p = params(p, "flower2", { flower: 2 }); // a flower with balls left
    expect(table(p)["a!"]).toEqual(["blind pickByHive1", "miss shoot2 4 + miss shoot1 1"]); // shoot3 tips it after the look
    // What follows from the longer one still counts: a blind look can't also be misread.
    expect(table(p).a).toEqual(["miss shoot2 4 + miss shoot1 1 + miss shoot3 4"]);
    expect(table(robot(p, { hiveLookMaxMm: 200 }))["b!"]).toEqual(["miss shoot2 4 + miss shoot1 1 + miss shoot3 4 + misread look1"]);
  });
  it("or when it only turns up from a row taken up later", () => {
    const p = randomAuto(seeded(486)), causes = outcomes(p).map(o => say(p, o.cause)); // three shots around two looks in a row, tips at 4
    expect(causes).toContain("miss shoot1 1 + miss shoot3 4"); // not miss shoot3 1 + two blind looks
  });
  it("what goes wrong at one branch leaves the look before an earlier one alone", () => {
    let p = clear(line("look", "pickByHive"));
    const pick = id(p, "pickByHive1");
    let side: string, inner: string;
    [p, side] = add(p, "pickBySide", undefined, pick, "a");
    [p] = add(p, "look", undefined, side, "b");
    [p, inner] = add(p, "pickByHive", undefined, pick, "a");
    [p] = add(p, "wait", undefined, inner, "b");
    expect(table(p)).toEqual({ aba: ["plan"], abb: ["assumed pickByHive2 b"] });
    expect(neverRuns(p, outcomes(p))).toEqual([]);
  });
  it("finds every way that misses and up to two bad looks can lead, each by the fewest of them, and runs every step that can run", () => {
    let ways = 0;
    for (const seed of SEEDS) {
      const p = randomAuto(seeded(seed)), rows = new Map(outcomes(p).map(o => [way(o.sim), o.cause]));
      for (const [key, least] of reachable(p)) {
        const cause = rows.get(key);
        expect(cause, `seed ${seed}: no row for ${key}`).toBeDefined();
        expect(say(p, cause!), `seed ${seed}`).not.toContain("assumed");
        expect(cause!.filter(c => c.kind !== "asPlanned").length, `seed ${seed}: ${say(p, cause!)}`).toBeLessThanOrEqual(least);
        ways++;
      }
      const ran = stepsRun(outcomes(p).map(o => o.sim));
      expect([...assumable(p)].filter(id => !ran.has(id)), `seed ${seed}: steps no row runs`).toEqual([]);
    }
    expect(ways).toBeGreaterThan(30);
  });
  it("at the limit, nothing real is left out for an assumption", () => {
    const sided = (p: Project, n: number) => { for (let i = 0; i < n; i++) { let side: string; [p, side] = add(p, "pickBySide"); [p] = add(p, "wait", undefined, side, "a"); } return p; };
    const causes = (p: Project) => outcomes(p).map(o => say(p, o.cause)), few = sided(branchAfterTip(), 30), got = causes(few);
    expect(got).toHaveLength(LIMIT);
    expect(got.filter(c => !c.includes("assumed"))).toEqual(causes(branchAfterTip()));

    const far = robot(sided(line("look", "pickByHive", "look", "pickByHive", "look", "pickByHive", "look", "pickByHive", "look", "pickByHive", "look", "pickByHive"), 1), { hiveLookMaxMm: 200 }), list = outcomes(far);
    expect(list).toHaveLength(LIMIT); // of the 64 ways to misread six looks
    expect(list.some(o => say(far, o.cause).includes("assumed"))).toBe(false);
    expect(neverRuns(far, list)).toEqual([]);
  });
  it.each([["branchAfterTip", branchAfterTip], ["nested", nested], ["twice", twice]])("%s: every cause leads where its row says, and still holds", (_, make) => {
    const p = make(), before = structuredClone(p), list = outcomes(p);
    for (const o of list) for (const cause of [o.cause, ...o.also]) {
      const sim = simulate(p, optsOf(cause));
      expect(way(sim)).toBe(way(o.sim));
      expect(holds(p, sim, cause)).toBe(true);
    }
    for (const o of list) expect(o.opts).toEqual(optsOf(o.cause));
    expect(p).toEqual(before);
  });
});

describe("a cause being tested", () => {
  const p = branchAfterTip(), still = (q: Project, cause: Cause[]) => holds(q, simulate(q, optsOf(cause)), cause);
  const miss = (balls: number): Cause[] => [{ kind: "miss", stepId: id(p, "shoot2"), balls }];

  it("withMiss sets one shot's misses beside the rest, and none left is the plan", () => {
    const other: Cause = { kind: "miss", stepId: id(p, "shoot1"), balls: 2 }, s = id(p, "shoot2");
    expect(withMiss([{ kind: "asPlanned" }], s, 1)).toEqual(miss(1));
    expect(withMiss([...miss(1), other], s, 3)).toEqual([other, ...miss(3)]);
    expect(withMiss(miss(1), s, 0)).toEqual([{ kind: "asPlanned" }]);
  });
  it("a miss needs its shot and the balls to miss", () => {
    expect(still(params(p, "drive1", { finalRadiusMm: 60 }), miss(4))).toBe(true);
    expect(still(removeStep(p, id(p, "shoot2")), miss(1))).toBe(false);
    expect(still(removeStep(p, id(p, "intake1")), miss(1))).toBe(false); // nothing left to shoot
  });
  it("a blind camera needs a look, and a misread one that is too far from a Cell that is up", () => {
    const blind: Cause[] = [{ kind: "blind", stepId: id(p, "pickByHive1"), look: id(p, "look1") }], look = id(p, "look1"), far: Cause[] = [...miss(1), { kind: "misread", stepId: look }];
    expect([still(p, blind), still(removeStep(p, look), blind)]).toEqual([true, false]);
    expect([still(p, far), still(clear(p), far), still(p, far.slice(1))]).toEqual([true, false, false]);
  });
  it("an assumption needs its branch to go that way", () => {
    const q = clear(early()), pick = id(q, "pickByHive1"), down: Cause[] = [{ kind: "assumed", stepId: pick, side: "b", look: id(q, "look1") }];
    expect([still(q, down), still(removeStep(q, id(q, "look1")), down)]).toEqual([true, false]);
  });
});

describe("dependencies the outcomes show", () => {
  it("neverRuns gives the outermost steps no outcome reaches", () => {
    const names = (r: Project) => neverRuns(r, outcomes(r)).map(s => s.name);
    let late: Project, group: string;
    [late] = add(shootOnly(), "wait", s => { s.params.ms = 30000; });
    [late, group] = add(late, "section");
    [late] = add(late, "wait", undefined, group);
    expect(names(late)).toEqual(["section1"]);
    expect(names(branchAfterTip())).toEqual([]);
    expect(names(fourBranches())).toEqual([]);
    const blindPick = newStep(fourBranches(), "pickByHive"), four = insertStep(fourBranches(), null, null, 0, blindPick); // before any look
    expect(names(add(four, "wait", s => { s.name = "unreached"; }, blindPick.id, "b")[0])).toEqual(["unreached"]);
    expect(names(nested())).toEqual(["hiveDownWait", "cycA", "cycB"]); // no look before its branch, and a loop
  });
  it("picksWithoutLook gives HIVE branches with no look before them, in their list or above", () => {
    const p = branchAfterTip(), pick = named(p, "pickByHive1") as Branching;
    expect(picksWithoutLook(p)).toEqual([]);
    expect(picksWithoutLook(removeStep(p, id(p, "look1"))).map(s => s.id)).toEqual([pick.id]);
    const [inner] = add(p, "pickByHive", undefined, pick.id, "a");
    expect(picksWithoutLook(inner)).toEqual([]);
  });
});

it("the words for each cause", () => {
  const p = twice(), at = (name: string) => id(p, name), miss: Cause = { kind: "miss", stepId: at("shoot2"), balls: 1 };
  expect(outcomes(p).slice(0, 2).map(o => outcomeTitle(p, o))).toEqual(["As planned", "shoot2 misses 1 ball, Cell A stays up"]);
  expect(causeText(p, [miss, { kind: "misread", stepId: at("look1") }])).toBe("shoot2 misses 1 ball, and look1 is too far away and reads Cell A as down");
  expect(causeText(branchAfterTip(), [{ kind: "blind", stepId: "x", look: "y" }])).toBe("Camera can't see the HIVE");
  expect(causeText(p, [miss, { kind: "blind", stepId: at("pickByHive2"), look: at("look2") }])).toBe("shoot2 misses 1 ball, and the camera can't see the HIVE before pickByHive2");
  expect(causeText(p, [miss, { kind: "misread", stepId: at("look1") }, { kind: "blind", stepId: at("pickByHive2"), look: at("look2") }]))
    .toBe("shoot2 misses 1 ball, look1 is too far away and reads Cell A as down, and the camera can't see the HIVE before pickByHive2");
  const unseen = (look: string): Cause => ({ kind: "blind", stepId: at("pickByHive2"), look });
  expect(causeText(p, [unseen(at("look2")), unseen(at("look1"))])).toBe("Camera can't see the HIVE before pickByHive2");
  expect(causeText(p, [{ kind: "assumed", stepId: at("pickByHive1"), side: "b" }])).toBe("Assuming Cell A is down at pickByHive1");
});
