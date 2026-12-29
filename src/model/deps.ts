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

/** The Flowers a look waits for only until the robot is parked in them, so it looks during the pickup. */
export function parkedIn(list: Step[], s: Step, deps = resolveDeps(list)): Extract<Step, { kind: "flower" }>[] {
  if (s.kind !== "look" || !s.params.whileParked) return [];
  return list.filter((x): x is Extract<Step, { kind: "flower" }> => x.kind === "flower" && !!x.params.follower && deps.get(s.id)!.includes(x.id));
}

/** What must be over before each step can end: its dependencies, and for an intake with no time of its own the step it stops with. */
export function endWaits(list: Step[]): Map<string, string[]> {
  const out = resolveDeps(list);
  for (const s of list) {
    if (s.kind === "intake" && s.params.timeMs === undefined && out.has(s.params.stopAfter!)) out.set(s.id, [...out.get(s.id)!, s.params.stopAfter!]);
  }
  return out;
}

/** `ids` and everything they wait for. */
export function reach(deps: Map<string, string[]>, ids: string[]): Set<string> {
  const seen = new Set<string>(), stack = [...ids];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...deps.get(id) ?? []);
  }
  return seen;
}

/** Ids that can reach themselves through the dependency graph. */
export function findCycles(list: Step[], deps = resolveDeps(list)): Set<string> {
  return new Set(list.map(s => s.id).filter(id => reach(deps, deps.get(id)!).has(id)));
}

/** The steps in its list that a step waits for, and the ones that wait for it. */
export function neighbours(list: Step[], id: string): { waits: Step[]; starts: Step[] } {
  const deps = resolveDeps(list);
  return { waits: list.filter(s => deps.get(id)!.includes(s.id)), starts: list.filter(s => deps.get(s.id)!.includes(id)) };
}
