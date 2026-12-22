import { findStep, insertStep, newProject, newStep, removeStep, updateStep } from "../src/model/project";
import { trips } from "../src/model/trips";
import type { Project, Step, StepKind } from "../src/model/types";
import { simulate } from "../src/sim/simulate";
import { depLabel, stepSummary } from "../src/ui/labels";
import { buildRows, fold, insertTarget, insertTime, landingTrip, moveTo, openKeys, sideAt, unfold, type Row } from "../src/ui/tree";
import { branchAfterTip, flowerTrip, nested, tipOnce } from "./fixtures/projects";

const P = newProject("T");
const make = (kind: StepKind, cfg: (s: any) => void = () => {}): Step => { const s = newStep(P, kind); cfg(s); return s; };
const project = (...steps: Step[]): Project => steps.reduce((p, s) => insertStep(p, null, null, p.steps.length, s), P);
const named = (p: Project, name: string): Step => {
  let hit: Step | undefined;
  const look = (list: Step[]): void => list.forEach(s => { if (s.name === name) hit = s; if (s.kind === "section") look(s.children); if ("branches" in s) { look(s.branches.a); look(s.branches.b); } });
  look(p.steps);
  return hit!;
};
const everything = { has: () => true } as unknown as Set<string>;
const rowsOf = (p: Project, open: Set<string> = everything): Row[] => buildRows(p, simulate(p), trips(p), open);
/** `depth label` per row, which is all the list shows of the structure. */
const outline = (rows: Row[]) => rows.map(r => `${r.depth} ${r.type === "trip" ? `trip ${r.trip} ${r.label}` : r.type === "otherSide" ? `other ${r.side} ${r.count}` : r.type === "branch" ? `${r.step.name} ${r.side}` : r.step.name}`);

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

describe("buildRows", () => {
  it("groups consecutive trips", () => {
    expect(outline(rowsOf(tipOnce()))).toEqual(["0 trip 1 Preload", "1 shoot1", "0 trip 2 Garden", "1 drive1", "1 intake1", "1 shoot2"]);
  });
  it("closed groups hide steps, and a key opens only its own group", () => {
    const p = tipOnce(), closed = rowsOf(p, new Set());
    expect(outline(closed)).toEqual(["0 trip 1 Preload", "0 trip 2 Garden"]);
    expect(outline(rowsOf(p, new Set(["null:null:1"])))).toEqual(["0 trip 1 Preload", "0 trip 2 Garden", "1 drive1", "1 intake1", "1 shoot2"]);
  });
  it("null steps are ungrouped", () => {
    const rows = rowsOf(project(make("shoot"), make("drive")));
    expect(rows.at(-1)).toMatchObject({ type: "step", depth: 0, trip: null, index: 1 });
  });
  it("withPrev after a container shares its group, in list order", () => {
    const section = make("section", s => { s.children = [make("drive"), make("shoot"), make("drive"), make("shoot")]; });
    const rows = rowsOf(project(make("shoot"), section, make("intake", s => { s.after = { mode: "withPrev" }; })));
    const top = rows.filter(r => r.depth === 0), inTwo = rows.filter(r => r.type === "step" && r.owner === null && r.trip === 2);
    expect(top.map(r => r.type === "trip" && r.trip)).toEqual([1, 2]);
    expect(inTwo.map(r => r.type === "step" && r.step.kind)).toEqual(["section", "intake"]);
  });
  it("a collapsed section hides its steps until it holds the selection", () => {
    const start = nested(), id = named(start, "trip").id;
    const p = updateStep(start, id, s => ({ ...s, collapsed: true }));
    expect(outline(rowsOf(p, new Set()))).not.toContain("1 tripWait");
    expect(outline(rowsOf(p, openKeys(p, trips(p), unfold(p, trips(p), [], named(p, "tripWait").id))))).toContain("1 tripWait");
  });
  it("a branch shows one side", () => {
    const p = branchAfterTip(), id = named(p, "pickByHive1").id;
    expect(outline(rowsOf(p)).slice(-3)).toEqual(["0 pickByHive1 b", "1 downWait", "0 other a 1"]);
    const forced = updateStep(p, id, s => ({ ...s, params: { ...s.params, force: "a" } }) as Step);
    expect(outline(rowsOf(forced)).slice(-3)).toEqual(["0 pickByHive1 a", "1 upWait", "0 other b 1"]);
  });
  it("a step that never ran has no start", () => {
    const p = nested(), start = (name: string) => { const r = rowsOf(p).find(r => r.type === "step" && r.step.name === name); return r?.type === "step" ? r.start : undefined; };
    expect(start("shoot1")).toBe(0);
    expect(start("cycA")).toBeNull();
  });
});

