import { resolveDeps } from "../model/deps";
import { findStep, isBranch, walk } from "../model/project";
import type { Branching, Project, Step } from "../model/types";
import type { Cause, Outcome } from "../sim/outcomes";

/** What a trip is for, from the steps of its group. */
export function tripLabel(steps: Step[]): string {
  const find = <K extends Step["kind"]>(kind: K) => steps.find((s): s is Extract<Step, { kind: K }> => s.kind === kind);
  const flower = find("flower"), shoot = find("shoot");
  if (flower) return `Flower ${flower.params.flower}`;
  if (find("intake")) return "Garden";
  if (!find("drive")) return "Preload";
  return !shoot || shoot.params.target === "auto" ? "Shoot" : `Cell ${shoot.params.target}`;
}

export const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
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

export const sideName = (s: Branching, side: "a" | "b"): string =>
  s.kind === "pickByHive" ? (side === "a" ? "Up" : "Down") : side === "a" ? "Low y" : "High y";

/** The condition that picks one side of a branch. */
export const sideCondition = (s: Branching, side: "a" | "b"): string =>
  s.kind === "pickByHive" ? `Cell ${s.params.cell} is ${side === "a" ? "up" : "down"}` : `robot is at ${side === "a" ? "low" : "high"} y`;

/** What is different from the plan, as one sentence. */
export function causeText(p: Project, cause: Cause[]): string {
  let hives = 0;
  walk(p.steps, s => { if (s.kind === "pickByHive") hives++; });
  const once = cause.filter((c, i) => c.kind !== "blind" || !cause.slice(0, i).some(o => o.kind === "blind" && o.stepId === c.stepId)); // it can miss two looks before one branch
  const parts = once.map((c, i) => {
    if (c.kind === "asPlanned") return "As planned";
    const s = findStep(p, c.stepId)?.step, name = s?.name ?? "A deleted step";
    if (c.kind === "miss") return `${name} misses ${plural(c.balls, "ball")}`;
    if (c.kind === "misread") return `${name} is too far away and reads ${s?.kind === "look" ? `Cell ${s.params.cell}` : "the HIVE"} as down`;
    if (c.kind === "blind") return `${i ? "the camera" : "Camera"} can't see the HIVE${hives > 1 ? ` before ${name}` : ""}`;
    return `${i ? "assuming" : "Assuming"} ${s && isBranch(s) ? sideCondition(s, c.side).replace(/^robot/, "the robot") : "it goes the other way"} at ${name}`;
  });
  return parts.map((text, i) => i === 0 ? text : i === parts.length - 1 ? `, and ${text}` : `, ${text}`).join("");
}

/** The same, to go before what then happens. */
export const whenText = (p: Project, cause: Cause[]): string => {
  const text = causeText(p, cause);
  return text.startsWith("Assuming") ? text : `When ${text.replace(/^Camera/, "the camera")}`; // step names start lower case
};

/** The cause, and for misses alone what they leave the HIVE like when the next branch asks. */
export function outcomeTitle(p: Project, { cause, picks, sim }: Outcome): string {
  const from = Math.min(...cause.map(c => c.kind === "miss" ? sim.spans.get(c.stepId)!.start : -1));
  const next = from < 0 ? undefined : picks.find(k => sim.picks.has(k.stepId) && sim.spans.get(k.stepId)!.start > from);
  return causeText(p, cause) + (next ? `, Cell ${sim.picks.get(next.stepId)!.actual} stays up` : "");
}
