import { findStep, insertStep, newProject, newStep, removeStep, updateStep, walk } from "../src/model/project";
import type { Branching, Project, Step, StepKind } from "../src/model/types";
import { holds, LIMIT, neverRuns, optsOf, outcomes, picksWithoutLook, withMiss, type Cause, type Outcome } from "../src/sim/outcomes";
import { simulate } from "../src/sim/simulate";
import { causeText, outcomeTitle } from "../src/ui/labels";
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
const robot = (p: Project, v: Partial<Project["robot"]>): Project => ({ ...p, robot: { ...p.robot, ...v } });
/** The camera can judge from anywhere, so no look is misread. */
const clear = (p: Project) => robot(p, { hiveLookMaxMm: 5000 });

const say = (p: Project, cause: Cause[]) => cause.map(c => c.kind === "asPlanned" ? "plan" : `${c.kind} ${findStep(p, c.stepId)!.step.name}${c.kind === "miss" ? ` ${c.balls}` : c.kind === "assumed" ? ` ${c.side}` : ""}`).join(" + ");
const sides = (o: Outcome) => o.picks.map(k => k.side).join("");
/** What gives each row: the sides it takes, its cause, and any others. */
const table = (p: Project) => Object.fromEntries(outcomes(p).map(o => [sides(o), [o.cause, ...o.also].map(c => say(p, c))]));

/** 4 + 4 balls, a look, a branch: twice over. */
const twice = () => { let p = branchAfterTip(), pick: string; [p] = add(p, "look"); [p, pick] = add(p, "pickByHive"); [p] = add(p, "wait", undefined, pick, "a"); return p; };
/** A look and a branch before anything is shot. */
const early = () => { let p = newProject("Early"); [p] = add(p, "look"); [p] = add(p, "pickByHive"); return p; };

describe("outcomes", () => {
  it("4 + 4 balls, a look and a branch: as planned, or one miss, or a camera that sees nothing", () => {
    expect(table(clear(branchAfterTip()))).toEqual({ b: ["plan"], a: ["miss shoot2 1", "miss shoot1 1", "blind pickByHive1"] });
  });
  it("the miss leaves the HIVE as it was and runs the Up side", () => {
    const p = branchAfterTip(), miss = outcomes(p)[1]!;
    expect(miss.sim.score.tips).toBe(0);
    expect([miss.sim.spans.has(id(p, "upWait")), miss.sim.spans.has(id(p, "downWait"))]).toEqual([true, false]);
  });
  it("a look from too far away can hide the miss", () => {
    const p = branchAfterTip(), [plan, miss] = outcomes(p);
    expect(plan!.also.map(c => say(p, c))).toEqual(["miss shoot2 1 + misread look1"]);
    expect(miss!.also).toHaveLength(2);
    expect(table(robot(early(), { hiveLookMaxMm: 200 }))).toEqual({ a: ["plan"], b: ["misread look1"] });
  });
  it("two branches in a row, each with its look", () => {
    expect(table(clear(twice()))).toEqual({ bb: ["plan"], aa: ["miss shoot2 1", "miss shoot1 1", "blind pickByHive1 + blind pickByHive2"], ab: ["blind pickByHive1"], ba: ["assumed pickByHive2 a"] });
  });
  it("branches that share a look can't disagree", () => {
    let p = clear(branchAfterTip());
    [p] = add(p, "pickByHive");
    expect(Object.keys(table(p))).toEqual(["bb", "aa"]);
  });
  it("a nested branch counts only where the run gets to it", () => {
    let p = clear(branchAfterTip());
    [p] = add(p, "pickBySide", undefined, id(p, "pickByHive1"), "a");
    const got = table(p);
    expect(Object.keys(got).sort()).toEqual(["aa", "ab", "b"]);
    expect(got.aa).toEqual(["miss shoot2 1 + assumed pickBySide1 a"]); // the robot is at high y
  });
  it("needs misses in several shots when one shot's aren't enough, from the last one back", () => {
    const p = robot(clear(branchAfterTip()), { tipThreshold: 4 }); // shoot1 tips it, and shoot2 could still do so alone
    expect(table(p).a![0]).toBe("miss shoot2 4 + miss shoot1 1");
  });
  it("a side branch, or a HIVE no shot can turn, is an assumption, and the HIVE agrees with it", () => {
    const [q, side] = add(newProject("T"), "pickBySide");
    expect(table(q)).toEqual({ b: ["plan"], a: ["assumed pickBySide1 a"] });
    expect(outcomes(q)[1]!.picks).toEqual([{ stepId: side, side: "a" }]);

    const p = clear(early()), pick = id(p, "pickByHive1"), [, down] = outcomes(p);
    expect(table(p)).toEqual({ a: ["plan"], b: ["assumed pickByHive1 b"] });
    expect(down!.sim.picks.get(pick)).toEqual({ side: "b", why: "reading", actual: "B" });
    expect(down!.sim.frames.at(-1)!.up).toBe("B");
  });
  it("never assumes what the robot can't see: with no look it only ever takes one side", () => {
    const p = branchAfterTip();
    expect(table(removeStep(p, id(p, "look1")))).toEqual({ a: ["plan"] });
  });
  it("a side chosen for viewing changes nothing", () => {
    const p = branchAfterTip(), forced = params(p, "pickByHive1", { force: "a" });
    expect(table(forced)).toEqual(table(p));
  });
  it("stops at the limit", () => {
    let p = newProject("Many");
    for (let i = 0; i < 6; i++) [p] = add(p, "pickBySide");
    const list = outcomes(p);
    expect(list).toHaveLength(LIMIT);
    expect(new Set(list.map(o => o.key)).size).toBe(LIMIT);
  });
  it.each([["branchAfterTip", branchAfterTip], ["nested", nested], ["twice", twice]])("%s: every cause leads where its row says, and still holds", (_, make) => {
    const p = make(), before = structuredClone(p), list = outcomes(p);
    for (const o of list) for (const cause of [o.cause, ...o.also]) {
      const sim = simulate(p, optsOf(cause));
      expect(Object.fromEntries(sim.chosen)).toEqual(Object.fromEntries(o.picks.map(k => [k.stepId, k.side])));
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
    const blind: Cause[] = [{ kind: "blind", stepId: id(p, "pickByHive1") }], look = id(p, "look1"), far: Cause[] = [...miss(1), { kind: "misread", stepId: look }];
    expect([still(p, blind), still(removeStep(p, look), blind)]).toEqual([true, false]);
    expect([still(p, far), still(clear(p), far), still(p, far.slice(1))]).toEqual([true, false, false]);
  });
  it("an assumption needs its branch to go that way", () => {
    const q = clear(early()), pick = id(q, "pickByHive1"), down: Cause[] = [{ kind: "assumed", stepId: pick, side: "b" }];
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
  expect(causeText(branchAfterTip(), [{ kind: "blind", stepId: "x" }])).toBe("Camera can't see the HIVE");
  expect(causeText(p, [miss, { kind: "blind", stepId: at("pickByHive2") }])).toBe("shoot2 misses 1 ball, and the camera can't see the HIVE before pickByHive2");
  expect(causeText(p, [{ kind: "assumed", stepId: at("pickByHive1"), side: "b" }])).toBe("Assuming Cell A is down at pickByHive1");
});
