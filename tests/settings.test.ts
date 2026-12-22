import { exportOpMode } from "../src/export/java";
import { DEFAULT_SETTINGS, newProject } from "../src/model/project";
import type { Project } from "../src/model/types";
import { simulate } from "../src/sim/simulate";
import { KEYS, loadDefaults, saveAuto, saveDefaults, type Store } from "../src/store/library";
import { freshProject, openAuto } from "../src/ui/session";
import { rangeOf, read, robotNotes, SETTINGS, write } from "../src/ui/settingRows";
import { branchAfterTip, flowerTrip, tipOnce } from "./fixtures/projects";

const mem = (): Store => {
  const m = new Map<string, string>();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: k => { m.delete(k); } };
};
const rows = SETTINGS.flatMap(s => s.rows);

const paths = (v: unknown, at = ""): string[] =>
  typeof v === "number" ? [at] : typeof v === "object" && v !== null ? Object.entries(v).flatMap(([k, x]) => paths(x, at ? `${at}.${k}` : k)) : [];

it("offers every robot and field number once", () => {
  const ids = /^field\.flowers\.\d\.id$/;
  expect(rows.flatMap(r => r.at).sort()).toEqual(paths(DEFAULT_SETTINGS).filter(p => !ids.test(p)).sort());
});

describe("the sim and the export survive every number the fields allow", () => {
  const check = (p: Project, what: string) => {
    const sim = simulate(p), max = p.robot.capacity;
    const bad = sim.frames.find(f => ![f.x, f.y, f.deg, f.held, f.count].every(Number.isFinite) || f.held < 0 || f.held > max || !Number.isInteger(f.held));
    expect(bad, what).toBeUndefined();
    expect(exportOpMode(p, sim), what).not.toMatch(/NaN|Infinity/);
  };
  it.each([["flowerTrip", flowerTrip], ["branchAfterTip", branchAfterTip]] as const)("%s", (_, make) => {
    for (const end of ["min", "max"] as const) {
      let all = make();
      for (const r of rows) {
        r.at.forEach((path, i) => check(write(make(), path, rangeOf(make(), r, i)[end]), `${path} ${end}`));
        r.at.forEach((path, i) => { all = write(all, path, rangeOf(all, r, i)[end]); });
      }
      check(all, `all ${end}`);
    }
  });
});

it("the numbers that set the pace do set it", () => {
  const end = (path: string, n: number) => simulate(write(tipOnce(), path, n)).mainDoneT!, usual = simulate(tipOnce()).mainDoneT!;
  expect(end("robot.vMax", 600)).toBeGreaterThan(usual);
  expect(end("robot.shotFeedMs", 2200)).toBe(usual + 2000); // two shots
  expect(end("startDelayMs", 1000)).toBe(usual + 1000);
});

it("a robot that holds fewer balls starts with fewer", () => {
  expect(simulate(write(tipOnce(), "robot.capacity", 2)).frames[0]!.held).toBe(2);
});

it("write changes one number and leaves the project it was given alone", () => {
  const p = newProject(), q = write(p, "field.cellA.x", 1400);
  expect(read(q, "field.cellA.x")).toBe(1400);
  expect(q.field).toEqual({ ...p.field, cellA: { x: 1400, y: p.field.cellA.y } });
  expect(read(p, "field.cellA.x")).toBe(1456.92);
});

it("says which robot constant to change, only when the timing no longer matches it", () => {
  const { robot } = newProject();
  expect(robotNotes(robot)).toEqual([]);
  expect(robotNotes({ ...robot, vMax: 1800 })).toEqual(["Timed at 1800 mm/s. The robot is set to 2100: change PATH_MAX_VELOCITY in PurePursuitConfig to match."]);
});

describe("defaults for new autos", () => {
  it("reach new autos and nothing already saved", () => {
    const st = mem(), old = tipOnce();
    saveAuto(st, old);
    expect(saveDefaults(st, write(write(newProject(), "robot.vMax", 1800), "startDelayMs", 500))).toBeNull();
    expect(freshProject(st)).toMatchObject({ robot: { vMax: 1800, aMax: 4500 }, startDelayMs: 500, steps: [] });
    expect(openAuto(st, old.id).project.robot.vMax).toBe(2100);
  });
  it("fall back number by number when the stored text is damaged", () => {
    const st = mem();
    st.setItem(KEYS.defaults, "{nope");
    expect(loadDefaults(st)).toEqual(DEFAULT_SETTINGS);
    st.setItem(KEYS.defaults, JSON.stringify({ robot: { vMax: "fast", aMax: 3000 }, field: null }));
    expect(loadDefaults(st)).toEqual({ ...DEFAULT_SETTINGS, robot: { ...DEFAULT_SETTINGS.robot, aMax: 3000 } });
  });
  it("give the reason when they can't be stored", () => {
    expect(saveDefaults({ ...mem(), setItem: () => { throw new Error("quota"); } }, newProject())).toContain("quota");
  });
});
