import { simulate } from "../src/sim/simulate";
import { World } from "../src/sim/world";
import { insertStep, newProject, newStep, newStepAt, removeStep, updateStep, walk } from "../src/model/project";
import type { Project, Step, StepKind } from "../src/model/types";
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

  it("the approach pose then the garden sweeps up all four balls with the intake Add step gives", () => {
    let p: Project = { ...newProject(), start: pose("B_SHOOT_POS") };
    const add = (s: Step) => { p = insertStep(p, null, null, p.steps.length, s); };
    add(newStep(p, "shoot"));
    const drive = newStep(p, "drive") as Extract<Step, { kind: "drive" }>;
    drive.params.waypoints = ["GARDEN_APPROACH_POS", "GARDEN_POS"].map(n => { const { name, ...at } = pose(n); return { ...at, pose: name }; });
    add(drive);
    add(newStepAt(p, null, null, 2, "intake"));
    expect(simulate(p).events.filter(e => e.type === "collect")).toHaveLength(4);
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
    w.mech.back.running = true;
    w.balls = [ball("far", 588, 1000), ball("near", 748, 1000)];
    w.collect(0, "s");
    expect(w.balls.map(b => b.taken)).toEqual([false, true]);
    w.held = 4;
    w.balls = [ball("fifth", 788, 1000)];
    w.collect(20, "s");
    expect(w.balls[0]!.taken).toBe(false);
    expect(w.held).toBe(4);
  });

});

describe("shots, ball by ball", () => {
  const at = (r: ReturnType<typeof simulate>, t: number) => r.frames[t / 20]!;
  const shotOf = (r: ReturnType<typeof simulate>, id: string) => r.events.find(e => e.type === "shot" && e.stepId === id);

  it("balls leave from the gate's end, spread out, and the last lands as the step ends", () => {
    const p = shootOnly(), r = simulate(p), { launches } = r;
    expect(launches.map(l => [l.ball, l.cell, l.result])).toEqual([0, 1, 2, 3].map(i => [i, "A", "in"]));
    expect(launches[0]).toMatchObject({ leaveT: 800, from: { x: p.start.x, y: p.start.y } });
    expect(launches[3]!.landT).toBe(2000);
    const gaps = launches.slice(1).map((l, i) => l.leaveT - launches[i]!.leaveT);
    expect(Math.min(...gaps)).toBeGreaterThan(0);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(20);
  });

  it("held and count change as each ball lands", () => {
    const r = simulate(shootOnly());
    r.launches.forEach(({ landT }, i) => {
      expect([at(r, landT - 20).held, at(r, landT - 20).count]).toEqual([4 - i, i]);
      expect([at(r, landT).held, at(r, landT).count]).toEqual([3 - i, i + 1]);
    });
  });

  it("a short feed still lands every ball by the step's end", () => {
    const base = shootOnly(), id = base.steps[0]!.id;
    const r = simulate(updateStep(base, id, s => ({ ...s, params: { target: "A", gateMs: 90, shootTimeMs: 130 } }) as typeof s));
    const end = r.spans.get(id)!.end!;
    expect(r.launches).toHaveLength(4);
    for (const l of r.launches) expect(l.leaveT >= 100 && l.leaveT <= l.landT && l.landT <= end).toBe(true);
    expect(r.launches[3]!.landT).toBe(end);
  });

  it("two shots at once don't fire the same ball twice", () => {
    const base = shootOnly(), twin = { ...newStep(base, "shoot"), after: { mode: "none" as const } };
    const r = simulate(insertStep(base, null, null, 1, twin));
    expect(r.launches).toHaveLength(4);
    expect(r.frames.at(-1)!.held).toBe(0);
  });

  it("balls in the air when the run is cut still land, and the rest stay in the robot", () => {
    const base = shootOnly(), r = simulate({ ...base, startDelayMs: 26240 }); // the gate opens 260 ms before force park
    expect(r.launches.length).toBeGreaterThan(0);
    expect(r.launches.length).toBeLessThan(4);
    expect(r.launches.at(-1)!.landT).toBeGreaterThan(r.forceParkT);
    expect([r.frames.at(-1)!.held, r.frames.at(-1)!.count]).toEqual([4 - r.launches.length, r.launches.length]);
  });

  it.each([0, 20])("a %i ms feed lands every ball before the step's totals", ms => {
    const base = shootOnly(), id = base.steps[0]!.id;
    const r = simulate(updateStep(base, id, s => ({ ...s, params: { target: "B", shootTimeMs: ms } }) as typeof s));
    expect(shotOf(r, id)).toMatchObject({ balls: 4, wasted: 4 });
    for (const { landT } of r.launches) expect(at(r, landT).held).toBe(4 - r.launches.filter(l => l.landT <= landT).length);
  });
  it.each([0, 20])("a look right after a %i ms feed sees the tip", ms => {
    const p = branchAfterTip(), q = updateStep(p, idOf(p, "shoot2"), s => ({ ...s, params: { target: "A", shootTimeMs: ms } }) as typeof s);
    const r = simulate({ ...q, robot: { ...q.robot, hiveLookMs: 0 } });
    expect(r.picks.get(idOf(p, "pickByHive1"))).toMatchObject({ side: "b", why: "reading", actual: "B" });
  });

  it("a cut shot that fired gets its totals once, when its last ball is down", () => {
    const base = shootOnly(), id = base.steps[0]!.id, cut = (startDelayMs: number, o: Partial<Project> = {}) => simulate({ ...base, startDelayMs, ...o });
    const r = cut(26240), shots = r.events.filter(e => e.type === "shot");
    expect(shots).toEqual([{ t: r.launches.at(-1)!.landT, stepId: id, type: "shot", cell: "A", balls: r.launches.length, wasted: 0, missed: 0 }]);
    expect(shotOf(cut(27000), id)).toBeUndefined(); // cut before its gate
    expect(shotOf(cut(28800, { forceParkMsLeft: 200 }), id)).toMatchObject({ balls: cut(28800, { forceParkMsLeft: 200 }).launches.length }); // the 30 s end first
  });

  it("balls into the down Cell are wasted", () => {
    const base = shootOnly(), id = base.steps[0]!.id;
    const r = simulate(updateStep(base, id, s => ({ ...s, params: { target: "B" } }) as typeof s));
    expect(r.launches.map(l => l.result)).toEqual(Array(4).fill("wasted"));
    expect(shotOf(r, id)).toMatchObject({ cell: "B", balls: 4, wasted: 4, missed: 0 });
    expect(r.frames.at(-1)).toMatchObject({ held: 0, count: 0 });
  });

  it("one miss, the last ball, leaves 7 and no tip", () => {
    const p = tipOnce(), id = idOf(p, "shoot2"), r = simulate(p, { misses: { [id]: 1 } });
    expect(r.launches.filter(l => l.stepId === id).map(l => l.result)).toEqual(["in", "in", "in", "miss"]);
    expect(shotOf(r, id)).toMatchObject({ balls: 4, wasted: 0, missed: 1 });
    expect(r.frames.at(-1)).toMatchObject({ up: "A", count: 7, tips: 0, held: 0 });
    expect(r.spans).toEqual(simulate(p).spans);
  });
});