describe("open groups", () => {
  const shown = (p: Project, opened: string[]) => rowsOf(p, openKeys(p, trips(p), opened)).flatMap(r => r.type === "step" ? [r.step.id] : []);
  const deep = project(make("shoot"), make("section", s => { s.id = "sec"; s.children = [make("drive"), make("shoot", s => { s.id = "deep"; })]; }));
  const inner = (p: Project, opened: string[]) => rowsOf(p, openKeys(p, trips(p), opened)).find(r => r.type === "trip" && r.owner === "sec")!;

  it("showing a step opens every group on the way to it, and no other", () => {
    expect(shown(deep, unfold(deep, trips(deep), [], "deep"))).toEqual(["sec", ...(deep.steps[1] as any).children.map((s: Step) => s.id)]);
  });
  // Trip 1 is a shot; trip 2 is a drive, a wait and a shot.
  const two = project(make("shoot"), make("drive"), make("wait"), make("shoot")), [shot, ...trip] = two.steps.map(s => s.id) as [string, ...string[]];
  const opened = unfold(two, trips(two), [], trip[0]!);

  it("a trip stays open when any one of its steps is deleted, and when that is undone", () => {
    for (const id of trip.slice(0, 2)) expect(shown(removeStep(two, id), opened)).toEqual(trip.filter(x => x !== id));
    expect(shown(two, opened)).toEqual(trip);
  });
  it("folding an inner trip leaves the outer one open", () => {
    const opened = unfold(deep, trips(deep), [], "deep"), row = inner(deep, opened);
    expect(shown(deep, fold(opened, row.type === "trip" ? row.stepIds : []))).toEqual(["sec"]);
  });
  it("moving the first step out of an open trip leaves that trip open", () => {
    const q = moveTo(two, trip[0]!, { owner: null, branch: null, index: 0 });
    expect(shown(q, opened)).toEqual([trip[0], shot, trip[1], trip[2]]);
  });
  it("a step that joins a folded trip stays in sight", () => {
    const p = tipOnce(), [shoot1, drive, intake, shoot2] = p.steps.map(s => s.id) as [string, string, string, string];
    const q = removeStep(p, drive); // the intake now starts with shoot1, so it is in trip 1
    expect(trips(q).get(intake)).toBe(1);
    expect(shown(q, unfold(p, trips(p), [], drive))).toEqual([shoot1, intake, shoot2]);
  });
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
    expect(named(q, "shoot2").after).toEqual({ mode: "none" });
    expect(() => simulate(q)).not.toThrow();
  });
});

it("sideAt names the side around a place, from inside a group too", () => {
  const p = nested(), hive = named(p, "hive").id, group = make("section"), at = (owner: string | null, branch: "a" | "b" | null = null) => sideAt(p, { owner, branch, index: 0 });
  expect([at(null), at(named(p, "trip").id), at(hive, "b")]).toEqual([null, null, "Down side"]);
  expect(sideAt(insertStep(p, hive, "a", 0, group), { owner: group.id, branch: null, index: 0 })).toBe("Up side");
});
