import { addPollen, clearPollen, insertStep, MAX_POLLEN, movePollen, newProject, newStep, removePollen } from "../src/model/project";
import type { Project, Step } from "../src/model/types";
import { autoFile, parseAuto } from "../src/share/autoFile";
import { simulate } from "../src/sim/simulate";
import { isProject } from "../src/store/library";
import { ballsAt } from "../src/ui/fieldGeom";
import { tripLabel } from "../src/ui/labels";
import { keyAction } from "../src/ui/session";

/** Shoots the preload, then drives 1 m along x with both intakes on. */
function sweep(): Project {
  let p: Project = { ...newProject("Sweep"), start: { x: 700, y: 700, deg: 0 } };
  const shoot = newStep(p, "shoot"); p = insertStep(p, null, null, 0, shoot);
  const drive = newStep(p, "drive"); if (drive.kind === "drive") drive.params.waypoints = [{ x: 1700, y: 700, deg: 0 }]; p = insertStep(p, null, null, 1, drive);
  const intake = newStep(p, "intake"); if (intake.kind === "intake") { intake.after = { mode: "withPrev" }; intake.params = { side: "both", stopAfter: drive.id }; }
  return insertStep(p, null, null, 2, intake);
}
const collected = (p: Project) => simulate(p).events.filter(e => e.type === "collect").map(e => e.ballId);

describe("pollen placed on the field", () => {
  it("is picked up by a running intake that passes it, and only then", () => {
    expect(collected(sweep())).toEqual([]);
    expect(collected(addPollen(addPollen(sweep(), { x: 1300, y: 700 }), { x: 1300, y: 2800 }))).toEqual(["pollen1"]);
  });
  it("is shot like any other ball", () => {
    const p = addPollen(sweep(), { x: 1300, y: 700 }), q = insertStep(p, null, null, 3, newStep(p, "shoot"));
    expect(simulate(q).events.filter(e => e.type === "shot").map(e => e.balls)).toEqual([4, 1]);
  });
  it("doesn't go past what the robot holds", () => {
    const p = [1200, 1250, 1300, 1350, 1400].reduce((q, x) => addPollen(q, { x, y: 700 }), sweep());
    expect(collected(p)).toHaveLength(p.robot.capacity);
  });
  it("leaves the field when it is collected", () => {
    const p = addPollen(sweep(), { x: 1300, y: 700 }), sim = simulate(p), t = sim.events.find(e => e.type === "collect")!.t;
    expect(ballsAt(sim, t - 20, p)).toContainEqual({ x: 1300, y: 700 });
    expect(ballsAt(sim, t, p)).toEqual(p.field.gardenBalls);
  });
});

describe("placing pollen", () => {
  it("adds, moves and removes one, and leaves no key behind when there is none", () => {
    const p = newProject("P"), two = addPollen(addPollen(p, { x: 100.4, y: 200 }), { x: 300, y: 400 });
    expect(two.pollen).toEqual([{ x: 100, y: 200 }, { x: 300, y: 400 }]);
    expect(movePollen(two, 0, { x: 500, y: 600 }).pollen).toEqual([{ x: 500, y: 600 }, { x: 300, y: 400 }]);
    expect(removePollen(two, 0).pollen).toEqual([{ x: 300, y: 400 }]);
    expect(removePollen(removePollen(two, 0), 0)).not.toHaveProperty("pollen");
    expect(clearPollen(two)).not.toHaveProperty("pollen");
    expect(p).not.toHaveProperty("pollen");
  });
  it("keeps the whole ball inside the walls", () => {
    const p = newProject("P"), r = p.field.ballDiameter / 2, far = p.field.size - r;
    expect(addPollen(p, { x: -50, y: 99999 }).pollen).toEqual([{ x: r, y: far }]);
  });
  it("stops at the most there can be", () => {
    let p = newProject("P");
    for (let i = 0; i < MAX_POLLEN; i++) p = addPollen(p, { x: 100 + i, y: 500 });
    expect(addPollen(p, { x: 900, y: 900 })).toBe(p);
  });
});

describe("pollen is kept with the auto", () => {
  it("in a file and back", () => {
    const p = addPollen(sweep(), { x: 1300, y: 700 }), r = parseAuto(autoFile(p).text, []);
    expect(r.ok && r.project.pollen).toEqual([{ x: 1300, y: 700 }]);
    const none = parseAuto(autoFile(sweep()).text, []);
    expect(none.ok && "pollen" in none.project).toBe(false);
  });
  it.each([
    ["not a list", { x: 1, y: 1 }], ["without a y", [{ x: 1 }]], ["off the field", [{ x: 1, y: -5 }]], ["with another key", [{ x: 1, y: 1, deg: 0 }]], ["too many", Array.from({ length: MAX_POLLEN + 1 }, () => ({ x: 1, y: 1 }))],
  ])("but a file with pollen %s is refused", (_, pollen) => {
    const file = JSON.parse(autoFile(sweep()).text); file.project.pollen = pollen;
    const r = parseAuto(JSON.stringify(file), []);
    expect(r.ok ? "taken" : r.reason).toMatch(/pollen/i);
  });
  it("and a stored auto whose pollen can't be read isn't opened", () => {
    const p = addPollen(sweep(), { x: 1300, y: 700 });
    expect(isProject(p)).toBe(true);
    expect(isProject({ ...p, pollen: [{ x: "1" }] })).toBe(false);
  });
});

it("with the pollen tool, Esc puts it down and Delete spares the selected step", () => {
  const press = (key: string) => keyAction({ key, meta: false, shift: false, typing: false }, { tool: "pollen", sel: { kind: "step", id: "s" }, overlay: false, placing: false });
  expect(press("Escape")).toBe("drawFinish");
  expect([press("Delete"), press("Backspace")]).toEqual([null, null]);
  expect(press(" ")).toBe("play");
});

it("a trip is named after the balls its drives go nearest to", () => {
  const drive = (x: number, y: number): Step => { const s = newStep(newProject(), "drive"); if (s.kind === "drive") s.params.waypoints = [{ x, y, deg: 0 }]; return s; };
  const intake = newStep(newProject(), "intake"), p = addPollen(newProject(), { x: 130, y: 1240 });
  expect(tripLabel([drive(309, 1272), drive(787, 3300), intake], p)).toBe("Pollen");
  expect(tripLabel([drive(240, 3378), drive(720, 1177), intake], p)).toBe("Garden");
  expect(tripLabel([drive(309, 1272), intake], newProject())).toBe("Garden"); // as before when there is none
});
