import { duplicateStep, findStep, insertStep, newProject, newStep, nudgeStep, posesOf, removePose, savePoseIn, poseProblem, walk } from "../src/model/project";
import type { Project, Step } from "../src/model/types";
import { exportOpMode } from "../src/export/java";
import { loadPoses, storePose, forgetPose, type Store } from "../src/store/library";
import { freshProject, keyAction, openAuto } from "../src/ui/session";
import { saveAuto } from "../src/store/library";
import { DEFAULT_INTAKE_POSE } from "../src/sim/build";
import { nested, tipOnce } from "./fixtures/projects";

const mem = (): Store => { const m = new Map<string, string>(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: k => { m.delete(k); } }; };
const names = (list: Step[]) => list.map(s => s.name);
const all = (p: Project) => { const out: Step[] = []; walk(p.steps, s => { out.push(s); }); return out; };

it("the default flower poses are where TwoTipSoloAuto takes the robot", () => {
  expect(DEFAULT_INTAKE_POSE).toEqual({ 1: { x: 1209.27, y: 560.39, deg: 90 }, 2: { x: 472.62, y: 2372.19, deg: 0 } });
});

describe("duplicateStep", () => {
  it("puts a copy with a name of its own right after", () => {
    const p = tipOnce(), r = duplicateStep(p, p.steps[1]!.id)!;
    expect(names(r.project.steps)).toEqual(["shoot1", "drive1", "drive2", "intake1", "shoot2"]);
    const copy = findStep(r.project, r.id)!.step;
    expect(copy).toMatchObject({ name: "drive2", after: { mode: "prev" }, params: (p.steps[1] as { params: object }).params });
    expect(names(p.steps)).toEqual(["shoot1", "drive1", "intake1", "shoot2"]);
  });
  it("a group brings its steps, with new ids and names, and links inside it point inside it", () => {
    const p = nested(), r = duplicateStep(p, p.steps[1]!.id)!, list = all(r.project);
    expect(new Set(list.map(s => s.id)).size).toBe(list.length);
    expect(new Set(names(list)).size).toBe(list.length);
    expect(all(p).length + 7 - 1).toBe(list.length); // trip, tripWait, tripDrive, hive and its two waits
    expect(() => exportOpMode({ ...r.project, steps: r.project.steps.filter(s => !s.name.startsWith("cyc")) })).not.toThrow();
  });
  it("remaps a link between two copied steps", () => {
    let p = newProject("T");
    const g = newStep(p, "section");
    p = insertStep(p, null, null, 0, g);
    const a = newStep(p, "wait"); p = insertStep(p, g.id, null, 0, a);
    const b = { ...newStep(p, "wait"), after: { mode: "custom" as const, ids: [a.id] } }; p = insertStep(p, g.id, null, 1, b);
    const r = duplicateStep(p, g.id)!, copy = findStep(r.project, r.id)!.step as Extract<Step, { kind: "section" }>;
    expect(copy.children[1]!.after).toEqual({ mode: "custom", ids: [copy.children[0]!.id] });
  });
  it("nothing for an id that is gone", () => expect(duplicateStep(tipOnce(), "nope")).toBeNull());
});

describe("nudgeStep", () => {
  it("moves a step one place in its list, and stops at the ends", () => {
    const p = tipOnce(), [first, second] = p.steps;
    expect(names(nudgeStep(p, second!.id, -1).steps)).toEqual(["drive1", "shoot1", "intake1", "shoot2"]);
    expect(names(nudgeStep(p, second!.id, 1).steps)).toEqual(["shoot1", "intake1", "drive1", "shoot2"]);
    expect(nudgeStep(p, first!.id, -1)).toBe(p);
    expect(nudgeStep(p, p.steps.at(-1)!.id, 1)).toBe(p);
  });
});

