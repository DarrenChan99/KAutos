import type { Project, Step } from "./types";

const kids = (s: Step): Step[][] => s.kind === "section" ? [s.children] : s.kind === "pickByHive" || s.kind === "pickBySide" ? [s.branches.a, s.branches.b] : [];
const hasShot = (s: Step): boolean => s.kind === "shoot" || kids(s).some(l => l.some(hasShot));

/** Walk `list` with trip `n` open; returns the trip open afterwards. `tail`: a shot follows this list on its path.
 *  A step is null when no shot is at/after it on its own path (a withPrev step is live if its partner is).
 *  A withPrev step takes its partner's index; a withPrev container walks from that index, and a withPrev shot closes the pair's trip once. */
function walk(list: Step[], n: number, out: Map<string, number | null>, tail: boolean): number {
  let prev = n, prevLive = false;
  list.forEach((s, i) => {
    const wp = s.after.mode === "withPrev", idx = wp ? prev : n;
    const rest = tail || list.slice(i + 1).some(hasShot);
    const live = hasShot(s) || rest || (wp && prevLive);
    out.set(s.id, live ? idx : null);
    const sub = kids(s).map(l => walk(l, idx, out, rest));
    n = Math.max(n, idx + (s.kind === "shoot" ? 1 : 0), ...sub);
    prev = idx; prevLive = live;
  });
  return n;
}

/** Trip index (1-based) per step id, `null` after the last shot on the step's own path. */
export function trips(p: Project): Map<string, number | null> {
  const out = new Map<string, number | null>();
  walk(p.steps, 1, out, false);
  return out;
}

export const tripCount = (p: Project): number => walk(p.steps, 1, new Map(), false) - 1;
