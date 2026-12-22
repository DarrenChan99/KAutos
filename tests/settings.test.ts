import { exportOpMode } from "../src/export/java";
import { newProject } from "../src/model/project";
import { DEFAULT_SETTINGS, rangeOf, read, robotNotes, SETTINGS, settingsFrom, write } from "../src/model/settings";
import type { Project } from "../src/model/types";
import { simulate } from "../src/sim/simulate";
import { outcomes } from "../src/sim/outcomes";
import { undecided } from "../src/export/values";
import { KEYS, loadDefaults, saveAuto, saveDefaults, type Store } from "../src/store/library";
import { freshProject, openAuto } from "../src/ui/session";
import { branchAfterTip, flowerTrip, tipOnce } from "./fixtures/projects";

const mem = (): Store => {
  const m = new Map<string, string>();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: k => { m.delete(k); } };
};
const rows = SETTINGS.flatMap(s => s.rows);

const openStored = (p: Project): Project => {
  const st = mem();
  saveAuto(st, p);
  return openAuto(st, p.id).project;
};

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
    const list = outcomes(p);
    if (!undecided(p, list).length) expect(exportOpMode(p, list), what).not.toMatch(/NaN|Infinity/); // a start delay can leave no time for a shot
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

it("says which robot constant to change, only when the simulation no longer matches it", () => {
  const p = newProject(), note = (path: string, n: number) => robotNotes(write(p, path, n));
  expect(robotNotes(p)).toEqual([]);
  expect(note("robot.vMax", 1800)).toEqual(["Timed at 1800 mm/s. The robot is set to 2100: change PATH_MAX_VELOCITY in PurePursuitConfig to match."]);
  expect(note("robot.pivotMs", 600)).toEqual(["Timed at 600 ms for an intake pivot. The robot is set to 400: change PIVOT_MOVE_MS in IntakeConfig to match."]);
  expect(note("robot.length", 480)).toEqual([]);
  expect(note("robot.capacity", 3)).toEqual(["Simulated with a capacity of 3. The robot is set to 4: change CAPACITY in BeamBreakConfig to match."]);
  expect(note("field.cellA.x", 1400)).toEqual(["Simulated with Cell A at 1400, 2114.93. The robot is set to 1456.92, 2114.93: change TARGET_POINT_1 in ShooterConfig to match."]);
  expect(note("field.cellB.y", 1500)).toEqual(["Simulated with Cell B at 1456.92, 1500. The robot is set to 1456.92, 1504.55: change TARGET_POINT_2 in ShooterConfig to match."]);
});

describe("numbers from storage", () => {
  const from = (path: string, n: number) => read(settingsFrom(write(newProject(), path, n)), path);
  it("come into range, whole where a part makes no sense", () => {
    expect([from("robot.capacity", 2.5), from("robot.capacity", -1), from("robot.vMax", 0), from("robot.vMax", 1e9), from("forceParkMsLeft", -5)]).toEqual([3, 1, 300, 3000, 0]);
    expect(openStored(write(tipOnce(), "robot.capacity", -1)).robot.capacity).toBe(1);
  });
  it("keep a side's ends in order", () => {
    const z = settingsFrom(write(write(newProject(), "field.loadingZone.x0", 500), "field.loadingZone.x1", 200)).field.loadingZone;
    expect(z.x0).toBeLessThanOrEqual(z.x1);
  });
  it("come back as they were when the fields allow them, also with a smaller field", () => {
    for (const r of rows) for (const end of ["min", "max"] as const) r.at.forEach((path, i) => {
      const p = write(newProject(), path, rangeOf(newProject(), r, i)[end]);
      expect(read(settingsFrom(p), path), path).toBe(read(p, path));
    });
    const small = write(newProject(), "field.size", 3000);
    expect(settingsFrom(small).field).toEqual(small.field);
  });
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
