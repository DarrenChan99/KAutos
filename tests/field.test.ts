import { DEFAULT_FIELD as F } from "../src/field/field";
import { obbCorners, obbOverlapsRect, wrapDeg, distPointSeg } from "../src/field/geom";

test("flowers 3 and 4 are flowers 1 and 2 rotated 180° about the centre", () => {
  const f = (id: number) => F.flowers.find(x => x.id === id)!;
  expect(f(1).p).toEqual({ x: 1200.15, y: 30 }); expect(f(2).p).toEqual({ x: 63.5, y: 2400.3 });
  expect(f(3).p.x).toBeCloseTo(2406.65, 2); expect(f(3).p.y).toBeCloseTo(3576.8, 2); expect(f(3).placeholder).toBe(true);
  expect(f(4).p.x).toBeCloseTo(3543.3, 2); expect(f(4).p.y).toBeCloseTo(1206.5, 2); expect(f(4).placeholder).toBe(true);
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
