import { simulate } from "../src/sim/simulate";
import { World } from "../src/sim/world";
import { insertStep, newProject, newStep, walk } from "../src/model/project";
import type { Project } from "../src/model/types";
import { DEFAULT_POSES, flowerRect } from "../src/field/field";
import { obbCorners, obbOverlapsRect } from "../src/field/geom";
import { branchAfterTip, longWait, shootOnly, tipOnce } from "./fixtures/projects";

const pose = (n: string) => DEFAULT_POSES.find(p => p.name === n)!;
const idOf = (p: Project, name: string) => { let id = ""; walk(p.steps, s => { if (s.name === name) id = s.id; }); return id; };

describe("simulate", () => {
  it("shootOnly: gate + feed, all preload into the up Cell", () => {
    const p = shootOnly(), r = simulate(p);
    const span = r.spans.get(p.steps[0]!.id)!;
    expect([span.start, span.end]).toEqual([0, 2000]);
    const last = r.frames[r.frames.length - 1]!;
    expect(last.held).toBe(0);
    expect([last.up, last.count]).toEqual(["A", 4]);
    // forcePark always runs at 27300, so the robot ends parked (the brief's PARK 0 assumed it never moves).
    expect(r.score).toEqual({ tips: 0, leave: 3, park: 5, total: 8 });
  });

  it("tipOnce: second shot tips the HIVE", () => {
    const r = simulate(tipOnce());
    expect(r.events.filter(e => e.type === "tip")).toHaveLength(1);
    const last = r.frames[r.frames.length - 1]!;
    expect([last.up, last.count, last.tips]).toEqual(["B", 0, 1]);
    expect(r.score.tips).toBe(20);
    expect(r.events.filter(e => e.type === "collect")).toHaveLength(4);
    expect(Math.max(...r.frames.map(f => f.held))).toBeLessThanOrEqual(4);
  });

  it("auto target resolves by robot y", () => {
    for (const [name, cell] of [["ROBOT_START_POS", "A"], ["B_SHOOT_POS", "B"]] as const) {
      const p = newProject("Auto");
      const { x, y, deg } = pose(name);
      p.start = { x, y, deg };
      const r = simulate(insertStep(p, null, null, 0, newStep(p, "shoot")));
      expect(r.events.find(e => e.type === "shot")!.cell).toBe(cell);
    }
  });

  it("force park cuts running steps and parks", () => {
    const p = longWait(), r = simulate(p);
    const span = r.spans.get(p.steps[0]!.id)!;
    expect(span.cut).toBe(true);
    expect(span.end).toBe(27300);
    expect(r.forceParkT).toBe(27300);
    const last = r.frames[r.frames.length - 1]!, park = pose("PARK_POSITION");
    expect(last.t).toBe(30000);
    expect(Math.hypot(last.x - park.x, last.y - park.y)).toBeLessThanOrEqual(50);
    expect(r.score.park).toBe(5);
  });

  it("branch follows the sim's HIVE", () => {
    const p = branchAfterTip(), r = simulate(p), pick = idOf(p, "pickByHive1");
    expect(r.chosen.get(pick)).toBe("b");
    expect(r.spans.has(idOf(p, "downWait"))).toBe(true);
    expect(r.spans.has(idOf(p, "upWait"))).toBe(false);
  });

  it("forcing a branch", () => {
    const p = branchAfterTip(), pick = idOf(p, "pickByHive1");
    const r = simulate(p, { force: { [pick]: "a" } });
    expect(r.chosen.get(pick)).toBe("a");
    expect(r.spans.has(idOf(p, "upWait"))).toBe(true);
    expect(r.spans.has(idOf(p, "downWait"))).toBe(false);
  });

  it("drive starts where the robot is when it starts", () => {
    const p = tipOnce(), r = simulate(p);
    expect(r.driveStarts.get(idOf(p, "drive1"))).toEqual(p.start);
  });

  it("empty section is done at once", () => {
    let p = newProject("Empty");
    p = insertStep(p, null, null, 0, newStep(p, "section"));
    const w = newStep(p, "wait");
    if (w.kind === "wait") w.params.ms = 100;
    p = insertStep(p, null, null, 1, w);
    expect(simulate(p).spans.get(w.id)!.start).toBe(0);
  });

  it("steps on a cycle are disabled and never start", () => {
    let p = newProject("Cycle");
    const a = newStep(p, "wait"), b = newStep(p, "wait");
    b.name = "wait2";
    a.after = { mode: "custom", ids: [b.id] };
    b.after = { mode: "custom", ids: [a.id] };
    p = insertStep(insertStep(p, null, null, 0, a), null, null, 1, b);
    const r = simulate(p);
    expect(r.spans.get(a.id)).toMatchObject({ disabled: true, end: null });
    expect(r.mainDoneT).toBe(0);
  });

  it("flower 2: stalls at the flower face, then takes 4 balls", () => {
    let p = newProject("Flower");
    p = insertStep(p, null, null, 0, newStep(p, "shoot"));   // empties the preload first
    const fl = newStep(p, "flower");
    if (fl.kind !== "flower") throw new Error();
    fl.params.flower = 2;
    p = insertStep(p, null, null, 1, fl);
    const r = simulate(p), span = r.spans.get(fl.id)!, R = p.robot;
    const corners = (f: { x: number; y: number; deg: number }) => obbCorners(f.x, f.y, f.deg, R.length, R.width);
    expect(r.events.find(e => e.type === "flower")!.balls).toBe(4);
    const face = p.field.flowers[1]!.p.x + p.field.flowerSize / 2;          // flower 2 sits on the x = 0 wall
    const end = r.frames.find(f => f.t === span.end)!;
    expect(Math.abs(Math.min(...corners(end).map(c => c.x)) - face)).toBeLessThanOrEqual(1);
    // The trail has one point per driven tick; the push-in is 1000 ms of ticks, the approach the rest (its done tick included).
    const approachMs = (r.trails.get(fl.id)!.length - 1000 / 20 - 1) * 20;
    expect(Math.abs(span.end! - span.start - (approachMs + 1000 + fl.params.intakeTimeMs))).toBeLessThanOrEqual(20);
    // SAT counts touching as overlap and the robot rests on the face, so test against the flower shrunk by 0.5 mm.
    const fr = flowerRect(p.field.flowers[1]!, p.field.flowerSize - 1);
    // Up to the flower's end only: forcePark later turns in place against the flower and clips it (a collision-check matter).
    expect(r.frames.some(f => f.t <= span.end! && obbOverlapsRect(corners(f), fr))).toBe(false);
  });

  it("frames cover 0..30000 every 20 ms", () => {
    const r = simulate(shootOnly());
    expect(r.frames).toHaveLength(1501);
    expect(r.frames[1]!.t).toBe(20);
  });

  it("a warm run is fast", () => {
    simulate(tipOnce());
    const p = tipOnce(), t0 = performance.now();
    simulate(p);
    expect(performance.now() - t0).toBeLessThan(200);
  });
});

describe("World", () => {
  const ball = (id: string, x: number, y: number) => ({ id, x, y, source: "garden" as const, taken: false });

  it("capture reach and capacity", () => {
    const w = new World(newProject());
    w.pose = { x: 1000, y: 1000, theta: 0 };   // back mouth segment at x = 788, y 850..1150
    w.held = 0;
    w.intakeRunning.add("back");
    w.balls = [ball("far", 588, 1000), ball("near", 748, 1000)];
    w.collect(0, "s");
    expect(w.balls.map(b => b.taken)).toEqual([false, true]);
    w.held = 4;
    w.balls = [ball("fifth", 788, 1000)];
    w.collect(20, "s");
    expect(w.balls[0]!.taken).toBe(false);
    expect(w.held).toBe(4);
  });

  it("balls into the down Cell are wasted", () => {
    const w = new World(newProject());
    w.shoot(0, "s", "B");
    expect(w.hive.count).toBe(0);
    expect(w.events[0]).toMatchObject({ type: "shot", cell: "B", wasted: 4 });
  });
});
