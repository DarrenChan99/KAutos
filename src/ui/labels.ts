import { resolveDeps } from "../model/deps";
import { findStep } from "../model/project";
import type { Branching, Project, Step } from "../model/types";

/** What a trip is for, from the steps of its group. */
export function tripLabel(steps: Step[]): string {
  const find = <K extends Step["kind"]>(kind: K) => steps.find((s): s is Extract<Step, { kind: K }> => s.kind === kind);
  const flower = find("flower"), shoot = find("shoot");
  if (flower) return `Flower ${flower.params.flower}`;
  if (find("intake")) return "Garden";
  if (!find("drive")) return "Preload";
  return !shoot || shoot.params.target === "auto" ? "Shoot" : `Cell ${shoot.params.target}`;
}

export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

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

export const otherSide = (side: "a" | "b"): "a" | "b" => side === "a" ? "b" : "a";

export const sideName = (s: Branching, side: "a" | "b"): string =>
  s.kind === "pickByHive" ? (side === "a" ? "Up" : "Down") : side === "a" ? "Low y" : "High y";

/** The condition that picks one side of a branch. */
export const sideCondition = (s: Branching, side: "a" | "b"): string =>
  s.kind === "pickByHive" ? `Cell ${s.params.cell} is ${side === "a" ? "up" : "down"}` : `robot is at ${side === "a" ? "low" : "high"} y`;
