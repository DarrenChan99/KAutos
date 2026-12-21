import type { Step } from "./types";

export function resolveDeps(list: Step[]): Map<string, string[]> {
  const ids = new Set(list.map(s => s.id));
  const out = new Map<string, string[]>();
  list.forEach((s, i) => {
    const a = s.after;
    out.set(s.id,
      a.mode === "prev" ? (i > 0 ? [list[i - 1]!.id] : [])
      : a.mode === "withPrev" ? (i > 0 ? out.get(list[i - 1]!.id)! : [])
      : a.mode === "custom" ? a.ids.filter(x => ids.has(x))
      : []);
  });
  return out;
}

/** Ids that can reach themselves through the dependency graph. */
export function findCycles(list: Step[]): Set<string> {
  const deps = resolveDeps(list);
  const cyc = new Set<string>();
  for (const id of deps.keys()) {
    const seen = new Set<string>();
    const stack = [...deps.get(id)!];
    while (stack.length) {
      const n = stack.pop()!;
      if (n === id) { cyc.add(id); break; }
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(...(deps.get(n) ?? []));
    }
  }
  return cyc;
}
