import { DEFAULT_FIELD } from "../src/field/field";
import { insertStep, newProject, newStep, updateStep } from "../src/model/project";
import { trips } from "../src/model/trips";
import type { Step } from "../src/model/types";
import { simulate, type Frame } from "../src/sim/simulate";
import { CELL, SETTLE_MS, aimCell, aheadD, axisTicks, ballsAt, cellLift, emptyFlowers, FLOWER_BALLS, frameAt, launchAt, looksAt, otherRoutes, poseAt, robotState, rounded, shotMarks, softD, tripColor, tripPaths, turretDeg, wallMount } from "../src/ui/fieldGeom";
import { branchAfterTip, flowerTrip, shootOnly, tipOnce } from "./fixtures/projects";

const v = (x: number, y: number) => ({ x, y });
const frame = (f: Partial<Frame>): Frame => ({
  t: 0, x: 0, y: 0, deg: 0, held: 0, up: "A", count: 0, need: 8, tips: 0,
  front: { down: false, running: false }, back: { down: false, running: false }, arm: "UP", ...f,
});

describe("path geometry", () => {
  it("rounded fillets a corner once", () => {
    expect(rounded([v(0, 0), v(1000, 0), v(1000, 1000)]).match(/Q1000,0/g)).toHaveLength(1);
  });
  it("rounded survives a duplicated point", () => {
    expect(rounded([v(0, 0), v(1000, 0), v(1000, 0), v(1000, 1000)])).not.toContain("NaN");
  });
  it("softD keeps the straight edges where they are", () => {
    expect(softD([[0, 0], [100, 0], [100, 60], [0, 60]], 10)).toBe("M0,10Q0,0 10,0L90,0Q100,0 100,10L100,50Q100,60 90,60L10,60Q0,60 0,50Z");
    expect(softD([[0, 0], [100, 0], [100, 60]], 500, true)).toBe("M0,0L50,0Q100,0 100,30L100,60"); // never past the middle of an edge
  });
  it("aheadD starts where the robot is and gets shorter until the drive is over", () => {
    const p = tipOnce(), sim = simulate(p), id = p.steps[1]!.id, { start, end } = sim.spans.get(id)!, pts = (d: string | null) => d!.split(/[ML]/).length;
    let was = pts(aheadD(sim, id, start - 100));
    expect(was).toBe(sim.trails.get(id)!.length + 1);
    for (let t = start + 100; t < end! - 40; t += 100) {
      const d = aheadD(sim, id, t)!, at = poseAt(sim, t), [x, y] = d.slice(1).split("L")[0]!.split(/[ ,]/).map(Number) as [number, number];
      expect(Math.hypot(x - at.x, y - at.y)).toBeLessThan(1);
      expect(pts(d)).toBeLessThanOrEqual(was);
      was = pts(d);
    }
    expect(was).toBeLessThan(12);
    expect(aheadD(sim, id, end!)).toBeNull();
  });
});

describe("field marks", () => {
  it("tripColor cycles, falls back to park and honours overrides", () => {
    const p = newProject("T");
    expect(tripColor(p, 5)).toBe("var(--trip-1)");
    expect(tripColor(p, null)).toBe("var(--park)");
    expect(tripColor({ ...p, tripColors: { 2: "#123456" } }, 2)).toBe("#123456");
  });
  it("flowers mount on their nearest wall, facing in", () => {
    const at = (id: number) => wallMount(DEFAULT_FIELD.flowers.find(f => f.id === id)!.p, DEFAULT_FIELD.size);
    expect(at(1)).toEqual({ x: 1200.15, y: 0, deg: 0 });
    expect(at(2)).toEqual({ x: 0, y: 2400.3, deg: -90 });
    expect(at(3)).toMatchObject({ y: DEFAULT_FIELD.size, deg: 180 });
    expect(at(4)).toMatchObject({ x: DEFAULT_FIELD.size, deg: 90 });
  });
  it("axis ticks sit on the tile lines, wall to wall", () => {
    const ticks = axisTicks(3606.8);
    expect(ticks.map(k => k.label)).toEqual(["0", "601", "1202", "1803", "2405", "3006", "3607"]);
    expect(ticks[3]!.at).toBeCloseTo(1803.4);
  });
});

