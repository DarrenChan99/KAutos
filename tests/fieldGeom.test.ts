import { DEFAULT_FIELD } from "../src/field/field";
import { newProject, updateStep } from "../src/model/project";
import { trips } from "../src/model/trips";
import { simulate, type Frame } from "../src/sim/simulate";
import { aimCell, axisTicks, ballsAt, chevrons, frameAt, poseAt, robotState, rounded, shotMarks, tripColor, tripPaths, turretDeg, wallMount } from "../src/ui/fieldGeom";
import { flowerTrip, shootOnly, tipOnce } from "./fixtures/projects";

const v = (x: number, y: number) => ({ x, y });
const frame = (f: Partial<Frame>): Frame => ({
  t: 0, x: 0, y: 0, deg: 0, held: 0, up: "A", count: 0, tips: 0,
  front: { down: false, running: false }, back: { down: false, running: false }, arm: "UP", ...f,
});

describe("path geometry", () => {
  it("rounded fillets a corner once", () => {
    expect(rounded([v(0, 0), v(1000, 0), v(1000, 1000)]).match(/Q1000,0/g)).toHaveLength(1);
  });
  it("rounded survives a duplicated point", () => {
    expect(rounded([v(0, 0), v(1000, 0), v(1000, 0), v(1000, 1000)])).not.toContain("NaN");
  });
  it("chevrons step along a line and stop before its end", () => {
    const c = chevrons([v(0, 0), v(1000, 0)], 200, 50);
    expect(c.map(p => Math.round(p.x))).toEqual([120, 320, 520, 720, 920]);
    expect(c.every(p => p.deg === 0)).toBe(true);
  });
  it("chevrons keep their spacing across segments and turn with them", () => {
    const c = chevrons([v(0, 0), v(200, 0), v(200, 0), v(200, 300)], 200, 50);
    expect(c.map(p => [Math.round(p.x), Math.round(p.y), p.deg])).toEqual([[120, 0, 0], [200, 120, 90]]);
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
  it("ballsAt drops a ball once it is collected", () => {
    const p = tipOnce(), sim = simulate(p), first = sim.events.find(e => e.type === "collect")!;
    expect(ballsAt(sim, first.t - 20, p.field)).toHaveLength(4);
    const gone = sim.events.filter(e => e.type === "collect" && e.t === first.t).map(e => e.ballId);
    expect(ballsAt(sim, first.t, p.field)).toEqual(p.field.gardenBalls.filter((_, i) => !gone.includes(`garden${i + 1}`)));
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
});

it("poseAt moves between ticks and turns the short way", () => {
  const frame = (t: number, x: number, deg: number) => ({ t, x, y: 0, deg });
  const sim = { frames: [frame(0, 0, 170), frame(20, 10, -170)] } as unknown as ReturnType<typeof simulate>;
  expect(poseAt(sim, 5)).toEqual({ x: 2.5, y: 0, deg: 175 });
  expect(poseAt(sim, 15)).toEqual({ x: 7.5, y: 0, deg: -175 });
  expect(poseAt(sim, 99)).toEqual({ x: 10, y: 0, deg: -170 });
});