describe("looking at the HIVE", () => {
  const pickOf = (p: Project) => idOf(p, "pickByHive1");
  const withoutLook = () => { const p = branchAfterTip(); return removeStep(p, idOf(p, "look1")); };

  it("a look answers soonest when its Cell is up, later when it is down, and takes all its time from too far away", () => {
    const p = branchAfterTip(), near = { ...p, robot: { ...p.robot, hiveLookMaxMm: 5000 } }, miss = { misses: { [idOf(p, "shoot2")]: 1 } };
    const took = (q: Project, o = {}) => { const span = simulate(q, o).spans.get(idOf(p, "look1"))!; return span.end! - span.start; };
    expect([took(near, miss), took(near), took(p)]).toEqual([p.robot.hiveLookMs, p.robot.hiveDownMs, 2000]);
  });
  it("the branch goes by what a look saw", () => {
    const p = branchAfterTip(), r = simulate(p), span = r.spans.get(idOf(p, "look1"))!;
    expect(r.events.find(e => e.type === "look")).toMatchObject({ t: span.end, cell: "A", up: "B" });
    expect(r.picks.get(pickOf(p))).toMatchObject({ side: "b", why: "reading", actual: "B" });
  });
  it("a miss, then a look, picks the other branch", () => {
    const p = branchAfterTip(), r = simulate(p, { misses: { [idOf(p, "shoot2")]: 1 } });
    expect(r.picks.get(pickOf(p))).toMatchObject({ side: "a", why: "reading", actual: "A" });
    expect(r.spans.has(idOf(p, "upWait"))).toBe(true);
  });
  it("without a look the branch picks up, even after a tip", () => {
    const p = withoutLook();
    expect(simulate(p).picks.get(pickOf(p))).toEqual({ side: "a", why: "noReading", actual: "B" });
  });
  it("without a look a branch on Cell B goes by the assumption the exported init makes, that A is up", () => {
    const p = withoutLook(), q = updateStep(p, pickOf(p), s => ({ ...s, params: { cell: "B" } }) as typeof s);
    expect(simulate(q).picks.get(pickOf(p))).toMatchObject({ side: "b", why: "noReading" });
  });
  it("blind: the look runs out its timeout and the branch picks up", () => {
    const p = branchAfterTip(), r = simulate(p, { blind: [idOf(p, "look1")] }), span = r.spans.get(idOf(p, "look1"))!;
    expect(span.end! - span.start).toBe(2000);
    expect(r.events.find(e => e.type === "look")!.up).toBeUndefined();
    expect(r.picks.get(pickOf(p))).toEqual({ side: "a", why: "noReading", actual: "B" });
  });
  it("blind takes away only that look", () => {
    let p = branchAfterTip();
    const pick = { ...newStep(p, "pickByHive") }, look = newStep(p, "look");
    p = insertStep(insertStep(p, null, null, 99, look), null, null, 99, pick);
    const r = simulate(p, { blind: [look.id] });
    expect(r.picks.get(pickOf(p))!.why).toBe("reading");
    expect(r.picks.get(pick.id)).toEqual({ side: "b", why: "oldReading", actual: "B", look: idOf(p, "look1") }); // the robot keeps its earlier answer
  });
  it("a look that times out leaves an older reading, and says so", () => {
    let p = branchAfterTip();
    const late = { ...newStep(p, "look"), params: { cell: "A", timeoutMs: 100 } } as Step, pick = newStep(p, "pickByHive");
    p = insertStep(insertStep(p, null, null, 99, late), null, null, 99, pick);
    expect(simulate(p).picks.get(pick.id)).toMatchObject({ side: "b", why: "oldReading" });
  });
  it("misread: from too far away, a Cell that is up reads as down", () => {
    const p = branchAfterTip(), look = idOf(p, "look1"), miss = { misses: { [idOf(p, "shoot2")]: 1 } }, near = { ...p, robot: { ...p.robot, hiveLookMaxMm: 5000 } };
    const r = simulate(p, { ...miss, misread: [look] });
    expect(r.events.find(e => e.type === "look")).toMatchObject({ cell: "A", up: "B", far: true, misread: true });
    expect(r.picks.get(pickOf(p))).toEqual({ side: "b", why: "reading", actual: "A", look });
    expect(simulate(p, { misread: [look] }).events).toEqual(simulate(p).events); // A is down, and reads as down
    expect(simulate(near, { ...miss, misread: [look] }).picks.get(pickOf(p))!.side).toBe("a");
  });
  it("forced sides say so", () => {
    const p = branchAfterTip();
    expect(simulate(p, { force: { [pickOf(p)]: "a" } }).picks.get(pickOf(p))).toMatchObject({ side: "a", why: "forced", actual: "B" });
  });
});