describe("robot at a frame", () => {
  it("robotState maps the mechanisms", () => {
    expect(robotState(frame({ back: { down: true, running: true }, arm: "HOVER" }))).toEqual({ front: "up", back: "down", arm: "hover" });
  });
  it("turretDeg is relative to the heading", () => {
    expect(turretDeg(frame({ x: 500, y: 2114.93, deg: 90 }), DEFAULT_FIELD.cellA)).toBeCloseTo(-90);
  });
});

describe("from the sim", () => {
  it("aimCell follows a forced target while that shoot step runs, else the half the robot is on", () => {
    const base = shootOnly(), id = base.steps[0]!.id;
    const p = updateStep(base, id, s => ({ ...s, params: { target: "B" } }) as typeof s); // auto is A at the start pose
    const sim = simulate(p), { start, end } = sim.spans.get(id)!;
    const at = (t: number) => aimCell(p, sim, frameAt(sim, t));
    expect([at(start), at((start + end!) / 2), at(end!), at(end! + 20)]).toEqual(["B", "B", "B", "A"]);
    expect(sim.events.find(e => e.type === "shot")).toMatchObject({ t: end, cell: "B" });
  });
  it("aimCell keeps the auto Cell a shoot step started with, as the sim does", () => {
    const base = shootOnly(), auto = updateStep(base, base.steps[0]!.id, s => ({ ...s, params: { target: "auto" } }) as typeof s);
    const sim = simulate(auto), crossed = { ...frameAt(sim, 500), y: 300 }; // now on Cell B's half
    expect(aimCell(auto, sim, crossed)).toBe("A");
    expect(aimCell(auto, sim, { ...crossed, t: 20000 })).toBe("B");
  });
  it("frameAt floors to a tick and clamps", () => {
    const sim = simulate(tipOnce());
    expect(frameAt(sim, 1234).t).toBe(1220);
    expect(frameAt(sim, 99999).t).toBe(30000);
  });
  it("emptyFlowers has a flower from the moment its last ball is taken, and not while some are left in it", () => {
    const p = flowerTrip(), sim = simulate(p), e = sim.events.find(e => e.type === "flower")!;
    expect(e.balls).toBe(FLOWER_BALLS);
    expect(emptyFlowers(p, sim, e.t - 1)).toEqual([]);
    expect(emptyFlowers(p, sim, e.t)).toEqual([2]);
    const full = { ...p, steps: p.steps.slice(1) }, some = simulate({ ...full, robot: { ...p.robot, capacity: 6 } }); // it still holds its four preloads, so it has room for two
    expect(some.events.find(e => e.type === "flower")!.balls).toBe(2);
    expect(emptyFlowers(full, some, 30000)).toEqual([]);
  });
  it("ballsAt drops a ball once it is collected", () => {
    const p = tipOnce(), sim = simulate(p), first = sim.events.find(e => e.type === "collect")!;
    expect(ballsAt(sim, first.t - 20, p)).toHaveLength(4);
    const gone = sim.events.filter(e => e.type === "collect" && e.t === first.t).map(e => e.ballId);
    expect(ballsAt(sim, first.t, p)).toEqual(p.field.gardenBalls.filter((_, i) => !gone.includes(`garden${i + 1}`)));
  });
  it("tripPaths has one entry per drive and flower step, on its trip", () => {
    const p = flowerTrip(), tm = trips(p), paths = tripPaths(p, simulate(p), tm);
    const ids = p.steps.filter(s => s.kind === "drive" || s.kind === "flower").map(s => s.id);
    expect(paths.map(q => [q.stepId, q.trip])).toEqual(ids.map(id => [id, tm.get(id)]));
    expect(paths.every(q => q.pts.length > 1)).toBe(true);
  });
  it("shotMarks stand where the robot shot", () => {
    const p = flowerTrip(), marks = shotMarks(p, simulate(p), trips(p));
    expect(marks.map(m => [m.trip, m.cell])).toEqual([[1, "A"], [2, "A"]]);
    expect(marks[0]!.at).toEqual({ x: p.start.x, y: p.start.y });
  });
  it("a cut shot is marked where it was fired, not where the robot had parked to", () => {
    const p = { ...shootOnly(), startDelayMs: 26240 };
    expect(shotMarks(p, simulate(p), trips(p)).map(m => m.at)).toEqual([{ x: p.start.x, y: p.start.y }]);
  });
});

