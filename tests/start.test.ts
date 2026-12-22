import { DEFAULT_FIELD, type FieldParams } from "../src/field/field";
import { obbCorners } from "../src/field/geom";
import { DEFAULT_ROBOT, type RobotParams } from "../src/field/robot";
import { insertStep, newProject, newStep, setPoints } from "../src/model/project";
import type { Pose } from "../src/model/types";
import { checklist, placeStart, startPresets } from "../src/ui/start";

const { size, midlineX } = DEFAULT_FIELD, { length, width } = DEFAULT_ROBOT;
const EPS = 1e-6;
const corners = ({ x, y, deg }: Pose, r: RobotParams = DEFAULT_ROBOT) => obbCorners(x, y, deg, r.length, r.width);
const isOurs = (at: Pose, f: FieldParams, r: RobotParams) => corners(at, r).every(c => c.x >= -EPS && c.x <= f.midlineX + EPS && c.y >= -EPS && c.y <= f.size + EPS);

describe("placeStart", () => {
  const at = (x: number, y: number, deg = 0, snap = true) => placeStart({ x, y }, deg, DEFAULT_FIELD, DEFAULT_ROBOT, snap);
  it("snaps to the audience wall", () => {
    const p = at(900, 3400);
    expect(p.y).toBeCloseTo(size - width / 2, 6);
    expect(p.x).toBe(900);
  });
  it("stays on our side", () => {
    expect(Math.max(...corners(at(1800, 1800)).map(c => c.x))).toBeCloseTo(midlineX, 6);
  });
  it("turns its sides with the heading", () => {
    expect(at(200, 1800).x).toBe(length / 2);
    expect(at(200, 1800, 90).x).toBe(width / 2);
    expect(at(200, 1800, 180).x).toBe(length / 2);
  });
  it("leaves a gap to the wall when snapping is off", () => {
    expect(at(length / 2 + 100, 1800, 0, false).x).toBe(length / 2 + 100);
    expect(at(length / 2 + 100, 1800).x).toBe(length / 2);
    expect(at(-500, 9999, 0, false)).toMatchObject({ x: length / 2, y: size - width / 2 });
  });
  it("keeps any robot at any heading inside our half of any field", () => {
    const field = { ...DEFAULT_FIELD, size: 3300.3, midlineX: 1500.7 }, robot = { ...DEFAULT_ROBOT, length: 611.3, width: 402.7 };
    for (let deg = -180; deg <= 180; deg += 15) for (const x of [-100, 700.04, 3000]) for (const y of [-100, 1500, 4000]) for (const snap of [true, false])
      expect(isOurs(placeStart({ x, y }, deg, field, robot, snap), field, robot), `${x} ${y} ${deg} ${snap}`).toBe(true);
  });
});

describe("startPresets", () => {
  it("has the robot code's start on the audience wall, and one as far from the other wall", () => {
    expect(startPresets(DEFAULT_FIELD, DEFAULT_ROBOT, 0)).toEqual([
      { label: "Audience wall", pose: { x: 787, y: 3417.5, deg: 0 } },
      { label: "Far wall", pose: { x: 787, y: 189.3, deg: 0 } },
    ]);
  });
  it("keeps to the walls of another field, with another robot, turned", () => {
    const field = { ...DEFAULT_FIELD, size: 3200, midlineX: 1000 }, robot = { ...DEFAULT_ROBOT, length: 900, width: 700 };
    for (const deg of [0, 90]) {
      const [near, far] = startPresets(field, robot, deg);
      expect(isOurs(near!.pose, field, robot) && isOurs(far!.pose, field, robot)).toBe(true);
      expect(field.size - Math.max(...corners(near!.pose, robot).map(c => c.y))).toBeCloseTo(20.8, 1);
      expect(Math.min(...corners(far!.pose, robot).map(c => c.y))).toBeCloseTo(20.8, 1);
    }
  });
});

describe("checklist", () => {
  const all = { placed: true, played: true, checked: true, exported: true };
  it("starts with only the robot placed", () => {
    expect(checklist(newProject(), { placed: true, played: false, checked: true, exported: false }, 0)).toEqual([true, false, false, false, false]);
  });
  it("wants a path that was drawn, also inside a group, and a play without problems", () => {
    const p = newProject(), group = newStep(p, "section"), drive = newStep(p, "drive");
    const q = insertStep(insertStep(p, null, null, 0, group), group.id, null, 0, drive);
    expect(checklist(q, all, 0)).toEqual([true, true, false, true, true]);
    const drawn = setPoints(q, drive.id, () => [{ x: 1, y: 1, deg: 0 }]);
    expect(checklist(drawn, all, 1)).toEqual([true, true, true, false, true]);
    expect(checklist(drawn, { ...all, checked: false }, 0)).toEqual([true, true, true, false, true]); // other outcomes may still have some
    expect(checklist(drawn, all, 0)).toEqual([true, true, true, true, true]);
  });
});
