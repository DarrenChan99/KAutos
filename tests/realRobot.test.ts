import runs from "./fixtures/drivenRuns.json";
import { insertStep, newProject, newStep } from "../src/model/project";
import type { Project, Step, StepKind } from "../src/model/types";
import { AS_TUNED, MEASURED, Motors, type MotorModel } from "../src/sim/pursuit";
import { simulate } from "../src/sim/simulate";

/** How far the model is from where the robot was, in mm (RMS), given the volts it had. */
function off(model: MotorModel, samples: number[][]): number {
  const motors = new Motors(model);
  let at = { x: 0, y: 0, theta: 0 }, sum = 0;
  samples.forEach(([t, mm], i) => {
    const before = samples[i - 1];
    if (before) at = motors.move(at, Array(4).fill(before[2]!), t! - before[0]!);
    sum += (at.x - mm!) ** 2;
  });
  return Math.sqrt(sum / samples.length);
}

// drivenRuns.json is what the robot did: [seconds, mm driven, volts] from its DriveSysIdTuner log of 2026-12-24.
describe("moves as the real robot did", () => {
  it.each(runs)("$name", ({ samples }) => {
    expect(off(MEASURED, samples)).toBeLessThan(30);
  });
  it("better than what the follower is tuned with", () => {
    const all = (m: MotorModel) => Math.hypot(...runs.map(r => off(m, r.samples)));
    expect(all(MEASURED)).toBeLessThan(all(AS_TUNED) / 2);
  });
});

const auto = (start: Project["start"], ...steps: [StepKind, (s: any) => void][]): Project => steps.reduce((p, [kind, cfg]) => {
  const s = newStep(p, kind);
  cfg(s);
  return insertStep(p, null, null, 99, s);
}, { ...newProject("Coasts"), start } as Project);
const to = (x: number, y: number, deg: number) => (s: any) => { s.params.waypoints = [{ x, y, deg }]; s.params.follower = "followPath"; };
const endOf = (p: Project, s: Step) => simulate(p).spans.get(s.id)!.end!;

describe("coasts after a drive", () => {
  it("rolls on a little past where the drive ended, and stops", () => {
    const p = auto({ x: 800, y: 3000, deg: 0 }, ["drive", to(800, 1800, 0)], ["wait", s => { s.params.ms = 3000; }]), { frames } = simulate(p);
    const end = endOf(p, p.steps[0]!) / 20, rolled = (i: number) => frames[end - 1]!.y - frames[i]!.y;
    expect(rolled(end + 25)).toBeGreaterThan(20);
    expect(rolled(end + 25)).toBeLessThan(60);
    expect(frames[end + 50]!.y).toBe(frames[end + 25]!.y);
  });
  it("is stopped by a wall", () => {
    const p = auto({ x: 800, y: 1500, deg: 180 }, ["drive", to(240, 1500, 180)], ["wait", s => { s.params.ms = 3000; }]), { frames } = simulate(p);
    const end = endOf(p, p.steps[0]!) / 20;
    expect(frames[end + 50]!.x).toBeGreaterThanOrEqual(Math.min(frames[end - 1]!.x, p.robot.length / 2) - 1e-6);
  });
  it("is stopped by the Flower it pushed into", () => {
    const p = auto({ x: 1191, y: 900, deg: 90 }, ["flower", s => { s.params.follower = "followPath"; }]), { frames } = simulate(p), end = endOf(p, p.steps[0]!) / 20;
    expect(frames[end]!.y).toBeCloseTo(frames[end - 5]!.y, 6);
  });
});
