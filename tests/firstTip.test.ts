import type { Project } from "../src/model/types";

/** The app with the defaults it ships with: setup.ts gives the other tests a first tip like any other. */
async function app() {
  vi.resetModules();
  return {
    ...await import("../src/field/robot"), ...await import("../src/sim/simulate"), ...await import("../src/model/settings"),
    ...await import("../src/ui/fieldGeom"), ...await import("../src/ui/problems"), ...await import("./fixtures/projects"),
  };
}

describe("Cell A's first tip", () => {
  it("takes 3 balls, and every later tip 8", async () => {
    const { simulate, shootOnly, cellCount } = await app(), r = simulate(shootOnly()), tip = r.events.find(e => e.type === "tip")!;
    expect(cellCount(r, 0, "A")).toEqual({ n: 0, of: 3 });
    expect(tip).toMatchObject({ cell: "A", t: r.launches[2]!.landT });
    expect(cellCount(r, tip.t, "A")).toEqual({ n: 3, of: 3 }); // swinging down
    expect(cellCount(r, tip.t, "B")).toEqual({ n: 0, of: 8 });
    expect(r.score.tips).toBe(20);
  });
  it("still tips with one miss, but not with two", async () => {
    const { simulate, shootOnly } = await app(), p = shootOnly(), last = (balls: number) => simulate(p, { misses: { [p.steps[0]!.id]: balls } }).frames.at(-1)!;
    expect([last(1).tips, last(2).tips, last(2).count, last(2).need]).toEqual([1, 0, 2, 3]);
  });
  it("doesn't warn about the preload's spare ball, but does about a later shot at the down Cell", async () => {
    const { simulate, shootOnly, tipOnce, runProblems } = await app(), of = (p: Project) => runProblems(p, simulate(p)).map(q => q.key.split(":")[1]);
    expect(of(shootOnly())).toEqual([]);
    expect(of(tipOnce())).toContain("wasted");
  });
  it("is in autos saved before the setting was", async () => {
    const { settingsFrom, shootOnly } = await app(), { firstTipThreshold, ...old } = shootOnly().robot;
    expect(firstTipThreshold).toBe(3);
    expect(settingsFrom({ ...shootOnly(), robot: old }).robot.firstTipThreshold).toBe(3);
  });
});
