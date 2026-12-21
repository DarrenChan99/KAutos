import { DEFAULT_FIELD as F, DEFAULT_POSES } from "../src/field/field";
import { DEFAULT_ROBOT as R } from "../src/field/robot";
import { obbCorners, obbOverlapsRect, wrapDeg, distPointSeg } from "../src/field/geom";

test("field values from the spec", () => {
  expect(F.size).toBe(3606.8); expect(F.midlineX).toBe(1803.4);
  expect(F.hiveFrame).toEqual({ x0: 1175.3, y0: 1308.7, x1: 2431.5, y1: 2298.1 });
  expect(F.hiveLegs[0]).toEqual({ x0: 1175.3, y0: 1308.7, x1: 1326.1, y1: 2298.1 });
  expect(F.hiveLegs[1]).toEqual({ x0: 2280.7, y0: 1308.7, x1: 2431.5, y1: 2298.1 });
  expect(F.hiveClearance).toBe(777);
  expect(F.cellA).toEqual({ x: 1456.92, y: 2114.93 }); expect(F.cellB).toEqual({ x: 1456.92, y: 1504.55 });
  expect(F.loadingZone).toEqual({ x0: 0, y0: 601.1, x1: 279.4, y1: 1202.3 });
  expect(F.gardenBalls.map(b => b.x)).toEqual([36, 107, 178, 249]);
  expect(F.gardenBalls.every(b => b.y === 3571.3)).toBe(true);
});
test("flowers 3 and 4 are flowers 1 and 2 rotated 180° about the centre", () => {
  const f = (id: number) => F.flowers.find(x => x.id === id)!;
  expect(f(1).p).toEqual({ x: 1200.15, y: 30 }); expect(f(2).p).toEqual({ x: 63.5, y: 2400.3 });
  expect(f(3).p.x).toBeCloseTo(2406.65, 2); expect(f(3).p.y).toBeCloseTo(3576.8, 2); expect(f(3).placeholder).toBe(true);
  expect(f(4).p.x).toBeCloseTo(3543.3, 2); expect(f(4).p.y).toBeCloseTo(1206.5, 2); expect(f(4).placeholder).toBe(true);
});
test("default poses", () => {
  expect(DEFAULT_POSES.find(p => p.name === "ROBOT_START_POS")).toEqual({ name: "ROBOT_START_POS", x: 787, y: 3417.5, deg: 0 });
  expect(DEFAULT_POSES.find(p => p.name === "PARK_POSITION")).toEqual({ name: "PARK_POSITION", x: 309.12, y: 1271.89, deg: 180 });
  expect(DEFAULT_POSES.map(p => p.name)).toEqual(expect.arrayContaining(["GARDEN_POS", "B_SHOOT_POS", "CORNER_ZERO_POSITION", "FAR_CORNER_ZERO_POSITION", "FAR_Y_CORNER_ZERO_POSITION"]));
});
test("robot defaults", () => {
  expect([R.length, R.width, R.capacity, R.tipThreshold, R.vMax, R.aMax, R.lookahead]).toEqual([504, 337, 4, 8, 2100, 4500, 150]);
  expect(R.omegaMax).toBeCloseTo(9.53); expect(R.shotFeedMs).toBe(1200); expect(R.pivotMs).toBe(400);
});
test("oriented rect corners follow heading (length along heading)", () => {
  const c = obbCorners(0, 0, 90, 504, 337);
  expect(Math.max(...c.map(p => p.y))).toBeCloseTo(252); expect(Math.max(...c.map(p => p.x))).toBeCloseTo(168.5);
});
test("SAT overlap: rotated rect near a box corner", () => {
  const box = { x0: 0, y0: 0, x1: 100, y1: 100 };
  expect(obbOverlapsRect(obbCorners(150, 150, 45, 100, 100), box)).toBe(false); // diagonal gap
  expect(obbOverlapsRect(obbCorners(130, 130, 45, 100, 100), box)).toBe(true);
});
test("wrapDeg and distPointSeg", () => {
  expect(wrapDeg(-180)).toBe(180); expect(wrapDeg(270)).toBe(-90);
  expect(distPointSeg({ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
  expect(distPointSeg({ x: -3, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
});
