import { findStep, isBranch, walk } from "../model/project";
import type { Branching, Project } from "../model/types";
import type { Cause } from "./outcomes";

export const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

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