describe("a ball in the air", () => {
  const from = v(787, 3417.5), cell = DEFAULT_FIELD.cellA;
  const ball = (result: "in" | "miss" | "wasted") => ({ stepId: "s", ball: 0, leaveT: 1000, landT: 1500, cell: "A" as const, from, result });
  const inside = (p: { x: number; y: number }) => Math.abs(p.x - cell.x) < CELL.w / 2 && Math.abs(p.y - cell.y) < CELL.h / 2;

  it("goes from the robot to the Cell, larger midway", () => {
    const [a, b, c] = [1000, 1250, 1500].map(t => launchAt(ball("in"), t, DEFAULT_FIELD)!);
    expect(a).toMatchObject(from);
    expect(b).toMatchObject({ x: (from.x + cell.x) / 2, y: (from.y + cell.y) / 2 });
    expect(c).toMatchObject(cell);
    expect(b!.scale).toBeGreaterThan(Math.max(a!.scale, c!.scale));
  });
  it("shows only from leaving until it has settled", () => {
    for (const r of ["in", "miss", "wasted"] as const) expect([launchAt(ball(r), 999, DEFAULT_FIELD), launchAt(ball(r), 1500 + SETTLE_MS, DEFAULT_FIELD)]).toEqual([null, null]);
  });
  it("a miss comes down outside the Cell, a wasted ball stops at its edge, and both fade there", () => {
    for (const r of ["miss", "wasted"] as const) {
      const land = launchAt(ball(r), 1500, DEFAULT_FIELD)!, later = launchAt(ball(r), 1500 + SETTLE_MS * 0.8, DEFAULT_FIELD)!;
      expect(inside(land)).toBe(false);
      expect(Math.hypot(land.x - cell.x, land.y - cell.y)).toBeLessThan(400);
      expect([later.x, later.y]).toEqual([land.x, land.y]);
      expect(later.opacity).toBeLessThan(land.opacity);
    }
  });
});

it("cellLift swaps the Cells over 200 ms after a tip", () => {
  const sim = simulate(tipOnce()), tip = sim.events.find(e => e.type === "tip")!.t;
  const at = (t: number) => (["A", "B"] as const).map(c => cellLift(sim, t, c));
  expect(at(tip - 20)).toEqual([1, 0]);
  expect(at(tip + 100)[0]).toBeCloseTo(0.5);
  expect(at(tip + 200)).toEqual([0, 1]);
});

it("looksAt has a line while the camera looks and the answer when it ends", () => {
  const p = branchAfterTip(), sim = simulate(p), id = p.steps[4]!.id, { start, end } = sim.spans.get(id)!;
  const at = (t: number) => looksAt(p, sim, t).map(l => [l.cell, l.word]);
  expect([start - 20, start, end!, end! + SETTLE_MS].map(at)).toEqual([[], [["A", null]], [["A", "Down"]], []]);
  expect(looksAt(p, simulate(p, { blind: [id] }), start + 2000)[0]!.word).toBe("Not seen");
});

it("poseAt moves between ticks and turns the short way", () => {
  const frame = (t: number, x: number, deg: number) => ({ t, x, y: 0, deg });
  const sim = { frames: [frame(0, 0, 170), frame(20, 10, -170)] } as unknown as ReturnType<typeof simulate>;
  expect(poseAt(sim, 5)).toEqual({ x: 2.5, y: 0, deg: 175 });
  expect(poseAt(sim, 15)).toEqual({ x: 7.5, y: 0, deg: -175 });
  expect(poseAt(sim, 99)).toEqual({ x: 10, y: 0, deg: -170 });
});

it("otherRoutes are the paths only other runs drive, once each", () => {
  const base = branchAfterTip(), pick = base.steps.at(-1)!.id, drive = { ...newStep(base, "drive"), params: { waypoints: [{ x: 800, y: 2000, deg: 0 }], follower: "adaptive", finalRadiusMm: 50, angleLockDeg: 5 } } as Step;
  const p = insertStep(base, pick, "a", 0, drive), down = simulate(p), up = simulate(p, { force: { [pick]: "a" } });
  expect(otherRoutes([down, up, up], down)).toEqual([expect.stringMatching(/^M/)]);
  expect(otherRoutes([down, up], up)).toEqual([]);
});
