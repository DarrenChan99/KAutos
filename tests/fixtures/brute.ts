import { insertStep, newProject, newStep, walk } from "../../src/model/project";
import type { Project, StepKind } from "../../src/model/types";
import type { SimOptions } from "../../src/sim/build";
import { simulate, type SimResult } from "../../src/sim/simulate";

/** The same numbers from 0 to 1 for the same seed. */
export const seeded = (seed: number) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

/** Up to three shots among looks, refills, drives and nested branches, with at least one HIVE branch. */
export function randomAuto(rand: () => number): Project {
  const upTo = (n: number) => Math.floor(rand() * n), one = <T,>(...of: T[]): T => of[upTo(of.length)]!;
  let p = newProject("Random"), shots = 0, looks = 0, picks = 0;
  p = { ...p, robot: { ...p.robot, tipThreshold: one(2, 3, 4, 8), hiveLookMaxMm: one(300, 9999), hiveLookMs: 200 } };
  const fill = (owner: string | null, side: "a" | "b" | null, depth: number): void => {
    const add = (kind: StepKind, params: object = {}): string => {
      const s = newStep(p, kind);
      Object.assign(s.params, params);
      p = insertStep(p, owner, side, 999, s);
      return s.id;
    };
    for (let n = 2 + upTo(depth ? 2 : 5); n > 0; n--) {
      const r = rand();
      if (r < 0.35 && shots < 3) {
        shots++;
        add("shoot", { target: one("A", "A", "A", "B", "auto"), shootTimeMs: 600 });
        if (rand() < 0.7) add("flower", { flower: one(1, 2), intakeTimeMs: 200 });
      } else if (r < 0.6 && looks < 3) { looks++; add("look"); }
      else if (r < 0.7) add("drive", { waypoints: [{ x: 900, y: one(1000, 2700), deg: 90 }] });
      else if (depth < 2 && picks < 3) {
        const hive = rand() < 0.75, id = add(hive ? "pickByHive" : "pickBySide");
        if (hive) picks++;
        for (const s of ["a", "b"] as const) if (rand() < 0.6) fill(id, s, depth + 1);
      }
    }
  };
  while (!picks) fill(null, null, 0);
  return p;
}

/** What tells one way to go from another: the side each branch takes, and the Cell really up at each HIVE branch. */
export const way = (sim: SimResult): string => [...sim.chosen].map(([id, side]) => id + side + (sim.picks.get(id)?.actual ?? "")).sort().join();

/** Every way any misses can lead, with up to two looks blind or misread → the fewest things that must go wrong for it. */
export function reachable(p: Project): Map<string, number> {
  const shots: string[] = [], faults: ["blind" | "misread", string][] = [], out = new Map<string, number>();
  walk(p.steps, s => { if (s.kind === "shoot") shots.push(s.id); if (s.kind === "look") faults.push(["blind", s.id], ["misread", s.id]); });
  const sets = [[], ...faults.map(f => [f]), ...faults.flatMap((f, i) => faults.slice(i + 1).map(g => [f, g]))];
  const visit = (i: number, misses: Record<string, number>): void => {
    if (i < shots.length) { for (let n = 0; n <= 4; n++) visit(i + 1, n ? { ...misses, [shots[i]!]: n } : misses); return; }
    for (const set of sets) {
      const of = (kind: string) => set.filter(f => f[0] === kind).map(f => f[1]), opts: SimOptions = { misses, blind: of("blind"), misread: of("misread") };
      const k = way(simulate(p, opts)), n = Object.keys(misses).length + set.length;
      out.set(k, Math.min(out.get(k) ?? Infinity, n));
    }
  };
  visit(0, {});
  return out;
}

export const stepsRun = (sims: SimResult[]): Set<string> => new Set(sims.flatMap(s => [...s.spans.values()].filter(x => !x.disabled).map(x => x.stepId)));

/** Every step that runs with any mix of assumed sides. A HIVE branch can be turned only by a look that no branch before it went by. */
export function assumable(p: Project): Set<string> {
  const seen = new Set<string>(), sims: SimResult[] = [];
  const visit = (assume: NonNullable<SimOptions["assume"]>): void => {
    const sim = simulate(p, { assume }), key = way(sim);
    if (seen.has(key)) return;
    seen.add(key);
    sims.push(sim);
    const looks = [...sim.picks.values()].map(k => k.look);
    for (const [id, side] of sim.chosen) {
      const pick = sim.picks.get(id);
      if (id in assume || (pick && (!pick.look || looks.filter(l => l === pick.look).length > 1))) continue;
      visit({ ...assume, [id]: { side: side === "a" ? "b" : "a", ...(pick?.look && { look: pick.look }) } });
    }
  };
  visit({});
  return stepsRun(sims);
}
