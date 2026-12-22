import { fmtMm, fmtS, parseNum, pathLength } from "../src/ui/format";

test("parseNum rejects junk", () => {
  for (const text of ["", "-", "abc", "NaN", "1e9", "Infinity", "9".repeat(400)]) expect(parseNum(text)).toBeNull();
  expect(parseNum("5000", { max: 3606.8 })).toBeNull();
  expect(parseNum("-5", { min: 0 })).toBeNull();
  expect(parseNum(" 472.6 ")).toBe(472.6);
  expect(parseNum("-.5")).toBe(-0.5);
  expect(parseNum("3606.8", { min: 0, max: 3606.8 })).toBe(3606.8);
});

test("pathLength runs from the start through every point", () => {
  expect(pathLength({ x: 0, y: 0 }, [{ x: 300, y: 400 }, { x: 300, y: 1000 }])).toBe(1100);
});

test("times and distances", () => {
  expect(fmtS(14000)).toBe("14.0 s");
  expect(fmtMm(472.6)).toBe("472.6");
  expect(fmtMm(787)).toBe("787.0");
});
