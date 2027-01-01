import golden from "./fixtures/followCurve.json";
import { curves } from "./fixtures/projects";
import { exportDrive, exportOpMode } from "../src/export/java";
import { toDeg, toRad } from "../src/field/geom";
import { insertStep, MAX_BENDS, newProject, newStep, shapePoint, walk } from "../src/model/project";
import type { Project, Step, Waypoint } from "../src/model/types";
import { autoFile, parseAuto } from "../src/share/autoFile";
import { outcomes } from "../src/sim/outcomes";
import { AS_TUNED, FollowPath, Motors, planPath } from "../src/sim/pursuit";
import { simulate } from "../src/sim/simulate";
import { newBend } from "../src/ui/snap";

type Drive = Extract<Step, { kind: "drive" }>;
const one = (waypoints: Waypoint[], follower: Drive["params"]["follower"] = "followPath", name = "go"): Project => {
  const s = newStep(newProject(), "drive") as Drive;
  return { ...insertStep(newProject("One"), null, null, 0, { ...s, name, params: { ...s.params, waypoints, follower } }), start: { x: 600, y: 3000, deg: 0 } };
};
const drive = (p: Project) => p.steps[0] as Drive;
const bent: Waypoint = { x: 1500, y: 2000, deg: 90, curve: "bezier", bends: [{ x: 1500, y: 3000 }] };

// followCurve.json is what the robot's own FollowPathAction did with the Java exportDrive gives for these drives.
describe("drives a curve as the robot does", () => {
  it.each(golden)("$name", ({ start, waypoints, ticks, every100ms }) => {
    const f = new FollowPath({ x: start.x, y: start.y, theta: toRad(start.deg) }, waypoints as Waypoint[], 20000, 1, new Motors(AS_TUNED));
    let at = { x: start.x, y: start.y, theta: toRad(start.deg) }, n = 0;
    for (let done = false; !done; n++) {
      const want = n % 5 === 0 && every100ms[n / 5];
      if (want) {
        expect(Math.hypot(at.x - want[0]!, at.y - want[1]!)).toBeLessThan(0.1);
        expect(Math.abs(toDeg(at.theta) - want[2]!)).toBeLessThan(0.1);
      }
      ({ pose: at, done } = f.step(at, 20));
    }
    expect(n).toBe(ticks);
  });
});

describe("the planned path", () => {
  const start = { x: 600, y: 3000, deg: 0 }, end = (w: Waypoint) => planPath(start, [w])[0]!.at(-1)!;
  it("ends on the point, and a spline goes through its bends", () => {
    const bends = [{ x: 900, y: 2600 }, { x: 700, y: 2200 }], path = planPath(start, [{ ...bent, curve: "spline", bends }])[0]!;
    for (const b of [...bends, bent]) expect(Math.min(...path.map(p => Math.hypot(p.x - b.x, p.y - b.y)))).toBeLessThan(13); // it has a point every inch
    expect(path.at(-1)!.x).toBeCloseTo(1500);
    expect(path.at(-1)!.y).toBeCloseTo(2000);
  });
  it("faces as its heading says", () => {
    expect(end(bent).deg).toBeCloseTo(90);
    expect(end({ ...bent, heading: "tangent" }).deg).toBeCloseTo(-90, 0);
    expect(end({ ...bent, heading: "reverse" }).deg).toBeCloseTo(90, 0);
    const path = planPath(start, [{ ...bent, deg: 45, heading: "constant" }])[0]!;
    expect(path.slice(14).every(p => Math.abs(p.deg - 45) < 1e-6)).toBe(true); // the first foot is for turning to it
  });
  it("has a part for each point", () => {
    const path = planPath(start, [{ x: 900, y: 3000, deg: 0 }, { x: 900, y: 2700, deg: 0 }, bent, { x: 1000, y: 1500, deg: 0 }]);
    expect(path.map(p => p.length > 0)).toEqual([true, true, true, true]);
  });
});

