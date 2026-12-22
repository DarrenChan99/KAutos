import { freshProject, keyAction, openAuto, sameAuto, validSel, type Sel } from "../src/ui/session";
import { KEYS, saveAuto, type Store } from "../src/store/library";
import { INTAKE_MS, newProject, updateStep } from "../src/model/project";
import { tipOnce } from "./fixtures/projects";

const mem = (): Store => {
  const m = new Map<string, string>();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: k => { m.delete(k); } };
};

describe("freshProject", () => {
  it("takes the first free name", () => {
    const st = mem();
    expect(freshProject(st, "BLUE")).toMatchObject({ name: "NewAuto", alliance: "BLUE" });
    saveAuto(st, newProject("NewAuto"));
    expect(freshProject(st).name).toBe("NewAuto2");
  });
});

describe("keyAction", () => {
  const step: Sel = { kind: "step", id: "s" }, node: Sel = { kind: "waypoint", id: "s", index: 0 };
  const press = (key: string, o: Partial<{ meta: boolean; shift: boolean; typing: boolean; tool: "select" | "draw" | "pan"; sel: Sel; overlay: boolean }> = {}) => {
    const { meta = false, shift = false, typing = false, tool = "select", sel = { kind: "none" }, overlay = false } = o;
    return keyAction({ key, meta, shift, typing }, { tool, sel, overlay });
  };
  it("never steals typing", () => {
    for (const key of ["Backspace", "Delete"]) {
      expect(press(key, { typing: true, sel: step })).toBeNull();
      expect(press(key, { typing: true, sel: node })).toBeNull();
      expect(press(key, { sel: step })).toBe("deleteStep");
      expect(press(key, { sel: node })).toBe("deleteNode");
      expect(press(key)).toBeNull();
    }
    expect(press("z", { meta: true, typing: true })).toBeNull();
  });
  it("gives the draw tool Backspace, Delete, Enter and Escape", () => {
    for (const key of ["Backspace", "Delete"]) expect(press(key, { tool: "draw", sel: step })).toBe("drawUndoPoint");
    expect(press("Enter", { tool: "draw" })).toBe("drawFinish");
    expect(press("Escape", { tool: "draw" })).toBe("drawCancel");
    expect(press("Enter")).toBeNull();
  });
  it("leaves every key to an open overlay", () => {
    expect(press("a", { overlay: true })).toBeNull();
    expect(press("Escape", { overlay: true, tool: "draw" })).toBeNull();
  });
  it("tells undo from redo whatever case the key arrives in", () => {
    expect(press("z", { meta: true })).toBe("undo");
    expect(press("Z", { meta: true, shift: true })).toBe("redo");
  });
  it("leaves browser shortcuts alone", () => {
    for (const key of ["a", "ArrowLeft", "Backspace"]) expect(press(key, { meta: true, sel: step })).toBeNull();
    expect(press("A")).toBe("addStep");
    expect(press("e")).toBeNull();
  });
});

describe("openAuto", () => {
  it("survives malformed steps without writing", () => {
    const st = mem(), bad = { ...newProject("Broken"), steps: [{ id: "x" }] };
    st.setItem(KEYS.autos, JSON.stringify({ [bad.id]: bad }));
    const before = st.getItem(KEYS.autos);
    const r = openAuto(st, bad.id);
    expect(r.error).toMatchObject({ title: "Couldn't open \"Broken\"", file: "Broken.json" });
    expect(JSON.parse(r.error!.text)).toEqual(bad);
    expect(r.project.id).not.toBe(bad.id);
    expect(r.project.steps).toEqual([]);
    expect(st.getItem(KEYS.autos)).toBe(before);
  });
  it("says so, with a copy, when the open auto isn't one any more, or nothing stored can be read", () => {
    const st = mem(), half = { name: "Half", steps: [] };
    st.setItem(KEYS.autos, JSON.stringify({ x: half }));
    expect(openAuto(st, "x").error).toMatchObject({ title: "Couldn't open \"Half\"", text: JSON.stringify(half) });
    st.setItem(KEYS.autos, "{oops");
    for (const id of ["x", null]) expect(openAuto(st, id).error).toMatchObject({ title: "Couldn't read the saved autos", text: "{oops" });
    expect(st.getItem(KEYS.autos)).toBe("{oops");
  });
  it("what can't be opened outlives the saves of the auto opened in its place", () => {
    const st = mem(), half = { name: "Half", steps: [] };
    st.setItem(KEYS.autos, JSON.stringify({ x: half }));
    saveAuto(st, openAuto(st, "x").project);
    expect(openAuto(st, "x").error!.text).toBe(JSON.stringify(half));
  });
  it("repairs an endless intake without writing", () => {
    const st = mem(), p = tipOnce(), old = { ...p, steps: p.steps.map(s => s.kind === "intake" ? { ...s, params: { side: "back" } } : s) };
    st.setItem(KEYS.autos, JSON.stringify({ [p.id]: old }));
    const before = st.getItem(KEYS.autos);
    expect(openAuto(st, p.id).project.steps.find(s => s.kind === "intake")!.params).toEqual({ side: "back", timeMs: INTAKE_MS });
    expect(st.getItem(KEYS.autos)).toBe(before);
  });
  it("gives an older auto the default poses it lacks and keeps its own", () => {
    const st = mem(), p = newProject("Old"), mine = { name: "GARDEN_POS", x: 300, y: 3400, deg: 10 };
    saveAuto(st, { ...p, poses: [mine] });
    const { poses } = openAuto(st, p.id).project;
    expect(poses[0]).toEqual(mine);
    expect(poses.map(q => q.name).sort()).toEqual(p.poses.map(q => q.name).sort());
  });
  it("opens a stored auto, and a fresh one when the id is missing", () => {
    const st = mem(), p = tipOnce();
    saveAuto(st, p);
    expect(openAuto(st, p.id)).toMatchObject({ project: { id: p.id }, error: null });
    expect(openAuto(st, "gone")).toMatchObject({ project: { name: "NewAuto", steps: [] }, error: null });
  });
});

describe("validSel", () => {
  it("falls back when undo removes what was selected", () => {
    const p = tipOnce(), drive = p.steps.find(s => s.kind === "drive")!;
    expect(validSel(p, { kind: "waypoint", id: drive.id, index: 0 })).toEqual({ kind: "waypoint", id: drive.id, index: 0 });
    expect(validSel(p, { kind: "waypoint", id: drive.id, index: 1 })).toEqual({ kind: "step", id: drive.id });
    expect(validSel(p, { kind: "step", id: "gone" })).toEqual({ kind: "none" });
  });
});

it("sameAuto sees through a rebuilt copy and a new timestamp, not a change", () => {
  const p = tipOnce(), id = p.steps[0]!.id, set = (params: object) => updateStep(p, id, s => ({ ...s, params: { ...s.params, ...params } }) as typeof s);
  expect(sameAuto(p, { ...set({ target: "A", gateMs: undefined }), updatedAt: 1 })).toBe(true);
  expect(sameAuto(p, set({ target: "B" }))).toBe(false);
});
