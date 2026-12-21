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

  it("flower arm runs DOWN, HOVER (servoMs), DOWN in parallel with the push-in drive, not the dwell", () => {
    const dwell = 2000;
    const { p, steps } = withSteps(newProject(), ["flower", s => { s.params.flower = 2; s.params.intakeTimeMs = dwell; }]);
    const r = simulate(p), sp = r.spans.get(steps[0]!.id)!;
    const during = r.frames.filter(f => f.t >= sp.start && f.t <= sp.end!);
    const pushStart = during.find(f => f.arm !== "UP")!.t, hover = during.filter(f => f.arm === "HOVER");
    expect(r.spans.get(steps[0]!.id)!.end! - dwell).toBeGreaterThan(hover[0]!.t); // HOVER begins before the dwell starts
    expect(hover[0]!.t - pushStart).toBe(p.robot.servoMs);
    expect(hover).toHaveLength(p.robot.servoMs / 20);
    expect(during.some(f => f.back.running)).toBe(true);
    const end = at(r.frames, sp.end!);
    expect([end.arm, end.back.down, end.back.running]).toEqual(["DOWN", true, false]);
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
