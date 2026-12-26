import { describe, expect, it } from "vitest";
import { places } from "../src/ui/cards";
import { glide, land, pushed, reel, stopped, type Push } from "../src/ui/reel";

describe("the deck part way through a turn", () => {
  it("at rest is exactly what the cards' places say, round and round", () => {
    for (const h of [360, 560, 900]) for (let n = 1; n <= 8; n++) for (let f = -n; f < 2 * n; f++) {
      const want = places(n, ((f % n) + n) % n, h);
      expect(reel(n, f, h).map(({ y, h, inset, z, peek, shown }) => ({ y, h, inset, z, peek, shown }))).toEqual(want);
    }
  });
  it("never jumps: a small turn is a small move of everything in sight", () => {
    for (const h of [360, 900]) for (let n = 2; n <= 8; n++) for (let pos = 0, d = 0.002; pos < n; pos += d) {
      const a = reel(n, pos, h), b = reel(n, pos + d, h);
      a.forEach((p, i) => {
        const q = b[i]!;
        expect(Math.abs(p.opacity - q.opacity)).toBeLessThan(0.02);
        if (p.opacity < 0.02 || q.opacity < 0.02) return;
        expect(Math.max(Math.abs(p.y - q.y), Math.abs(p.h - q.h), Math.abs(p.y + p.h - q.y - q.h))).toBeLessThan(3);
        expect(Math.max(Math.abs(p.body - q.body), Math.abs(p.head - q.head))).toBeLessThan(0.02);
      });
    }
  });
  it("never shows a card's title twice", () => {
    for (let pos = 0; pos < 5; pos += 0.01) for (const q of reel(5, pos, 700)) expect(Math.min(q.body, q.head)).toBe(0);
  });
  it("half way the two in front only touch, so changing which is on top can't be seen", () => {
    const [a, b] = reel(5, 1.5, 700).slice(1, 3);
    expect(a!.y + a!.h).toBeCloseTo(b!.y, 5);
  });
});

it("the spring lands without swinging past, the same at 60 and 120 frames a second", () => {
  const run = (fps: number) => { let q = { x: 0, v: 0 }, most = 0; for (let i = 0; i < fps; i++) { q = glide(q.x, q.v, 1, 11, 1 / fps); most = Math.max(most, q.x); } return { x: q.x, most }; };
  expect(run(60).x).toBeCloseTo(run(120).x, 9);
  expect(run(60).x).toBeGreaterThan(0.999);
  expect(run(60).most).toBeLessThanOrEqual(1);
});

describe("a push", () => {
  type E = [dt: number, dy: number, scrolls?: boolean];
  const run = (events: E[], from = 0) => {
    let push: Push | null = null, t = 1000, at = from;
    for (const [dt, dy, scrolls = false] of events) { t += dt; if (push && stopped(push, t)) push = land(push, false); if (push && !push.own) at = Math.round(push.goal); push = pushed(push, at, dy, t, scrolls); }
    return push!.own ? at : (push!.landed ? push! : land(push!, false)).goal;
  };
  const swipe = (peak: number): E[] => Array.from({ length: 60 }, (_, i) => [16, peak * Math.min(1, (i + 1) / 5) * 0.93 ** Math.max(0, i - 5)]); // with its glide
  it("a light swipe turns one card, a strong one a few", () => {
    expect([run(swipe(6)), run(swipe(-6)), run(swipe(14)), run(swipe(-14))]).toEqual([1, -1, 1, -1]);
    expect(run(swipe(70))).toBeGreaterThan(1);
    expect(run(swipe(70))).toBeLessThanOrEqual(4);
  });
  it("a notch turns one card, and a brush of the fingers none", () => {
    expect([run([[0, 100]]), run([[0, -120], [300, -120], [300, -120]]), run([[0, 5], [16, 5]])]).toEqual([1, -3, 0]);
  });
  it("a second swipe during the glide of the first counts, and one back too", () => {
    expect(run([...swipe(14).slice(0, 25), ...swipe(14)])).toBe(2);
    expect(run([...swipe(14).slice(0, 25), ...swipe(-14)])).toBe(0);
  });
  it("one that scrolls the steps never turns the deck, but the next one from their end does", () => {
    expect(run([[0, 30, true], [16, 60, true], [16, 90], [16, 90]])).toBe(0);
    expect(run([[0, 30, true], [16, 90], [200, 90]])).toBe(1);
  });
});
