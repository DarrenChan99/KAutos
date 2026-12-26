import { places, UNDER, type Place } from "./cards";

/** A card part way through a turn. `body` and `head`: how much of its steps, and of its one line, shows. `low`: that line is at its bottom. */
export interface Spot extends Place { opacity: number; body: number; head: number; low: boolean }

export const mod = (i: number, n: number) => ((i % n) + n) % n;
const mix = (a: number, b: number, p: number) => a + (b - a) * p;
const ramp = (from: number, to: number, x: number) => { const p = Math.min(1, Math.max(0, (x - from) / (to - from))); return p * p * (3 - 2 * p); };

/** The deck turned to `pos`, in cards: 1.5 is half way from the second to the third, and it goes round. At a whole number it is just what `places` says. */
export function reel(n: number, pos: number, h: number): Spot[] {
  const f = Math.floor(pos), p = pos - f, a = places(n, mod(f, n), h), b = places(n, mod(f + 1, n), h);
  const apart = UNDER / 2 * 4 * p * (1 - p); // half way the two in front only touch, so neither is seen to jump over the other
  return a.map((from, i) => {
    const to = b[i]!, near = p < 0.5 ? from : to, front = from.peek === null ? 1 - p : to.peek === null ? p : 0;
    const look = { z: near.z, peek: near.peek, body: ramp(0.28, 0.62, front), head: 1 - ramp(0, 0.28, front), low: (from.peek ?? to.peek) === "bottom" };
    if (p === 0) return { ...from, ...look, opacity: from.shown ? 1 : 0 };
    if (from.peek && to.peek && from.peek !== to.peek) { // from one end of the stack to the other, out of sight on the way
      const opacity = p < 0.5 ? (from.shown ? 1 - ramp(0, 0.4, p) : 0) : to.shown ? ramp(0.6, 1, p) : 0;
      return { ...near, ...look, opacity, shown: opacity > 0 };
    }
    const opacity = mix(from.shown ? 1 : 0, to.shown ? 1 : 0, p), gap = front ? apart : 0;
    return { ...look, y: mix(from.y, to.y, p) + (look.low ? gap : 0), h: mix(from.h, to.h, p) - gap, inset: mix(from.inset, to.inset, p), opacity, shown: opacity > 0 };
  });
}

/** A spring that never swings past, from `x` at speed `v` towards `to`: where it is `dt` seconds on, the same however many frames that takes. */
export function glide(x: number, v: number, to: number, stiff: number, dt: number): { x: number; v: number } {
  const off = x - to, k = v + stiff * off, e = Math.exp(-stiff * dt);
  return { x: to + (off + k * dt) * e, v: (v - stiff * k * dt) * e };
}

const CARD_PX = 230, REST_MS = 140, STILL_MS = 110, NOTCH_PX = 80, GLIDE_MS = 160, MOST = 4;
/**
 * One push of a wheel or trackpad, with what it glides on for. `from`: the card it began at. `goal`: where the deck should be, on a whole card once `landed`.
 * `own`: it began by scrolling something in the card, and stays with that.
 */
export interface Push { last: number; from: number; goal: number; dy: number; speed: number; falls: number; low: number; landed: boolean; own: boolean }

/** Picks the card a push ends on: as far as it would glide, but a light one still turns one card. */
export function land(q: Push, glides = true): Push {
  const by = q.goal + (glides ? q.speed * GLIDE_MS / CARD_PX : 0) - q.from, far = Math.abs(by);
  return { ...q, landed: true, low: Math.abs(q.dy), goal: q.from + (far < 0.12 ? 0 : Math.sign(by) * Math.min(MOST, Math.max(1, Math.round(far)))) };
}
/** Has it stopped without landing, as fingers do and a wheel with notches does? */
export const stopped = (q: Push, t: number) => !q.landed && !q.own && t - q.last > STILL_MS;

/** A wheel event: the deck goes with the fingers, and lands as soon as they have let go, which shows as a push that only gets weaker. `at`: the card the deck is going to. */
export function pushed(was: Push | null, at: number, dy: number, t: number, scrolls: boolean): Push {
  const size = Math.abs(dy), on = was && t - was.last < REST_MS ? was : null;
  if (on?.own) return { ...on, last: t };
  if (on?.landed && !(dy * on.dy < 0 ? size > 3 : size > on.low * 1.6 + 4)) return { ...on, last: t, low: Math.min(on.low, size) }; // the rest of its glide
  if (!on || on.landed) {
    const q: Push = { last: t, from: at, goal: at + dy / CARD_PX, dy, speed: 0, falls: 0, low: size, landed: false, own: scrolls };
    return !scrolls && size >= NOTCH_PX ? land(q) : q;
  }
  const speed = mix(on.speed, dy / Math.max(8, t - on.last), 0.4), falls = dy * on.dy < 0 || size > Math.abs(on.dy) ? 0 : size < Math.abs(on.dy) ? on.falls + 1 : on.falls;
  const q = { ...on, last: t, goal: on.goal + dy / CARD_PX, dy, speed, falls };
  return falls >= 4 ? land(q) : q;
}