describe("keys", () => {
  const press = (key: string, o: object = {}) => keyAction({ key, meta: false, shift: false, alt: false, typing: false, ...o }, { tool: "select", sel: { kind: "step", id: "s" }, overlay: false, placing: false });
  it("duplicate and move need a step", () => {
    expect(press("d", { meta: true })).toBe("duplicate");
    expect(press("ArrowUp", { alt: true })).toBe("moveUp");
    expect(press("ArrowDown", { alt: true })).toBe("moveDown");
    for (const e of [{ key: "d", meta: true, shift: false, alt: false, typing: false }, { key: "ArrowUp", meta: false, shift: false, alt: true, typing: false }]) expect(keyAction(e, { tool: "select", sel: { kind: "none" }, overlay: false, placing: false })).toBeNull();
  });
  it("alt leaves every other key alone", () => { for (const key of ["a", " ", "Delete", "ArrowLeft", "z"]) expect(press(key, { alt: true })).toBeNull(); });
  it("not while typing", () => { expect(press("d", { meta: true, typing: true })).toBeNull(); expect(press("ArrowUp", { alt: true, typing: true })).toBeNull(); });
});

describe("saved positions", () => {
  const spot = { name: "MY_SPOT", x: 900, y: 2500, deg: 45 };
  it("are checked", () => {
    const p = savePoseIn(newProject("T"), spot);
    expect(poseProblem(p, "NEW_SPOT")).toBeNull();
    expect(poseProblem(p, "MY_SPOT")).toBe('"MY_SPOT" is already used');
    expect(poseProblem(p, "GARDEN_POS")).toBe('"GARDEN_POS" is already used');
    expect(poseProblem(p, "mySpot")).toMatch(/UPPER_SNAKE/);
    expect(poseProblem(p, "ROBOT_START_POS")).toMatch(/system pose/);
  });
  it("belong to the auto, reach the Java, and only your own can go", () => {
    let p = savePoseIn(tipOnce(), spot);
    expect(posesOf(p)).toContainEqual(spot);
    const d = p.steps[1]!;
    p = { ...p, steps: p.steps.map(s => s === d ? { ...d, params: { ...(d as { params: object }).params, waypoints: [{ x: 900, y: 2500, deg: 45, pose: "MY_SPOT" }] } } as Step : s) };
    expect(exportOpMode(p)).toContain("static final Position MY_SPOT = new Position(900, 2500, Math.toRadians(45));");
    expect(exportOpMode(p)).toContain("drive1.addPosition(MY_SPOT);");
    expect(posesOf(removePose(p, "MY_SPOT")).some(q => q.name === "MY_SPOT")).toBe(false);
    expect(removePose(p, "GARDEN_POS")).toBe(p);
  });
  it("are shared with new autos and with ones opened later, whose own come first", () => {
    const st = mem(), old = savePoseIn(newProject("Old"), { ...spot, x: 1 });
    saveAuto(st, old);
    saveAuto(st, newProject("Other"));
    expect(storePose(st, spot)).toBeNull();
    expect(loadPoses(st)).toEqual([spot]);
    expect(freshProject(st).poses).toContainEqual(spot);
    expect(openAuto(st, old.id).project.poses.filter(q => q.name === "MY_SPOT")).toEqual([{ ...spot, x: 1 }]);
    forgetPose(st, "MY_SPOT");
    expect(loadPoses(st)).toEqual([]);
    expect(freshProject(st).poses.some(q => q.name === "MY_SPOT")).toBe(false);
  });
  it("damaged storage reads as none, and a full one says why", () => {
    const st = mem();
    st.setItem("kautos.v1.poses", '[{"name":"bad name","x":1,"y":2,"deg":0},{"name":"NO_X"},5]');
    expect(loadPoses(st)).toEqual([]);
    st.setItem("kautos.v1.poses", "{{");
    expect(loadPoses(st)).toEqual([]);
    expect(storePose({ ...st, setItem: () => { throw new Error("quota"); } }, spot)).toMatch(/quota/);
  });
});
