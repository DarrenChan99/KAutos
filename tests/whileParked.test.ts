import { insertStep, newProject, newStep, updateStep } from "../src/model/project";
import type { After, Project, Step, StepKind } from "../src/model/types";
import { exportOpMode } from "../src/export/java";
import { autoFile, parseAuto } from "../src/share/autoFile";
import { simulate } from "../src/sim/simulate";

/** A pickup, a look that waits for it, and a branch that waits for both. */
const auto = (look: object = { whileParked: true }, follower: "followPath" | null = "followPath"): Project => {
  let p = newProject("Parked");
  const add = (kind: StepKind, id: string, after: After, params: object) => { const s = { ...newStep(p, kind), id, name: id, after } as Step; Object.assign(s.params, params); p = insertStep(p, null, null, 99, s); };
  add("flower", "pickup", { mode: "prev" }, { flower: 2, intakeTimeMs: 800, intakePose: { x: 482, y: 2392, deg: 0 }, follower: follower ?? undefined });
  add("look", "check", { mode: "custom", ids: ["pickup"] }, { cell: "A", ...look });
  add("pickByHive", "decide", { mode: "custom", ids: ["pickup", "check"] }, { cell: "A" });
  return p;
};
const span = (p: Project, id: string) => simulate(p).spans.get(id)!;

it("a look while parked starts in the Flower, before the pickup is over, and the branch waits for both", () => {
  const p = auto(), pickup = span(p, "pickup"), check = span(p, "check"), sim = simulate(p);
  expect(check.start).toBeGreaterThan(pickup.start);
  expect(check.start).toBeLessThan(pickup.end!);
  const at = sim.frames.filter(f => f.t <= check.start).at(-1)!, end = sim.frames.filter(f => f.t <= pickup.end!).at(-1)!;
  expect(Math.hypot(at.x - end.x, at.y - end.y)).toBeLessThan(5); // it doesn't move any more
  expect(span(p, "decide").start).toBeGreaterThanOrEqual(Math.max(pickup.end!, check.end!));
});
it("without it, or with a pickup by FullFlowerAction, the look waits for the end", () => {
  for (const p of [auto({}), auto({ whileParked: true }, null)]) expect(span(p, "check").start).toBeGreaterThanOrEqual(span(p, "pickup").end!);
});
it("the Java check waits for the push into the Flower instead of the whole pickup", () => {
  const java = exportOpMode(auto());
  expect(java).toContain("MoveStraightPIDAction pickupParked = newFlowerPushIn();");
  expect(java).toMatch(/"pickup", newFlowerPickup\(.*, pickupParked\), delayBeforeStart\);/);
  expect(java).toMatch(/add\(auto, "check", .*, pickupParked\);/);
  expect(java).toMatch(/add\(auto, "decide", .*, pickup, check\);/);
  const plain = exportOpMode(auto({}));
  expect(plain).toMatch(/"pickup", newFlowerPickup\(.*, newFlowerPushIn\(\)\), delayBeforeStart\);/);
  expect(plain).toMatch(/add\(auto, "check", .*, pickup\);/);
  expect(exportOpMode(auto({ whileParked: true }, null))).toMatch(/add\(auto, "check", .*, pickup\);/);
});
it("a file keeps it", () => {
  const p = auto(), r = parseAuto(autoFile(p).text, []);
  expect(r.ok && exportOpMode(r.project)).toBe(exportOpMode(p));
  const q = updateStep(p, "check", s => ({ ...s, params: { ...s.params, whileParked: "yes" } }) as unknown as Step);
  expect(parseAuto(autoFile(q).text, []).ok).toBe(false);
});
it("comes back from the Java, and a push that goes forward is the one the look waits for", () => {
  const facing = updateStep(auto(), "pickup", s => ({ ...s, params: { ...s.params, intakePose: { x: 532, y: 2392, deg: 180 } } }) as Step);
  expect(exportOpMode(facing)).toContain("pickupParked = newFlowerPushInForward();");
  for (const p of [auto(), facing]) {
    const r = parseAuto(exportOpMode(p), []);
    expect(r.ok ? r.project.steps[1]!.params : r.reason).toMatchObject({ whileParked: true });
  }
});
