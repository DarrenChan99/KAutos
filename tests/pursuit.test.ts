import golden from "./fixtures/followPath.json";
import { toDeg, toRad } from "../src/field/geom";
import { exportOpMode } from "../src/export/java";
import { insertStep, newProject, newStep } from "../src/model/project";
import type { Project, Step, StepKind } from "../src/model/types";
import { autoFile, parseAuto } from "../src/share/autoFile";
import { AS_TUNED, FollowPath, Motors } from "../src/sim/pursuit";
import { simulate } from "../src/sim/simulate";

const pose = ([x, y, deg]: number[]) => ({ x: x!, y: y!, deg: deg! });

// followPath.json is what the robot's own Java did: Follower with its DriveConstants, on a robot that obeys their motor model.
describe("drives as the robot's FollowPathAction does", () => {
  it.each(golden)("$name", ({ path, ticks, every100ms }) => {
    const start = pose(path[0]!), f = new FollowPath({ x: start.x, y: start.y, theta: toRad(start.deg) }, path.slice(1).map(pose), 20000, 1, new Motors(AS_TUNED));
    let at = { x: start.x, y: start.y, theta: toRad(start.deg) }, n = 0;
    for (let done = false; !done; n++) {
      if (n % 5 === 0) {
        const want = every100ms[n / 5]!;
        expect(at.x).toBeCloseTo(want[0]!, 1);
        expect(at.y).toBeCloseTo(want[1]!, 1);
        expect(toDeg(at.theta)).toBeCloseTo(want[2]!, 1);
      }
      ({ pose: at, done } = f.step(at, 20));
    }
    expect(n).toBe(ticks);
  });
  it("gives up at its time limit", () => {
    const f = new FollowPath({ x: 0, y: 0, theta: 0 }, [{ x: 2000, y: 0, deg: 0 }], 200);
    let at = { x: 0, y: 0, theta: 0 }, r = f.step(at, 20), n = 1;
    for (; !r.done; n++) r = f.step(at = r.pose, 20);
    expect([n, r.timedOut]).toEqual([12, true]); // Follower stops once more than the limit has passed since its first loop
  });
});

const auto = (...steps: [StepKind, (s: any) => void][]): Project => steps.reduce((p, [kind, cfg]) => {
  const s = newStep(p, kind);
  cfg(s);
  return insertStep(p, null, null, 99, s);
}, { ...newProject("Follows"), start: { x: 800, y: 3000, deg: 0 } } as Project);
const ms = (p: Project, i = 0) => { const s = simulate(p).spans.get(p.steps[i]!.id)!; return s.end! - s.start; };
const params = (s: Step) => s.params as Record<string, unknown>;
const to = (x: number, y: number, deg: number, follower: string) => (s: any) => { s.params.waypoints = [{ x, y, deg }]; s.params.follower = follower; };

describe("an auto that uses it", () => {
  it("drives slower diagonally than straight, unlike the old follower", () => {
    const straight = ms(auto(["drive", to(800, 1800, 0, "followPath")])), diagonal = ms(auto(["drive", to(1648, 2152, 0, "followPath")]));
    expect(diagonal).toBeGreaterThan(straight + 150);
    expect(Math.abs(ms(auto(["drive", to(800, 1800, 0, "adaptive")])) - ms(auto(["drive", to(1648, 2152, 0, "adaptive")])))).toBeLessThanOrEqual(40);
  });
  it("can drive to a Flower with it, and still gets the balls", () => {
    const p = auto(["shoot", s => { s.params.target = "A"; }], ["flower", s => { s.params.flower = 2; s.params.follower = "followPath"; }]), sim = simulate(p);
    expect(sim.spans.get(p.steps[1]!.id)!.timedOut).toBeUndefined();
    expect(sim.frames.at(-1)!.held).toBe(4);
    expect(ms(p, 1)).not.toBe(ms({ ...p, steps: p.steps.map(s => s.kind === "flower" ? { ...s, params: { ...s.params, follower: undefined } } : s) as Step[] }, 1));
  });
  it("can go through a point on the way to a Flower, without stopping there", () => {
    const through = { x: 609, y: 1072, deg: 0 }, set = (via: boolean) => (s: any) => { Object.assign(s.params, { flower: 2, follower: "followPath", ...(via && { via: through }) }); };
    const start = { x: 1191, y: 487, deg: 90 }, one = { ...auto(["flower", set(true)]), start }, two = { ...auto(["drive", to(609, 1072, 0, "followPath")], ["flower", set(false)]), start };
    const sim = simulate(one), end = sim.spans.get(one.steps[0]!.id)!.end!;
    expect(Math.min(...sim.frames.filter(f => f.t < end).map(f => Math.hypot(f.x - 609, f.y - 1072)))).toBeLessThan(80); // it rounds the corner
    expect(ms(one)).toBeLessThan(ms(two) + ms(two, 1) - 300);
    expect(exportOpMode(one)).toContain("newFlowerPickup(new Position(609, 1072, Math.toRadians(0)), ");
    expect((parseAuto(autoFile(one).text, []) as { project: Project }).project.steps.map(s => params(s).via)).toEqual([through]);
  });
  it("a new drive or Flower step drives like the auto's last one", () => {
    const p = auto(["drive", to(800, 1800, 0, "followPath")]);
    expect(params(newStep(p, "drive")).follower).toBe("followPath");
    expect(params(newStep(p, "flower")).follower).toBe("followPath");
    expect(params(newStep(newProject(), "drive")).follower).toBe("adaptive");
    expect(params(newStep(newProject(), "flower")).follower).toBeUndefined();
  });
  it("is saved to a file and read back", () => {
    const p = auto(["drive", to(800, 1800, 0, "followPath")], ["flower", s => { s.params.follower = "followPath"; }]), back = parseAuto(autoFile(p).text, []) as { project: Project };
    expect(back.project.steps.map(s => params(s).follower)).toEqual(["followPath", "followPath"]);
  });
  it("exports FollowPathAction, and only then sets up what it needs", () => {
    const java = exportOpMode(auto(["drive", to(800, 1800, 90, "followPath")], ["flower", s => { s.params.follower = "followPath"; }]));
    expect(java).toContain('FollowPathAction drive1 = add(auto, "drive1", goTo(DRIVE1_PATH).setTimeoutMs(DRIVE1_TIMEOUT_MS), delayBeforeStart);');
    expect(java).toContain("DRIVE1_PATH = {new Position(800, 1800, Math.toRadians(90))};");
    expect(java).toContain("follower = KalipsoFollower.create(hardwareMap);");
    expect(java).toContain('add(auto, "flower1", newFlowerPickup(');
    expect(java).not.toContain("new FullFlowerAction");
    expect(exportOpMode(auto(["drive", to(800, 1800, 90, "adaptive")]))).not.toMatch(/FollowPathAction|KalipsoFollower|new Follower/);
  });
});
