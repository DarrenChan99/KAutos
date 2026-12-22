import { endWaits, reach, resolveDeps } from "../model/deps";
import { findStep, walk, type Hit } from "../model/project";
import type { Project, Step } from "../model/types";
import { flowerPoses } from "../sim/build";
import type { SimResult } from "../sim/simulate";

type Mover = Extract<Step, { kind: "drive" | "flower" }>;
/** Two steps that don't wait for each other, though what happens depends on which is quicker. */
export type Race = [Step, Step];

/** Is `a` sure to be over before `b` starts, whatever each step takes? Each is given with what it is in, the outermost first. */
function before(a: Hit[], b: Hit[]): boolean {
  const i = a.findIndex((h, i) => h.step !== b[i]?.step);
  if (i < 0 || a[i]!.list !== b[i]?.list) return false;
  const { list } = a[i]!;
  return reach(endWaits(list), resolveDeps(list).get(b[i]!.step.id)!).has(a[i]!.step.id);
}

/**
 * With the sides this run's branches take, could the robot be on the other half when the shot starts, only because steps take longer or shorter?
 * Then the auto target would be the other Cell. Gives two steps that race for it, or null.
 * It goes by the points of the paths the robot may then be on, so it can say yes to a timing that never happens.
 */
export function raceFor(p: Project, sim: SimResult, shot: Step): Race | null {
  const aim = sim.aims.get(shot.id)!, elsewhere = (y: number) => (y > p.field.size / 2 ? "A" : "B") !== aim;
  const path = new Map<Step, Hit[]>();
  const place = (id: string): Hit[] => { const hit = findStep(p, id)!; return hit.parent ? [...place(hit.parent.id), hit] : [hit]; };
  const isLive = (hits: Hit[]) => hits.every(({ step, list, parent }) => {
    const side = parent && sim.chosen.get(parent.id);
    return !sim.spans.get(step.id)?.disabled && !(side && "branches" in parent && parent.branches[side] !== list);
  });
  path.set(shot, place(shot.id));
  const isBefore = (a: Step, b: Step) => before(path.get(a)!, path.get(b)!);
  const movers: Mover[] = [];
  walk(p.steps, s => {
    if (s.kind !== "flower" && !(s.kind === "drive" && s.params.waypoints.length)) return;
    path.set(s, place(s.id));
    if (isLive(path.get(s)!) && !isBefore(shot, s)) movers.push(s);
  });

  const points = (m: Mover) => { if (m.kind === "drive") return m.params.waypoints; const [at, end] = flowerPoses(p, m); return [{ y: at.y + 100 }, at, end]; };
  const past = movers.filter(m => isBefore(m, shot)), loose = movers.filter(m => !past.includes(m));
  // The robot was at the end of one of these when the last of them was over. From there only the loose ones can have moved it.
  const last = past.filter(m => !past.some(n => isBefore(m, n)));
  const on = loose.find(m => points(m).some(q => elsewhere(q.y)));
  if (on) return [on, shot];
  const race: Race | null = last.length > 1 ? [last[0]!, last[1]!] : loose.length ? [loose[0]!, shot] : null; // null: the run has it right
  return race && (last.length ? last.some(m => elsewhere(points(m).at(-1)!.y)) : elsewhere(p.start.y)) ? race : null;
}
