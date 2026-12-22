import { insertStep, newProject, newStep } from "../src/model/project";
import { trips } from "../src/model/trips";
import type { Project, Step, StepKind } from "../src/model/types";
import { simulate } from "../src/sim/simulate";
import { tripLabel } from "../src/ui/labels";
import { endT, nextStart, stepStarts, stopT, timelineBlocks } from "../src/ui/blocks";
import { branchAfterTip, longWait, tipOnce } from "./fixtures/projects";

const P = newProject("T");
const make = (kind: StepKind, cfg: (s: any) => void = () => {}): Step => { const s = newStep(P, kind); cfg(s); return s; };
const withPrev = (s: any) => { s.after = { mode: "withPrev" }; };
const drive = (x: number, y: number) => make("drive", s => { s.params.waypoints = [{ x, y, deg: 0 }]; });
const project = (...steps: Step[]): Project => steps.reduce((p, s) => insertStep(p, null, null, p.steps.length, s), P);
const run = (p: Project) => { const sim = simulate(p); return { sim, blocks: timelineBlocks(p, sim, trips(p)) }; };

describe("timelineBlocks", () => {
  it("blocks merge consecutive trips", () => {
    const p = tipOnce(), { sim, blocks } = run(p);
    const [shoot1, drive1, intake1, shoot2] = p.steps.map(s => s.id) as [string, string, string, string];
    expect(blocks.map(b => [b.label, b.stepIds])).toEqual([["Trip 1 · Preload", [shoot1]], ["Trip 2 · Garden", [drive1, intake1, shoot2]]]);
    expect(blocks[1]!.a).toBe(sim.spans.get(drive1)!.start);
    expect(blocks[1]!.b).toBe(sim.spans.get(shoot2)!.end);
    expect(blocks[1]!.ticks).toContain(sim.spans.get(shoot2)!.start);
    expect(blocks[1]!.hit).toBeNull();
  });
  it("never reorders", () => {
    const section = make("section", s => { s.children = [drive(700, 3000), make("shoot"), drive(787, 3418), make("shoot")]; });
    const { blocks } = run(project(make("shoot"), section, make("intake", s => { withPrev(s); s.params.timeMs = 100; })));
    expect(blocks.map(b => b.trip)).toEqual([1, 2, 3, 2]);
  });
  it("cut shows as hit", () => {
    expect(run(longWait()).blocks[0]!.hit![0]).toBe(27300);
  });
  it("branch follows chosen side", () => {
    const p = branchAfterTip(), labels = run(p).blocks.map(b => b.label);
    expect(labels).toContain("downWait");
    expect(labels).not.toContain("upWait");
  });
  it("steps after the last shot keep their own names, and share a block only while they overlap", () => {
    const wait = (name: string, cfg = (_: any) => {}) => make("wait", s => { s.name = name; cfg(s); });
    const { blocks } = run(project(wait("one"), wait("beside", withPrev), wait("two")));
    expect(blocks.map(b => [b.label, b.stepIds.length])).toEqual([["one", 2], ["two", 1]]);
  });
});

it("nextStart", () => {
  const p = tipOnce(), starts = stepStarts(p, simulate(p));
  expect(starts[0]).toBe(0);
  expect(nextStart(starts, 0, 1)).toBe(starts[1]);
  expect(nextStart(starts, starts[1]!, -1)).toBe(0);
  expect(nextStart(starts, 0, -1)).toBe(0);
  expect(nextStart(starts, 29000, 1)).toBe(29000);
});

it("Previous and Next stop only where one of the auto's own steps starts", () => {
  const d = drive(700, 3000), long = make("wait", s => { withPrev(s); s.params.ms = 5000; });
  const p = project(d, long, make("intake", s => { withPrev(s); s.params.stopAfter = d.id; }), make("section", s => { s.after = { mode: "custom", ids: [long.id] }; s.children = [make("wait"), make("shoot")]; }));
  const sim = simulate(p), stop = [...sim.spans.values()].find(s => s.stepId.endsWith(":stop"))!.start;
  expect(stop).toBeLessThan(5000); // the generated end of the intake falls inside the long wait
  expect(stepStarts(p, sim)).toEqual([0, 5000, 5500]);
});

it("tripLabel", () => {
  const flower = make("flower", s => { s.params.flower = 2; });
  const shootAt = (target: string) => make("shoot", s => { s.params.target = target; });
  expect(tripLabel([flower])).toBe("Flower 2");
  expect(tripLabel([make("shoot")])).toBe("Preload");
  expect(tripLabel([make("drive"), make("intake"), make("shoot")])).toBe("Garden");
  expect(tripLabel([make("drive"), shootAt("B")])).toBe("Cell B");
  expect(tripLabel([make("drive"), shootAt("auto")])).toBe("Shoot");
});

it("playing runs on until the last ball has settled, but not after a run that ends quietly", () => {
  const shot = simulate(tipOnce()), quiet = simulate(project(make("shoot"), make("wait", s => { s.params.ms = 5000; })));
  expect(stopT(shot) - endT(shot)).toBe(200); // the tip
  const p = tipOnce(), missed = simulate(p, { misses: { [p.steps[3]!.id]: 1 } });
  expect(stopT(missed) - endT(missed)).toBe(800); // the Miss label
  const plain = simulate(project(make("shoot")));
  expect(stopT(plain) - endT(plain)).toBe(120); // the ball
  expect(stopT(quiet)).toBe(endT(quiet));
  expect(stopT(simulate({ ...project(make("shoot")), startDelayMs: 28000, forceParkMsLeft: 0 }))).toBe(30000);
});
