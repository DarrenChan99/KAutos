import { DEFAULT_FIELD, DEFAULT_POSES } from "../src/field/field";
import { insertIndex, placeAt, poseLabel, snapHeading, snapPoint } from "../src/ui/snap";

const ctx = { poses: DEFAULT_POSES, prev: null, seam: 601.1 };
const garden = DEFAULT_POSES.find(p => p.name === "GARDEN_POS")!;

describe("snapPoint", () => {
  it("takes a saved pose within 40 mm, ahead of any line", () => {
    const near = { x: garden.x + 30, y: garden.y };
    expect(snapPoint(near, ctx, true)).toEqual({ p: { x: garden.x, y: garden.y }, pose: "GARDEN_POS", guides: [] });
    expect(snapPoint(near, { ...ctx, prev: { x: near.x, y: 1000 } }, true).pose).toBe("GARDEN_POS");
    expect(snapPoint({ x: garden.x + 50, y: garden.y }, ctx, true).pose).toBeUndefined();
  });
  it("takes the nearest of two poses", () => {
    const poses = [{ name: "FAR", x: 1000, y: 1000, deg: 0 }, { name: "NEAR", x: 1030, y: 1000, deg: 0 }];
    expect(snapPoint({ x: 1025, y: 1000 }, { ...ctx, poses }, true).pose).toBe("NEAR");
  });
  it("leaves the point alone when off", () => {
    expect(snapPoint({ x: garden.x + 1, y: 1203 }, ctx, false)).toEqual({ p: { x: garden.x + 1, y: 1203 }, guides: [] });
  });
  it("lines up with the point before, else with a tile seam, axis by axis", () => {
    const { p, guides } = snapPoint({ x: 925, y: 1222.2 }, { ...ctx, prev: { x: 900, y: 1700 } }, true);
    expect(p.x).toBe(900);
    expect(p.y).toBeCloseTo(1202.2);
    expect(guides.map(g => g.axis)).toEqual(["x", "y"]);
    expect(snapPoint({ x: 925, y: 1222.2 }, ctx, true).p.x).toBe(925);
  });
  it("prefers the point before to a nearer seam", () => {
    expect(snapPoint({ x: 605, y: 900 }, { ...ctx, prev: { x: 630, y: 100 } }, true).p.x).toBe(630);
  });
});

describe("placeAt", () => {
  const at = { ...ctx, seam: DEFAULT_FIELD.size / 6, size: DEFAULT_FIELD.size };
  it("keeps points on the field, in tenths of a mm", () => {
    expect(placeAt({ x: -500, y: 999.96 }, at, false, 45).w).toEqual({ x: 0, y: 1000, deg: 45 });
    expect(placeAt({ x: 900, y: 9999 }, at, true, 0).w.y).toBe(DEFAULT_FIELD.size);
  });
  it("takes a pose whole: exact coordinates, heading and name", () => {
    const { name, ...pose } = DEFAULT_POSES.find(p => p.name === "B_SHOOT_POS")!;
    expect(placeAt({ x: pose.x + 9, y: pose.y }, at, true, 0).w).toEqual({ ...pose, pose: name });
  });
  it("never leaves the field for a pose outside it", () => {
    const small = { ...at, size: 3300 }; // FAR_CORNER_ZERO_POSITION is at x 3315
    expect(placeAt({ x: 3300, y: 193 }, small, true, 0).w).toMatchObject({ x: 3300, y: 193 });
  });
});

it("snapHeading goes to the nearest 15° unless off, in (-180, 180]", () => {
  expect(snapHeading(37, true)).toBe(30);
  expect(snapHeading(37, false)).toBe(37);
  expect(snapHeading(-178, true)).toBe(180);
});

it("insertIndex picks the nearest segment, the one from the start included", () => {
  const start = { x: 0, y: 0 }, wps = [{ x: 1000, y: 0 }, { x: 1000, y: 1000 }];
  expect(insertIndex(start, wps, { x: 500, y: 10 })).toBe(0);
  expect(insertIndex(start, wps, { x: 990, y: 500 })).toBe(1);
});

it("poseLabel reads as words", () => {
  expect(poseLabel("B_SHOOT_POS")).toBe("B shoot pose");
  expect(poseLabel("PARK_POSITION")).toBe("Park position");
});
