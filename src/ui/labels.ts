import type { Step } from "../model/types";

/** What a trip is for, from the steps of its group. */
export function tripLabel(steps: Step[]): string {
  const find = <K extends Step["kind"]>(kind: K) => steps.find((s): s is Extract<Step, { kind: K }> => s.kind === kind);
  const flower = find("flower"), shoot = find("shoot");
  if (flower) return `Flower ${flower.params.flower}`;
  if (find("intake")) return "Garden";
  if (!find("drive")) return "Preload";
  return !shoot || shoot.params.target === "auto" ? "Shoot" : `Cell ${shoot.params.target}`;
}
