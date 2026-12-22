import { clientToField, fitView, pxPerMm, readout, zoomAt, zoomLabel } from "../src/ui/view";

const SIZE = 3606.8;
const fit = fitView(SIZE);

describe("view", () => {
  it("clientToField inverts a letterboxed fit", () => {
    const box = { left: 30, top: 20, width: 800, height: 600 }, s = pxPerMm(fit, box);
    expect(s).toBeCloseTo(600 / 3726.8); // the height limits
    for (const [x, y] of [[0, 0], [SIZE, 0], [0, SIZE], [SIZE, SIZE], [SIZE / 2, SIZE / 2]] as const) {
      // the field centre sits at the box centre
      const p = clientToField(fit, box, { x: 430 + (x - SIZE / 2) * s, y: 320 + (y - SIZE / 2) * s });
      expect(p.x).toBeCloseTo(x);
      expect(p.y).toBeCloseTo(y);
    }
  });
  it("zoomAt keeps the point under the cursor fixed, also when clamped", () => {
    const box = { left: 0, top: 0, width: 800, height: 600 }, cursor = { x: 300, y: 450 };
    const at = clientToField(fit, box, cursor);
    for (const factor of [1.5, 100, 0.01]) {
      const p = clientToField(zoomAt(fit, at, factor), box, cursor);
      expect(p.x).toBeCloseTo(at.x);
      expect(p.y).toBeCloseTo(at.y);
    }
    expect(fit.w / zoomAt(fit, at, 100).w).toBeCloseTo(8);
    expect(fit.w / zoomAt(fit, at, 0.01).w).toBeCloseTo(0.5);
  });
  it("zoomLabel says Fit only for the fitted view", () => {
    expect(zoomLabel(fit, fit)).toBe("Fit");
    expect(zoomLabel({ ...fit, w: fit.w / 1.5, h: fit.h / 1.5 }, fit)).toBe("150%");
    expect(zoomLabel({ ...fit, x: fit.x + 300 }, fit)).toBe("100%");
  });
  it("readout rounds to whole mm and is empty off the field", () => {
    expect(readout({ x: 786.6, y: 3417.5 }, SIZE)).toBe("787, 3418");
    expect(readout({ x: -1, y: 10 }, SIZE)).toBeNull();
    expect(readout({ x: 10, y: SIZE + 1 }, SIZE)).toBeNull();
  });
});