describe("the Java", () => {
  it("starts at the robot, wherever that is, and has a call for each part", () => {
    const java = exportOpMode(one([{ x: 900, y: 3000, deg: 0 }, { x: 1000, y: 2900, deg: 45 }, bent, { x: 700, y: 1500, deg: 0, heading: "tangent" }, { x: 700, y: 900, deg: 30, curve: "spline", heading: "constant" }]));
    expect(java).toContain(`        go.setPath(robot -> Path.from(robot)
                .waypoints(DriveConstants.FOLLOWER.lookahead,
                        KalipsoFrame.toPedro(900, 3000, Math.toRadians(0)),
                        KalipsoFrame.toPedro(1000, 2900, Math.toRadians(45)))
                .bezierTo(Heading.linearTo(Math.toRadians(-90)),
                        KalipsoFrame.toPedro(1500, 3000, 0).position(),
                        KalipsoFrame.toPedro(1500, 2000, 0).position())
                .lineTo(Heading.tangent(),
                        KalipsoFrame.toPedro(700, 1500, 0).position())
                .splineTo((part, from, onPath) -> Math.toRadians(-30),
                        KalipsoFrame.toPedro(700, 900, 0).position()));
`);
    expect(java).toContain("pursuit.path.Path;");
    expect(java).not.toContain("go.addPoint");
  });
  it("goes through plain points, and no imports it doesn't use, without a curve", () => {
    const java = exportOpMode(one([{ x: 900, y: 3000, deg: 0 }]));
    expect(java).toContain("GO_PATH = {new Position(900, 3000, Math.toRadians(0))};");
    expect(java).toContain('add(auto, "go", goTo(GO_PATH)');
    expect(java).not.toMatch(/setPath|KalipsoFrame|path\.Path/);
  });
  it("uses a saved position by its name", () => {
    const q = newProject().poses.find(q => q.name === "GARDEN_POS")!;
    expect(exportOpMode(one([{ x: q.x, y: q.y, deg: q.deg, pose: q.name, curve: "bezier" }]))).toContain(".bezierTo(Heading.linearTo(KalipsoFrame.toPedro(GARDEN_POS).heading),");
  });
  it("never gives a lambda the name of a step", () => expect(exportOpMode(one([bent], "followPath", "robot"))).toContain("robot.setPath(robot_ -> Path.from(robot_)"));
  it("of one drive is only that drive, with what it must import", () => {
    const p = curves(), java = exportDrive(p, p.steps[1]!.id, outcomes(p));
    expect(java).toMatch(/^\/\/ Imports it needs:\n(\/\/ import .*;\n){4}FollowPathAction drive1 = /);
    expect(java).not.toMatch(/setDependentActions|addAction/);
  });
});

describe("editing", () => {
  it("a curve or a heading changes the drive to Follow path, and straight again leaves nothing behind", () => {
    let p = one([{ x: 900, y: 3000, deg: 0, pose: "X" }], "adaptive");
    p = shapePoint(p, drive(p).id, 0, { curve: "bezier", bends: [{ x: 1, y: 2 }] });
    expect(drive(p).params).toMatchObject({ follower: "followPath", waypoints: [{ x: 900, y: 3000, deg: 0, pose: "X", curve: "bezier", bends: [{ x: 1, y: 2 }] }] });
    p = shapePoint(p, drive(p).id, 0, { curve: undefined, bends: undefined });
    expect(drive(p).params.waypoints).toEqual([{ x: 900, y: 3000, deg: 0, pose: "X" }]);
  });
  it("a new bend is on the field and off the line", () => {
    for (const [a, b] of [[{ x: 0, y: 0 }, { x: 3600, y: 0 }], [{ x: 3600, y: 0 }, { x: 0, y: 0 }], [{ x: 100, y: 100 }, { x: 100, y: 3000 }]] as const) {
      const c = newBend(a, b, 3606);
      expect(Math.min(c.x, c.y)).toBeGreaterThanOrEqual(0);
      expect(Math.max(c.x, c.y)).toBeLessThanOrEqual(3606);
      expect(Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))).toBeGreaterThan(1e5);
    }
  });
});

describe("a file", () => {
  const read = (p: Project) => parseAuto(autoFile(p).text, []), why = (w: object, follower?: "adaptive") => { const r = read(one([w as Waypoint], follower)); return r.ok ? null : r.reason; };
  it("keeps every shape", () => {
    const p = curves(), r = read(p) as { project: Project }, points = (q: Project) => { const out: Waypoint[][] = []; walk(q.steps, s => { if (s.kind === "drive") out.push(s.params.waypoints); }); return out; };
    expect(points(r.project)).toEqual(points(p));
    expect(exportOpMode(r.project).replaceAll("Curves", "")).toBe(exportOpMode(p).replaceAll("Curves", ""));
  });
  it("is refused with a shape that can't be driven", () => {
    expect(why({ ...bent, curve: "arc" })).toBe('Step "go": curve must be "bezier" or "spline" in point 1');
    expect(why({ x: 1, y: 1, deg: 0, bends: [] })).toBe('Step "go": bends need a curve in point 1');
    expect(why({ ...bent, bends: [{ x: 1 }] })).toBe('Step "go": y must be a number in bend 1 of point 1');
    expect(why({ ...bent, bends: Array(MAX_BENDS + 1).fill({ x: 1, y: 1 }) })).toContain(`more than ${MAX_BENDS}`);
    expect(why(bent, "adaptive")).toContain('only the follower "followPath"');
  });
});

it("both sides of a branch drive their own curve from where the robot is", () => {
  const p = curves(), pick = p.steps.at(-1)!;
  for (const force of ["a", "b"] as const) {
    const sim = simulate(p, { force: { [pick.id]: force } } as Parameters<typeof simulate>[1]), s = (pick as Extract<Step, { kind: "pickByHive" }>).branches[force][0] as Drive;
    const span = sim.spans.get(s.id)!, last = sim.trails.get(s.id)!.at(-1)!;
    expect(span.timedOut).toBeUndefined();
    expect(Math.hypot(last.x - s.params.waypoints[0]!.x, last.y - s.params.waypoints[0]!.y)).toBeLessThan(60);
    expect(Math.hypot(sim.driveStarts.get(s.id)!.x - 1191, sim.driveStarts.get(s.id)!.y - 700)).toBeLessThan(60);
  }
});
