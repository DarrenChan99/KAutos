import { insertStep, newProject, newStep } from "../src/model/project";
import type { Project, Step, StepKind } from "../src/model/types";
import { outcomes, routesOf } from "../src/sim/outcomes";
import { simulate } from "../src/sim/simulate";
import { routeName } from "../src/ui/labels";
import { branchAfterTip, shootOnly } from "./fixtures/projects";

/** Preload at A, Flower 2, a look, then Cell A or B by what it saw. The preload is enough to tip it. */
function twoWays(): Project {
  let p: Project = newProject("TwoWays"); p = { ...p, robot: { ...p.robot, tipThreshold: 4, firstTipThreshold: 4 } };
  const make = (kind: StepKind, cfg: (s: any) => void = () => {}): Step => { const s = newStep(p, kind); cfg(s); return s; };
  const pick = make("pickByHive", s => { s.params.cell = "A"; });
  for (const s of [make("shoot", s => { s.params.target = "A"; }), make("flower", s => { s.params.flower = 2; }), make("look", s => { s.params.cell = "A"; }), pick]) p = insertStep(p, null, null, 99, s);
  p = insertStep(p, pick.id, "a", 0, make("shoot", s => { s.params.target = "A"; }));
  return insertStep(p, pick.id, "b", 0, make("shoot", s => { s.params.target = "B"; }));
}

describe("the branches to pick from", () => {
  const p = twoWays(), list = outcomes(p), routes = routesOf(p, list);
  it("has each way the branches can go once, the plan first", () => {
    expect(routes.map(r => routeName(p, r, routes))).toEqual(["A B", "A A"]);
    expect(routes[0]!.cause).toEqual([{ kind: "asPlanned" }]);
  });
  it("gets there by missed shots alone, never by a camera that fails", () => {
    expect(list.some(o => o.cause.some(c => c.kind === "blind"))).toBe(true); // it is among the outcomes
    expect(routes.flatMap(r => r.cause).every(c => c.kind === "miss" || c.kind === "asPlanned")).toBe(true);
  });
  it("shows the run its own cause makes, when the outcome was first found by a camera that fails", () => {
    const miss = routes[1]!, blind = list.find(o => o.cause.some(c => c.kind === "blind"))!, [r] = routesOf(p, [{ ...blind, picks: miss.picks, also: [miss.cause] }]);
    expect(r!.cause).toEqual(miss.cause);
    expect(r!.sim.events).toEqual(miss.sim.events);
  });
  it("runs the branch it names", () => {
    for (const r of routes) {
      const sim = simulate(p, r.opts);
      expect(sim.events.filter(e => e.type === "shot").map(e => e.cell).join(" ")).toBe(routeName(p, r, routes));
      expect([...sim.chosen.values()]).toEqual(r.picks.map(k => k.side));
    }
  });
  it("tells ways with the same shots apart by the sides they take", () => {
    const [r] = routes, twin = { ...r!, picks: r!.picks.map(k => ({ ...k, side: "a" as const })) };
    expect(routeName(p, r!, [r!, twin])).toBe("A B (Down)");
    expect(routeName(p, twin, [r!, twin])).toBe("A B (Up)");
  });
  it("is one at most for an auto without branches, so there is nothing to pick", () => {
    expect(routesOf(shootOnly(), outcomes(shootOnly())).length).toBeLessThanOrEqual(1);
    const q = branchAfterTip();
    expect(routesOf(q, outcomes(q)).length).toBeGreaterThan(1);
  });
});
