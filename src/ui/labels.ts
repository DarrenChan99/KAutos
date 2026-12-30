import { resolveDeps } from "../model/deps";
import type { Vec } from "../field/geom";
import { findStep } from "../model/project";
import type { Branching, Project, Step } from "../model/types";
import type { Outcome } from "../sim/outcomes";
import { causeText, plural } from "../sim/words";

/** Do the drives go nearer to pollen placed by hand than to the garden's? */
function toPollen(steps: Step[], { field, pollen = [] }: Pick<Project, "field" | "pollen">): boolean {
  const points = steps.flatMap(s => s.kind === "drive" ? s.params.waypoints : []);
  const nearest = (balls: Vec[]) => Math.min(...points.flatMap(w => balls.map(b => Math.hypot(b.x - w.x, b.y - w.y))));
  return nearest(pollen) < nearest(field.gardenBalls);
}

/** What a trip is for, from the steps of its group. */
export function tripLabel(steps: Step[], p: Pick<Project, "field" | "pollen">): string {
  const find = <K extends Step["kind"]>(kind: K) => steps.find((s): s is Extract<Step, { kind: K }> => s.kind === kind);
  const flower = find("flower"), shoot = find("shoot");
  if (flower) return `Flower ${flower.params.flower}`;
  if (find("intake")) return toPollen(steps, p) ? "Pollen" : "Garden";
  if (!find("drive")) return "Preload";
  return !shoot || shoot.params.target === "auto" ? "Shoot" : `Cell ${shoot.params.target}`;
}

/** What a step waits for, by name. */
export function depLabel(list: Step[], s: Step): string {
  const i = list.indexOf(s);
  if (s.after.mode === "withPrev" && i > 0) return `with ${list[i - 1]!.name}`;
  const names = resolveDeps(list).get(s.id)!.map(id => list.find(x => x.id === id)!.name);
  return names.length ? `after ${names.join(", ")}` : "start";
}

/** The few words that tell a step from others of its kind. */
export function stepSummary(s: Step, p: Project): string {
  switch (s.kind) {
    case "drive": return plural(s.params.waypoints.length, "point");
    case "shoot": return s.params.target === "auto" ? "auto" : `Cell ${s.params.target}`;
    case "spinUp": return `Cell ${s.params.cell}`;
    case "intake": {
      const { side, stopAfter, timeMs } = s.params, until = stopAfter && findStep(p, stopAfter)?.step.name;
      return until ? `${side} · until ${until}` : timeMs === undefined ? side : `${side} · ${timeMs} ms`;
    }
    case "pivot": return `${s.params.side} ${s.params.pos}`;
    case "flower": return `Flower ${s.params.flower}`;
    case "wait": return `${s.params.ms / 1000} s`;
    case "arm": return s.params.pos;
    case "look": return `Cell ${s.params.cell}`;
    case "section": return plural(s.children.length, "step");
    case "pickByHive": return `Cell ${s.params.cell}`;
    case "pickBySide": return "by side";
  }
}

export const sideName = (s: Branching, side: "a" | "b"): string =>
  s.kind === "pickByHive" ? (side === "a" ? "Up" : "Down") : side === "a" ? "Low y" : "High y";

/** The Cells it shoots at, in order. Ways with the same ones also say which sides their branches take. */
export function routeName(p: Project, o: Outcome, all: Outcome[]): string {
  const cells = (r: Outcome) => r.sim.events.filter(e => e.type === "shot").map(e => e.cell).join(" ") || "No shots";
  const same = all.filter(r => cells(r) === cells(o)).length > 1;
  return same ? `${cells(o)} (${o.picks.map(k => sideName(findStep(p, k.stepId)!.step as Branching, k.side)).join(", ")})` : cells(o);
}

/** Why the auto goes this way, in few words: which of its shots miss. Ways that would read the same say more. */
export function routeWhy(p: Project, o: Outcome, all: Outcome[]): string {
  const say = (r: Outcome): string => {
    const shots = r.sim.events.filter(e => e.type === "shot").map(e => e.stepId), at = r.cause.map(c => c.kind === "miss" ? shots.indexOf(c.stepId) + 1 : 0);
    if (r.cause.every(c => c.kind === "asPlanned")) return "As planned";
    if (at.includes(0)) return causeText(p, r.cause);
    const n = at.sort((a, b) => a - b).map(String);
    return n.length === 1 ? `Shot ${n[0]} misses` : `Shots ${n.slice(0, -1).join(", ")} and ${n.at(-1)} miss`;
  };
  const every = (r: Outcome) => r.cause.every(c => c.kind === "miss" && c.balls === r.sim.launches.filter(l => l.stepId === c.stepId).length);
  const own = say(o), same = all.filter(r => say(r) === own);
  if (same.length < 2) return own;
  return !every(o) ? own : same.filter(every).length === 1 ? `${own} every ball` : causeText(p, o.cause);
}

/** The cause, and for misses alone what they leave the HIVE like when the next branch asks. */
export function outcomeTitle(p: Project, { cause, picks, sim }: Outcome): string {
  const from = Math.min(...cause.map(c => c.kind === "miss" ? sim.spans.get(c.stepId)!.start : -1));
  const next = from < 0 ? undefined : picks.find(k => sim.picks.has(k.stepId) && sim.spans.get(k.stepId)!.start > from);
  return causeText(p, cause) + (next ? `, Cell ${sim.picks.get(next.stepId)!.actual} stays up` : "");
}
