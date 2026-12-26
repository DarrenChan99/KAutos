import { insertStep, newProject, newStep, updateStep, walk } from "../../src/model/project";
import type { Project, Step, StepKind } from "../../src/model/types";
import type { SimOptions } from "../../src/sim/build";
import { simulate, type SimResult } from "../../src/sim/simulate";

/** The same numbers from 0 to 1 for the same seed. */
export const seeded = (seed: number) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

/** Up to three shots among looks, refills, drives and nested branches, with at least one HIVE branch. */
export function randomAuto(rand: () => number): Project {
  const upTo = (n: number) => Math.floor(rand() * n), one = <T,>(...of: T[]): T => of[upTo(of.length)]!;
  let p = newProject("Random"), shots = 0, looks = 0, picks = 0;
  const tipThreshold = one(2, 3, 4, 8);
  p = { ...p, robot: { ...p.robot, tipThreshold, firstTipThreshold: tipThreshold, hiveLookMaxMm: one(300, 9999), hiveLookMs: 200 } };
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

/** A run for each mix of misses, with up to two looks blind or misread, and how many things go wrong in it. */
export function* everyRun(p: Project): Generator<{ sim: SimResult; faults: number }> {
  const shots: string[] = [], faults: ["blind" | "misread", string][] = [];
  walk(p.steps, s => { if (s.kind === "shoot") shots.push(s.id); if (s.kind === "look") faults.push(["blind", s.id], ["misread", s.id]); });
  const sets = [[], ...faults.map(f => [f]), ...faults.flatMap((f, i) => faults.slice(i + 1).map(g => [f, g]))];
  function* visit(i: number, misses: Record<string, number>): Generator<{ sim: SimResult; faults: number }> {
    if (i < shots.length) { for (let n = 0; n <= 4; n++) yield* visit(i + 1, n ? { ...misses, [shots[i]!]: n } : misses); return; }
    for (const set of sets) {
      const of = (kind: string) => set.filter(f => f[0] === kind).map(f => f[1]);
      yield { sim: simulate(p, { misses, blind: of("blind"), misread: of("misread") }), faults: Object.keys(misses).length + set.length };
    }
  }
  yield* visit(0, {});
}

/** Every way those runs go → the fewest things that must go wrong for it. */
export function reachable(p: Project): Map<string, number> {
  const out = new Map<string, number>();
  for (const { sim, faults } of everyRun(p)) out.set(way(sim), Math.min(out.get(way(sim)) ?? Infinity, faults));
  return out;
}

/** Some steps of these kinds, with short waits and every shot at the auto target. */
function fillList(p: Project, rand: () => number, kinds: StepKind[], most: number, owner: string | null = null, side: "a" | "b" | null = null, depth = 0): Project {
  const upTo = (n: number) => Math.floor(rand() * n), one = <T,>(...of: T[]): T => of[upTo(of.length)]!, holds = (k: StepKind) => k === "section" || k.startsWith("pick");
  for (let n = (depth ? 1 : 4) + upTo(most); n > 0; n--) {
    const kind = one(...kinds.filter(k => depth < 2 || !holds(k))), s = newStep(p, kind);
    const at = () => ({ x: one(700, 900), y: one(900, 2600), deg: 0 });
    Object.assign(s.params, kind === "drive" ? { waypoints: rand() < 0.2 ? [at(), at()] : [at()] } : kind === "flower" ? { flower: one(1, 2), intakeTimeMs: 200 } : kind === "wait" ? { ms: 500 } : kind === "intake" ? { timeMs: 500 } : {});
    p = insertStep(p, owner, side, 999, s);
    if (holds(kind)) for (const to of kind === "section" ? [null] : ["a", "b"] as const) if (rand() < 0.7) p = fillList(p, rand, kinds, 3, s.id, to, depth + 1);
  }
  return p;
}

/** Each step after the last, in groups or not, with no branches. */
export const ordinaryAuto = (rand: () => number): Project => fillList(newProject("Ordinary"), rand, ["drive", "drive", "flower", "shoot", "shoot", "look", "wait", "intake", "pivot", "section"], 8);

/** Groups, branches and empty sides, with steps that start together or wait for any others, and intakes that another step stops. */
export function tangledAuto(rand: () => number): Project {
  const few: StepKind[] = ["drive", "drive", "shoot", "shoot", "wait", "intake", "intake"], more: StepKind[] = ["drive", "flower", "look", "pivot", "section", "pickByHive", "pickBySide"];
  const p = structuredClone(fillList(newProject("Tangled"), rand, rand() < 0.5 ? few : [...few, ...more], 8)), lists = new Set<Step[]>();
  walk(p.steps, (_, list) => { lists.add(list); });
  for (const list of lists) list.forEach((s, i) => {
    const r = rand(), any = () => list[Math.floor(rand() * list.length)]!.id, before = () => list[Math.floor(rand() * i)]!.id;
    if (i && r < 0.1) s.after = { mode: "withPrev" };
    else if (i && r < 0.5) s.after = { mode: "custom", ids: rand() < 0.7 ? [before()] : [before(), before()] };
    else if (r < 0.53) s.after = { mode: "custom", ids: [any()] }; // may make a loop
    else if (r < (s.kind === "wait" || s.kind === "pivot" ? 0.9 : 0.6)) s.after = { mode: "none" };
    const likely = list.slice(0, i).findLast(x => x.kind === (s.kind === "shoot" ? "intake" : "drive")); // a shot after an intake after a drive
    if (likely && (s.kind === "shoot" || s.kind === "intake") && rand() < 0.5) s.after = { mode: "custom", ids: [likely.id] };
    if (s.kind === "intake" && list.length > 1) { s.params.stopAfter = list.find(x => x.kind === "wait" && rand() < 0.7)?.id ?? any(); if (rand() < 0.6) delete s.params.timeMs; }
  });
  return updateStep(p, p.steps[0]!.id, s => s); // ends the intakes that nothing would, as any edit does
}

/** One run with any side of each branch, and any time for every step. Gives the Cell of each shot that starts before a drive has run out of time. */
export function randomRun(p: Project, rand: () => number): [string, "A" | "B"][] {
  const ms = () => rand() < 0.3 ? 0 : Math.floor(rand() * rand() * 6000), late: Record<string, number> = {}, force: Record<string, "a" | "b"> = {};
  const q = structuredClone(p);
  walk(q.steps, s => {
    if (s.kind === "wait") s.params.ms = ms();
    else if (s.kind === "intake") { if (s.params.timeMs !== undefined) s.params.timeMs = ms(); }
    else if (s.kind === "pickByHive" || s.kind === "pickBySide") force[s.id] = rand() < 0.5 ? "a" : "b";
    else if (s.kind !== "section") late[s.id] = ms();
  });
  const robot = { ...q.robot, vMax: 700 + rand() * 1400, hiveLookMs: ms() }, sim = simulate(delayed({ ...q, forceParkMsLeft: 0, robot }, late), { force });
  const out = Math.min(...[...sim.spans.values()].map(x => x.timedOut ?? Infinity));
  return [...sim.aims].filter(([id]) => sim.spans.get(id)!.start <= out).map(([id, cell]) => [id.replace("~", ""), cell]);
}

/** The same auto with some steps starting later: each goes into a group behind a wait. Inside it, a step's id ends in "~". */
const delayed = (p: Project, late: Record<string, number>): Project => Object.entries(late).reduce((q, [id, ms]) => updateStep(q, id, s => ({
  ...newStep(q, "section"), id, after: s.after, children: [{ ...newStep(q, "wait"), after: { mode: "none" }, params: { ms } }, { ...s, id: `${id}~`, after: { mode: "prev" } }],
}) as Step), p);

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
