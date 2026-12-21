import { DriveFollower, RobotPose } from "../src/sim/follower";
import { DEFAULT_ROBOT } from "../src/field/robot";
import { obbCorners, toDeg } from "../src/field/geom";

const OPTS = { finalRadiusMm: 50, angleLockDeg: 5, timeoutMs: 10000 };

function run(start: RobotPose, wps: { x: number; y: number; deg: number }[], opts = {}) {
  const f = new DriveFollower(start, wps, DEFAULT_ROBOT, { ...OPTS, ...opts });
  let pose = start, t = 0, last = { done: false, timedOut: false };
  while (!last.done && t < 20000) {
    const r = f.step(pose, 20);
    pose = r.pose; last = r; t += 20;
  }
  return { f, pose, t, timedOut: last.timedOut };
}

describe("DriveFollower", () => {
  it("straight 2000 mm from rest matches the trapezoid", () => {
    const { f, pose, t } = run({ x: 0, y: 0, theta: 0 }, [{ x: 2000, y: 0, deg: 0 }]);
    // Discrete decel runs ~1 tick ahead of the continuous braking curve and done is checked before the move (Java check-then-update): 1380 measured, 1340 leaves margin.
    expect(t).toBeGreaterThanOrEqual(1340);
    expect(t).toBeLessThanOrEqual(1480);
    expect(pose.x).toBeGreaterThanOrEqual(1950);
    expect(f.trail.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });

  it("cuts corners", () => {
    const { f, pose } = run({ x: 0, y: 0, theta: 0 }, [{ x: 1000, y: 0, deg: 0 }, { x: 1000, y: 1000, deg: 90 }]);
    const min = Math.min(...f.trail.map(p => Math.hypot(p.x - 1000, p.y)));
    expect(min).toBeGreaterThanOrEqual(40);
    expect(Math.hypot(pose.x - 1000, pose.y - 1000)).toBeLessThanOrEqual(50);
    expect(Math.abs(toDeg(pose.theta) - 90)).toBeLessThanOrEqual(5);
  });

  it("turns in place at the angular limit", () => {
    const { t } = run({ x: 0, y: 0, theta: 0 }, [{ x: 0, y: 0, deg: 180 }]);
    expect(t).toBeGreaterThanOrEqual(320);
    expect(t).toBeLessThanOrEqual(400);
  });

  it("timeout", () => {
    const { t, timedOut } = run({ x: 0, y: 0, theta: 0 }, [{ x: 3000, y: 0, deg: 0 }], { timeoutMs: 500 });
    expect(timedOut).toBe(true);
    expect(Math.abs(t - 500)).toBeLessThanOrEqual(20);
  });

  it("zero-length and empty paths finish on the first step", () => {
    for (const wps of [[], [{ x: 0, y: 0, deg: 0 }]]) {
      const s = { x: 0, y: 0, theta: 0 };
      const r = new DriveFollower(s, wps, DEFAULT_ROBOT, OPTS).step(s, 20);
      expect(r.done).toBe(true);
      expect(Number.isFinite(r.pose.x + r.pose.y + r.pose.theta)).toBe(true);
    }
  });

  it("straight never turns", () => {
    const { pose } = run({ x: 0, y: 0, theta: 0 }, [{ x: 500, y: 0, deg: 90 }], { straight: true });
    expect(pose.theta).toBe(0);
  });
});

it("obbCorners pins the rotation direction", () => {
  const c = obbCorners(0, 0, 30, 100, 0);
  expect(c.some(p => Math.abs(p.x - 43.3) < 0.05 && Math.abs(p.y - 25) < 0.05)).toBe(true);
  expect(c.some(p => Math.abs(p.x - 43.3) < 0.05 && Math.abs(p.y + 25) < 0.05)).toBe(false);
});