it("deleting the drives between a shot and the look after it doesn't make the auto look before it has shot", () => {
  const base = newProject("Garden");
  let p: Project = { ...base, robot: { ...base.robot, firstTipThreshold: 3 } }, last: string | null = null;
  const chain = (kind: StepKind, name: string, params: object) => { const s = { ...newStep(p, kind), name, after: last ? { mode: "custom", ids: [last] } : { mode: "prev" } } as Step; Object.assign(s.params, params); last = s.id; p = insertStep(p, null, null, 99, s); return s.id; };
  const shot = chain("shoot", "shot", { target: "A" });
  const drives = [chain("drive", "goToGarden", { waypoints: [{ x: 300, y: 3378, deg: 0 }] }), chain("drive", "goToGardenShoot", { waypoints: [{ x: 887, y: 3350, deg: 0 }] })];
  const look = chain("look", "check", { cell: "A" }), pick = chain("pickByHive", "decide", { cell: "A" });
  for (const gone of [[], [drives[0]!], [drives[1]!], drives]) {
    const sim = simulate(gone.reduce(removeStep, p)), end = sim.spans.get(shot)!.end!;
    for (const id of [...drives, look, pick]) if (!gone.includes(id)) expect(sim.spans.get(id)!.start).toBeGreaterThanOrEqual(end);
    expect(sim.chosen.get(pick)).toBe("b"); // the shot tipped it
  }
});
