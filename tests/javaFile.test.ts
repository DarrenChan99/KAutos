import { exportOpMode } from "../src/export/java";
import { findStep, walk } from "../src/model/project";
import type { Project, Step } from "../src/model/types";
import { parseAuto } from "../src/share/autoFile";
import { simulate } from "../src/sim/simulate";
import { adaptive } from "./fixtures/adaptive";
import { bothSides, branchAfterTip, branchInBranch, curves, flowerTrip, nested, tipOnce } from "./fixtures/projects";

const read = (java: string): Project => { const r = parseAuto(java, []); if (!r.ok) throw new Error(r.reason); return r.project; };
const why = (java: string): string => { const r = parseAuto(java, []); return r.ok ? "imported" : r.reason; };
/** Without comments, which don't come back. */
const code = (java: string): string => java.replace(/\/\*\*.*\*\//g, "").replace(/ *\/\/.*/g, "").replace(/^\s*\n/gm, "");
const step = (p: Project, name: string): Step => { let hit!: Step; walk(p.steps, s => { if (s.name === name) hit = s; }); return hit; };
const lineOf = (java: string, text: string): number => java.slice(0, java.indexOf(text)).split("\n").length;
/** What happens and when, by name: the ids are new. */
const run = (p: Project, force?: Record<string, "a" | "b">) => {
  const sim = simulate(p, force ? { force } : {}), name = (id: string) => findStep(p, id.split(":")[0]!)?.step.name ?? id;
  return { spans: [...sim.spans].map(([id, s]) => [name(id), s.start, s.end]).sort(), shots: sim.launches.map(l => [name(l.stepId), l.cell, l.landT]) };
};
const noLoop = (): Project => { const p = nested(); return { ...p, steps: p.steps.filter(s => !s.name.startsWith("cyc")) }; };

test.each([tipOnce, branchAfterTip, noLoop, flowerTrip, bothSides, branchInBranch, curves, adaptive])("%o comes back from its Java, and runs the same", make => {
  const p = make(), java = exportOpMode(p), back = read(java);
  expect(code(exportOpMode(back))).toBe(code(java));
  expect(run(back)).toEqual(run(p));
});

test("changes made by hand", () => {
  const java = exportOpMode(tipOnce())
    .replace(/(DRIVE1_TIMEOUT_MS = )\d+/, "$12 * 1000 + SETTLE_MS").replace("    static final double DRIVE1", "    static final double SETTLE_MS = 250; // mine\n    static final double DRIVE1")
    .replace(/(Position GARDEN_POS = new Position\()[\d.]+/, "$1300")
    .replace(/( {8}add\(auto, "shoot2"|.*shoot2 = add)/, '        WaitAction settle = add(auto, "settle", new WaitAction(SETTLE_MS), drive1);\n$1');
  const p = read(java);
  expect(step(p, "drive1").params).toMatchObject({ timeoutMs: 2250, waypoints: [{ x: 300, pose: "GARDEN_POS" }] });
  expect(step(p, "settle")).toMatchObject({ kind: "wait", params: { ms: 250 } });
});

test("a file it can't read is refused, with the line", () => {
  const java = exportOpMode(branchAfterTip()), swap = (from: string, to: string) => { const bad = java.replace(from, to); return [why(bad), lineOf(bad, to)] as const; };
  let [reason, line] = swap("START_DELAY_MS = 0", "START_DELAY_MS = delay()");
  expect(reason).toBe(`Line ${line}: KAutos doesn't know delay()`);
  [reason, line] = swap("new WaitAction(UP_WAIT_MS)", "new DanceAction(UP_WAIT_MS)");
  expect(reason).toBe(`Line ${line}: KAutos doesn't know new DanceAction(UP_WAIT_MS)`);
  [reason, line] = swap("        shooter.stop();\n        intake.stop();", "        intake.stop();");
  expect(reason).toMatch(/^Line \d+: stopEverythingButDrive isn't as KAutos writes it/);
  [reason, line] = swap("DRIVE1_TIMEOUT_MS = ", "DRIVE1_TIMEOUT_MS = 99");
  expect(reason).toMatch(/^Line \d+: Step "drive1": timeoutMs must be between/);
  expect(why("public class Mine extends KOpMode { }")).toMatch(/there is no buildAuto/);
});

test("a branch's methods have the names it was given, and Java's own names are left alone", async () => {
  const p = adaptive(), java = exportOpMode(p);
  await expect(java).toMatchFileSnapshot("./__golden__/AdaptiveRebuilt.java");
  expect(java).toContain("new PickByHiveAction(Cell.A, shot2AtA(), shot2AtB())");
  expect(step(read(java), "decideShot2").params).toEqual({ cell: "A", aName: "shot2AtA", bName: "shot2AtB" });
  const q = noLoop();
  step(q, "trip").name = "stop";
  expect(exportOpMode(q)).toContain("private KActionSet buildStop()");
  expect(step(read(exportOpMode(q)), "stop").kind).toBe("section");
});

/** The robot file's chart: the Cell of shots 1 to 5 on every route. */
const CHART = ["AAAAA", "AAAAB", "AAABB", "AABBA", "AABBB", "ABBAA", "ABBBA", "ABBBB"];
/** Every way through the steps: the Cells it shoots at, and the side of each branch by name. */
const routes = (steps: Step[]): { cells: string; sides: Record<string, "a" | "b"> }[] => steps.reduce((all, s) => {
  const next = s.kind === "shoot" ? [{ cells: s.params.target, sides: {} }]
    : s.kind === "pickByHive" ? (["a", "b"] as const).flatMap(k => routes(s.branches[k]).map(r => ({ cells: r.cells, sides: { ...r.sides, [s.name]: k } }))) : [{ cells: "", sides: {} }];
  return all.flatMap(r => next.map(n => ({ cells: r.cells + n.cells, sides: { ...r.sides, ...n.sides } })));
}, [{ cells: "", sides: {} }]);
test("AdaptiveBranchingSoloAuto: 8 routes that shoot where the robot's chart does, and run the same after a trip through Java", () => {
  const p = adaptive(), back = read(exportOpMode(p)), all = routes(p.steps);
  expect(all.map(r => r.cells).sort()).toEqual(CHART);
  expect(routes(back.steps)).toEqual(all);
  const forced = (q: Project, sides: Record<string, "a" | "b">) => run(q, Object.fromEntries(Object.entries(sides).map(([name, side]) => [step(q, name).id, side])));
  for (const { sides } of all) expect(forced(back, sides)).toEqual(forced(p, sides));
});
