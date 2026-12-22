import { updateStep } from "../src/model/project";
import type { Project } from "../src/model/types";
import { outcomes, PLAN, type Cause } from "../src/sim/outcomes";
import { testing, type TestAction, type Testing } from "../src/ui/testing";
import { branchAfterTip } from "./fixtures/projects";

const auto = branchAfterTip(), list = outcomes(auto), found = { auto, list }, miss = list[1]!.cause;
const plan: Testing = { test: null, tour: null, playing: false };
const after = (s: Testing, ...actions: TestAction[]) => actions.reduce((s, a) => testing(s, a, auto), s);
const touring = after(plan, { type: "playAll", found });
const forced = (p: Project) => updateStep(p, p.steps.at(-1)!.id, s => s.kind === "pickByHive" ? { ...s, params: { ...s.params, force: "a" } } : s);

describe("testing", () => {
  it("runs a cause and goes back to the plan, which is no test", () => {
    const on = after(plan, { type: "test", cause: miss });
    expect(on).toEqual({ ...plan, test: miss });
    expect([after(on, { type: "test", cause: null }), after(on, { type: "test", cause: PLAN })]).toEqual([plan, plan]);
  });
  it("tests the plan where a chosen side is in its way", () => {
    expect(testing(plan, { type: "test", cause: PLAN }, forced(auto)).test).toEqual(PLAN);
  });
  it("a cause chosen while playing plays on", () => {
    expect(after(plan, { type: "play", on: true }, { type: "test", cause: miss })).toEqual({ test: miss, tour: null, playing: true });
  });
  it("Play all goes through the list and stays on the last one", () => {
    expect(touring).toEqual({ test: null, tour: { list, at: 0 }, playing: true });
    const ends = list.slice(1).map((_, i) => after(touring, ...Array<TestAction>(i + 1).fill({ type: "played" })));
    expect(ends.map(s => [s.tour?.at, s.test, s.playing])).toEqual(list.slice(1).map((o, i) => [i + 1, o.cause, true]));
    expect(after(ends.at(-1)!, { type: "played" })).toEqual({ test: list.at(-1)!.cause, tour: null, playing: false });
  });
  it("a cause chosen during Play all stops it, from its first run on", () => {
    for (const s of [touring, after(touring, { type: "played" })]) expect(after(s, { type: "test", cause: miss })).toEqual({ test: miss, tour: null, playing: false });
  });
  it("Play all can be paused and goes on", () => {
    const paused = after(touring, { type: "play", on: false });
    expect(paused.tour).toBe(touring.tour);
    expect(after(paused, { type: "play", on: true })).toEqual(touring);
  });
  it("won't play a list worked out before the last edit", () => {
    expect(testing(plan, { type: "playAll", found }, structuredClone(auto))).toBe(plan);
    expect(after(plan, { type: "playAll", found: null })).toBe(plan);
  });
  it("an edit ends Play all but not the test", () => {
    const s = after(touring, { type: "played" }, { type: "edited" });
    expect([s.test, s.tour]).toEqual([list[1]!.cause, null]);
  });
  it("a cause that can't happen any more gives the plan, unless another was chosen since", () => {
    const on = after(plan, { type: "test", cause: miss }), old: Cause[] = [{ kind: "miss", stepId: "gone", balls: 1 }];
    expect(after(on, { type: "lost", test: miss })).toEqual(plan);
    expect(after(on, { type: "lost", test: old })).toBe(on);
  });
  it("another auto starts afresh", () => {
    expect(after(touring, { type: "played" }, { type: "opened" })).toEqual(plan);
  });
});
