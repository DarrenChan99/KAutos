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

  it("pivot timing", () => {
    // lone Pivot back/down: 400 ms
    let { p, steps } = withSteps(newProject(), ...startDown("back"));
    let r = simulate(p), sp = r.spans.get(steps[0]!.id)!;
    expect(sp.end! - sp.start).toBe(400);
    expect(at(r.frames, sp.end! - 20).back.down).toBe(false);
    expect(at(r.frames, sp.end!).back.down).toBe(true);

    // Pivot back/up with the arm DOWN: servo then pivot, arm ends UP
    ({ p, steps } = withSteps(newProject(),
      ["arm", s => { s.params = { pos: "DOWN" }; }],
      ...startDown("back"),
      ["pivot", s => { s.params = { side: "back", pos: "up" }; }]));
    r = simulate(p);
    sp = r.spans.get(steps[2]!.id)!;
    expect(sp.end! - sp.start).toBe(700);
    expect(at(r.frames, sp.start + 100).arm).toBe("DOWN");
    const end = at(r.frames, sp.end!);
    expect([end.arm, end.back.down]).toEqual(["UP", false]);

    // Pivot front/up leaves a DOWN arm alone
    ({ p, steps } = withSteps(newProject(),
      ["arm", s => { s.params = { pos: "DOWN" }; }],
      ["pivot", s => { s.params = { side: "front", pos: "up" }; }]));
    r = simulate(p);
    sp = r.spans.get(steps[1]!.id)!;
    expect(sp.end! - sp.start).toBe(400);
    expect(at(r.frames, sp.end!).arm).toBe("DOWN");
  });

  it("arm step sets the arm when it finishes", () => {
    const { p, steps } = withSteps(newProject(), ["arm", s => { s.params = { pos: "HOVER" }; }]);
    const r = simulate(p), sp = r.spans.get(steps[0]!.id)!;
    expect(at(r.frames, sp.end! - 20).arm).toBe("UP");
    expect(at(r.frames, sp.end!).arm).toBe("HOVER");
  });

  it("flower leaves the arm down and the back pivot down, stopped, passing through HOVER", () => {
    const { p, steps } = withSteps(newProject(), ["flower", s => { s.params.flower = 2; }]);
    const r = simulate(p), sp = r.spans.get(steps[0]!.id)!;
    const during = r.frames.filter(f => f.t >= sp.start && f.t < sp.end!);
    expect(during.some(f => f.arm === "HOVER")).toBe(true);
    expect(during.some(f => f.back.running)).toBe(true);
    const end = at(r.frames, sp.end!);
    expect([end.arm, end.back.down, end.back.running]).toEqual(["DOWN", true, false]);
  });
});
