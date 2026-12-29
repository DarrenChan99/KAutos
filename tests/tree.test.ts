import { findStep, insertStep, newProject, newStep } from "../src/model/project";
import type { Project, Step, StepKind } from "../src/model/types";
import { simulate } from "../src/sim/simulate";
import { depLabel, stepSummary } from "../src/ui/labels";
import { insertTarget, insertTime, landingTrip, moveTo, sideAt } from "../src/ui/tree";
import { branchAfterTip, flowerTrip, nested, tipOnce } from "./fixtures/projects";

const P = newProject("T");
const make = (kind: StepKind, cfg: (s: any) => void = () => {}): Step => { const s = newStep(P, kind); cfg(s); return s; };
const named = (p: Project, name: string): Step => {
  let hit: Step | undefined;
  const look = (list: Step[]): void => list.forEach(s => { if (s.name === name) hit = s; if (s.kind === "section") look(s.children); if ("branches" in s) { look(s.branches.a); look(s.branches.b); } });
  look(p.steps);
  return hit!;
};
it("depLabel", () => {
  const a = make("drive", s => { s.id = "a"; s.name = "a"; }), b = make("wait", s => { s.id = "b"; s.name = "b"; });
  const c = (after: Step["after"]) => { const s = make("wait", s => { s.after = after; }); return depLabel([a, b, s], s); };
  expect(depLabel([a, b], a)).toBe("start");
  expect(c({ mode: "prev" })).toBe("after b");
  expect(c({ mode: "withPrev" })).toBe("with b");
  expect(c({ mode: "custom", ids: ["a", "b"] })).toBe("after a, b");
  expect(c({ mode: "none" })).toBe("start");
});

it("stepSummary", () => {
  const p = flowerTrip(), tip = tipOnce(), hive = nested();
  const of = (q: Project, name: string) => stepSummary(named(q, name), q);
  expect(["shoot1", "shoot2", "pivot1", "arm1", "flower1", "drive1"].map(n => of(p, n))).toEqual(["Cell A", "auto", "back down", "DOWN", "Flower 2", "1 point"]);
  expect(of(tip, "intake1")).toBe("back · until drive1");
  expect(stepSummary(make("intake", s => { s.params.timeMs = 800; }), P)).toBe("back · 800 ms");
  expect(["tripWait", "trip", "hive", "side"].map(n => of(hive, n))).toEqual(["0.2 s", "3 steps", "Cell A", "by side"]);
});

it("landingTrip is the trip a step would join, not the one before the gap", () => {
  const p = tipOnce(), at = (index: number) => landingTrip(p, { owner: null, branch: null, index });
  expect([0, 1, 2, 4].map(at)).toEqual([1, 2, 2, null]);
});

describe("insertTarget", () => {
  const side = () => "b" as const;
  it("goes after the selected step, or after a waypoint's drive", () => {
    const p = tipOnce();
    expect(insertTarget(p, { kind: "step", id: named(p, "intake1").id }, side)).toEqual({ owner: null, branch: null, index: 3, afterName: "intake1" });
    expect(insertTarget(p, { kind: "waypoint", id: named(p, "drive1").id, index: 0 }, side)).toMatchObject({ index: 2, afterName: "drive1" });
  });
  it("stays in the selected step's own list", () => {
    const p = branchAfterTip(), pick = named(p, "pickByHive1").id;
    expect(insertTarget(p, { kind: "step", id: named(p, "upWait").id }, side)).toEqual({ owner: pick, branch: "a", index: 1, afterName: "upWait" });
  });
  it("goes to the end of a selected branch's shown side", () => {
    const p = branchAfterTip(), pick = named(p, "pickByHive1").id;
    expect(insertTarget(p, { kind: "step", id: pick }, side)).toEqual({ owner: pick, branch: "b", index: 1, afterName: "downWait" });
  });
  it("goes to the end when nothing is selected", () => {
    expect(insertTarget(tipOnce(), { kind: "none" }, side)).toEqual({ owner: null, branch: null, index: 4, afterName: "shoot2" });
    expect(insertTarget(P, { kind: "none" }, side)).toEqual({ owner: null, branch: null, index: 0, afterName: null });
  });
});

it("insertTime is when the step before ends, or when the list itself starts", () => {
  const p = nested(), sim = simulate(p), trip = named(p, "trip").id, at = (owner: string | null, index: number) => insertTime(p, sim, { owner, branch: null, index });
  expect(at(null, 0)).toBe(0);
  expect(at(null, 1)).toBe(sim.spans.get(named(p, "shoot1").id)!.end);
  expect(at(trip, 0)).toBe(sim.spans.get(trip)!.start);
  expect(at(null, p.steps.length)).toBeNull(); // cycB never ran
});

describe("moveTo", () => {
  const names = (p: Project) => p.steps.map(s => s.name);
  it("puts a step in the gap it was dropped on, whichever way it moved", () => {
    const p = tipOnce(), id = (n: string) => named(p, n).id, top = (index: number) => ({ owner: null, branch: null, index });
    expect(names(moveTo(p, id("shoot1"), top(2)))).toEqual(["drive1", "shoot1", "intake1", "shoot2"]);
    expect(names(moveTo(p, id("shoot2"), top(1)))).toEqual(["shoot1", "shoot2", "drive1", "intake1"]);
  });
  it("leaves the project alone when the step is dropped beside itself", () => {
    const p = tipOnce(), id = named(p, "drive1").id;
    for (const index of [1, 2]) expect(moveTo(p, id, { owner: null, branch: null, index })).toBe(p);
  });
  it("refuses to put a container inside itself", () => {
    const p = nested(), trip = named(p, "trip").id, hive = named(p, "hive").id;
    expect(moveTo(p, trip, { owner: trip, branch: null, index: 0 })).toBe(p);
    expect(moveTo(p, trip, { owner: hive, branch: "a", index: 0 })).toBe(p);
    expect(moveTo(p, hive, { owner: hive, branch: "b", index: 1 })).toBe(p);
  });
  it("a step leaving its list takes no sibling references and leaves none behind", () => {
    const p = tipOnce(), section = make("section");
    const q = moveTo(insertStep(p, null, null, 4, section), named(p, "drive1").id, { owner: section.id, branch: null, index: 0 });
    expect(findStep(q, named(p, "drive1").id)!.parent!.id).toBe(section.id);
    expect(named(q, "intake1")).not.toHaveProperty("params.stopAfter");
    expect(named(q, "shoot2").after).toEqual({ mode: "custom", ids: [named(p, "shoot1").id] }); // what the drive waited for
    expect(() => simulate(q)).not.toThrow();
  });
});

it("sideAt names the side around a place, from inside a group too", () => {
  const p = nested(), hive = named(p, "hive").id, group = make("section"), at = (owner: string | null, branch: "a" | "b" | null = null) => sideAt(p, { owner, branch, index: 0 });
  expect([at(null), at(named(p, "trip").id), at(hive, "b")]).toEqual([null, null, "Down side"]);
  expect(sideAt(insertStep(p, hive, "a", 0, group), { owner: group.id, branch: null, index: 0 })).toBe("Up side");
});
