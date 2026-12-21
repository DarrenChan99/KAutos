import type { Project, Step } from "./types";

/** Walk `list` with trip `n` open; returns the trip open afterwards. A withPrev step takes its partner's index,
 *  and a withPrev shot closes the pair's trip only once (the counter never drops below partner + 1). */
function walk(list: Step[], n: number, out: Map<string, number>): number {
  let prev = n;
  for (const s of list) {
    const idx = s.after.mode === "withPrev" ? prev : n;
    out.set(s.id, idx);
    if (s.kind === "section") n = walk(s.children, n, out);
    else if (s.kind === "pickByHive" || s.kind === "pickBySide") n = Math.max(walk(s.branches.a, n, out), walk(s.branches.b, n, out));
    else if (s.kind === "shoot") n = Math.max(n, idx + 1);
    prev = idx;
  }
  return n;
}

/** Trip index (1-based) per step id, `null` after the last shot. */
export function trips(p: Project): Map<string, number | null> {
  const raw = new Map<string, number>();
  const open = walk(p.steps, 1, raw);
  return new Map([...raw].map(([id, i]) => [id, i === open ? null : i]));
}

export const tripCount = (p: Project): number => walk(p.steps, 1, new Map()) - 1;
