import { simulate, type Frame } from "../src/sim/simulate";
import { insertStep, newProject, newStep } from "../src/model/project";
import type { Project, Step } from "../src/model/types";
import { shootOnly, tipOnce } from "./fixtures/projects";

/** Append steps (configured by `cfg`) after the project's existing ones, each starting when the previous ends. */
function withSteps(p: Project, ...specs: [Step["kind"], (s: any) => void][]): { p: Project; steps: Step[] } {
  const steps: Step[] = [];
  for (const [kind, cfg] of specs) {
    const s = newStep(p, kind);
    cfg(s);
    p = insertStep(p, null, null, Number.MAX_SAFE_INTEGER, s);
    steps.push(s);
  }
  return { p, steps };
}
const at = (frames: Frame[], t: number) => frames[t / 20]!;
const startDown = (side: "front" | "back") => [["pivot", (s: any) => { s.params = { side, pos: "down" }; }]] as [Step["kind"], (s: any) => void][];

describe("mechanism state", () => {
  it("starts stowed", () => {
    const f = simulate(shootOnly()).frames[0]!;
    expect([f.front, f.back, f.arm]).toEqual([{ down: false, running: false }, { down: false, running: false }, "UP"]);
  });

  it("intake lowers and runs; its stop leaves the pivot down", () => {
    const p = tipOnce(), r = simulate(p);
    const intake = r.spans.get(p.steps[2]!.id)!;
    const mid = at(r.frames, Math.floor((intake.start + intake.end!) / 2 / 20) * 20);
    expect([mid.back.down, mid.back.running, mid.front.running]).toEqual([true, true, false]);
    const after = at(r.frames, intake.end! + 100);
    expect([after.back.down, after.back.running]).toEqual([true, false]);
  });

  it("pivot down lasts pivotMs", () => {
    const { p, steps } = withSteps(newProject(), ...startDown("back"));
    const r = simulate(p), sp = r.spans.get(steps[0]!.id)!;
    expect(sp.end! - sp.start).toBe(400);
    expect(at(r.frames, sp.end! - 20).back.down).toBe(false);
    expect(at(r.frames, sp.end!).back.down).toBe(true);
  });

  it("pivot up with the arm DOWN lifts the arm first: servoMs + pivotMs", () => {
    const { p, steps } = withSteps(newProject(),
      ["arm", s => { s.params = { pos: "DOWN" }; }],
      ...startDown("back"),
      ["pivot", s => { s.params = { side: "back", pos: "up" }; }]);
    const r = simulate(p), sp = r.spans.get(steps[2]!.id)!;
    expect(sp.end! - sp.start).toBe(700);
    expect(at(r.frames, sp.start + 100).arm).toBe("DOWN");
    const end = at(r.frames, sp.end!);
    expect([end.arm, end.back.down]).toEqual(["UP", false]);
  });

  it("front pivot up leaves a DOWN arm alone", () => {
    const { p, steps } = withSteps(newProject(),
      ["arm", s => { s.params = { pos: "DOWN" }; }],
      ["pivot", s => { s.params = { side: "front", pos: "up" }; }]);
    const r = simulate(p), sp = r.spans.get(steps[1]!.id)!;
    expect(sp.end! - sp.start).toBe(400);
    expect(at(r.frames, sp.end!).arm).toBe("DOWN");
  });

  it("arm step sets the arm when it finishes", () => {
    const { p, steps } = withSteps(newProject(), ["arm", s => { s.params = { pos: "HOVER" }; }]);
    const r = simulate(p), sp = r.spans.get(steps[0]!.id)!;
    expect(at(r.frames, sp.end! - 20).arm).toBe("UP");
    expect(at(r.frames, sp.end!).arm).toBe("HOVER");
  });

  it("flower arm goes DOWN 1 s after the step starts, then HOVER and DOWN, without waiting for the drive there", () => {
    const { p, steps } = withSteps(newProject(), ["flower", s => { s.params.flower = 2; }]);
    const r = simulate(p), sp = r.spans.get(steps[0]!.id)!;
    const during = r.frames.filter(f => f.t >= sp.start && f.t <= sp.end!), from = (arm: Frame["arm"]) => during.find(f => f.arm === arm)!.t - sp.start;
    expect([from("DOWN"), from("HOVER")]).toEqual([1000, 1000 + p.robot.servoMs]);
    expect(during.filter(f => f.arm === "HOVER")).toHaveLength(p.robot.servoMs / 20);
    expect(during.some(f => f.back.running)).toBe(true);
    const end = at(r.frames, sp.end!);
    expect([end.arm, end.back.down, end.back.running]).toEqual(["DOWN", true, false]);
  });

  it("a flower that is over sooner stops its intake, then waits for the arm's three moves", () => {
    const there = { x: 463.5, y: 2400.3, deg: 0 };
    const { p, steps } = withSteps({ ...newProject(), start: there }, ["flower", s => { s.params.flower = 2; s.params.intakeTimeMs = 0; }]);
    const r = simulate(p), sp = r.spans.get(steps[0]!.id)!, took = r.events.find(e => e.type === "flower")!.t;
    expect(sp.end! - sp.start).toBe(1000 + 3 * p.robot.servoMs);
    expect(took).toBeLessThan(sp.end!);
    expect(at(r.frames, took).back.running).toBe(false);
  });

  it("a flower for both intakes lowers and runs the front one too, and stops it", () => {
    const { p, steps } = withSteps(newProject(), ["flower", s => { s.params.flower = 2; s.params.flowerSideOnly = false; }]);
    const r = simulate(p), sp = r.spans.get(steps[0]!.id)!, both = { down: true, running: true };
    expect(at(r.frames, sp.start)).toMatchObject({ front: both, back: both });
    expect(at(r.frames, sp.end!)).toMatchObject({ front: { down: true, running: false }, back: { down: true, running: false } });
  });

  it("on the way to flower 1 it turns to the robot's wrong heading first, and still ends at the right one", () => {
    const { p, steps } = withSteps({ ...newProject(), start: { x: 1200, y: 1200, deg: 0 } }, ["flower", () => {}]);
    const r = simulate(p), sp = r.spans.get(steps[0]!.id)!, near = r.frames.find(f => f.y < 600)!;
    expect(near.deg).toBeCloseTo(1.57, 1); // 90° in radians, taken as degrees
    expect(Math.abs(at(r.frames, sp.end!).deg - 90)).toBeLessThanOrEqual(15);
  });

  it("a garden ball at the back mouth during a flower is collected by the flower step", () => {
    const base = withSteps(newProject(), ["shoot", s => { s.params.target = "A"; }], ["flower", s => { s.params.flower = 2; }]);
    const flowerId = base.steps[1]!.id;
    const sp = simulate(base.p).spans.get(flowerId)!;
    const f = at(simulate(base.p).frames, sp.end! - 20), th = f.deg * Math.PI / 180;
    const k = -base.p.robot.mouthOffset;
    const p = { ...base.p, field: { ...base.p.field, gardenBalls: [{ x: f.x + k * Math.cos(th), y: f.y + k * Math.sin(th) }] } };
    const hit = simulate(p).events.filter(e => e.type === "collect");
    expect(hit.map(e => e.stepId)).toEqual([flowerId]);
  });
});
