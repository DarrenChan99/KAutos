import { freshProject, keyAction, openAuto, sameAuto, validSel, type Sel } from "../src/ui/session";
import { dismiss, KEYS, listAutos, saveAuto, unreadables, type Store } from "../src/store/library";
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
  const press = (key: string, o: Partial<{ meta: boolean; shift: boolean; typing: boolean; tool: "select" | "draw" | "pan"; sel: Sel; overlay: boolean; placing: boolean }> = {}) => {
    const { meta = false, shift = false, typing = false, tool = "select", sel = { kind: "none" }, overlay = false, placing = false } = o;
    return keyAction({ key, meta, shift, typing }, { tool, sel, overlay, placing });
  };
  it("only turns the robot and undoes while the robot is being placed", () => {
    for (const key of [" ", "a", "ArrowLeft", "Delete"]) expect(press(key, { placing: true })).toBeNull();
    expect(press("r", { placing: true })).toBe("turnStart");
    expect(press("z", { placing: true, meta: true })).toBe("undo");
    expect(press("r", { placing: true, meta: true })).toBeNull();
    expect(press("r", { placing: true, typing: true })).toBeNull();
    expect(press("r")).toBeNull();
  });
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
  it("lets go of what is selected on Escape", () => {
    for (const sel of [step, node, { kind: "start" } as Sel]) expect(press("Escape", { sel })).toBe("deselect");
    expect(press("Escape")).toBeNull();
    expect(press("Escape", { sel: step, tool: "draw" })).toBe("drawCancel");
    expect(press("Escape", { sel: step, typing: true })).toBeNull();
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
    expect(openAuto(st, "gone")).toMatchObject({ project: { name: "NewAuto", steps: [] }, opened: false, missing: true, error: null });
    st.setItem(KEYS.autos, JSON.stringify({ x: { name: "Half" } }));
    expect(openAuto(st, "gone")).toMatchObject({ missing: true, error: { id: "x" } }); // about another one
    expect(openAuto(st, "x").missing).toBe(false);
  });
});

it("an auto from a newer version asks for a reload, not a repair", () => {
  const st = mem(), p = { ...tipOnce(), version: 2 };
  st.setItem(KEYS.autos, JSON.stringify({ [p.id]: p }));
  expect(openAuto(st, p.id).error).toMatchObject({ title: '"TipOnce" is from a newer KAutos', detail: "Reload this page to open it. Nothing was deleted" });
});

describe("what can't be read stays stored and in reach", () => {
  const half = { name: "Half", steps: [] }, HALF = JSON.stringify(half);
  /** `full`: which writes the browser refuses. */
  const make = (autos: string) => {
    const m = new Map([[KEYS.autos, autos]]), box = { full: (_: string) => false };
    const st: Store = { getItem: k => m.get(k) ?? null, setItem: (k, v) => { if (box.full(k)) throw new Error("quota"); m.set(k, v); }, removeItem: k => { m.delete(k); } };
    const kept = (text: string) => [...m.values()].some(v => v.includes(text));
    return { m, st, box, kept, backups: () => [...m.keys()].filter(k => k.includes(".corrupt.")) };
  };
  const p = newProject("Good"), other = newProject("Other");

  it("the whole store: after a save, a reload and opening another auto, until it is dismissed", () => {
    const { st, kept, backups } = make("{oops");
    expect(saveAuto(st, p).ok && saveAuto(st, other).ok).toBe(true);
    expect(backups()).toHaveLength(1);
    for (const id of [p.id, other.id, null]) expect(openAuto(st, id).error).toMatchObject({ title: "Couldn't read the saved autos", text: "{oops" });
    expect(openAuto(st, p.id)).toMatchObject({ opened: true, project: { id: p.id } });
    dismiss(st, openAuto(st, p.id).error!);
    expect(openAuto(st, p.id).error).toBeNull();
    expect(unreadables(st)).toMatchObject([{ name: null, text: "{oops" }]); // still in the library
  });
  it("two corruptions, even at the same moment, are both kept and shown one after the other", () => {
    vi.useFakeTimers();
    const { m, st, kept, backups } = make("{first");
    saveAuto(st, p); m.set(KEYS.autos, "{second"); saveAuto(st, p);
    vi.useRealTimers();
    expect(backups()).toHaveLength(2);
    const seen = [1, 2].map(() => { const e = openAuto(st, p.id).error!; dismiss(st, e); return e.text; });
    expect(seen.sort()).toEqual(["{first", "{second"]);
    expect(openAuto(st, p.id).error).toBeNull();
    expect(kept("{first") && kept("{second")).toBe(true);
  });
  it("one auto among good ones: while they open and save, until it is dismissed", () => {
    const { st, kept } = make(JSON.stringify({ x: half, [p.id]: p }));
    const r = openAuto(st, p.id);
    expect(r).toMatchObject({ opened: true, project: { id: p.id }, error: { title: "Couldn't open \"Half\"", text: HALF } });
    saveAuto(st, r.project);
    expect(openAuto(st, p.id).error!.text).toBe(HALF);
    dismiss(st, r.error!);
    expect(openAuto(st, p.id).error).toBeNull();
    expect(openAuto(st, "x")).toMatchObject({ opened: false, error: { text: HALF } }); // asked for
    saveAuto(st, other);
    expect(kept(HALF)).toBe(true);
  });
  it("an entry that is saved over is backed up first", () => {
    const { st, kept } = make(JSON.stringify({ [p.id]: half }));
    expect(saveAuto(st, p).ok).toBe(true);
    expect(kept(HALF)).toBe(true);
    expect(openAuto(st, p.id)).toMatchObject({ opened: true, error: { text: HALF } });
  });
  it.each([["the backup", ".corrupt."], ["the pointer to it", KEYS.corrupt], ["the main write", KEYS.autos]])("no room for %s: nothing changes however often it tries", (_, at) => {
    const { m, st, box, kept, backups } = make("{oops"), before = [...m];
    box.full = k => at.startsWith(".") ? k.includes(at) : k === at;
    for (let i = 0; i < 3; i++) expect(saveAuto(st, p).ok).toBe(false);
    expect([...m]).toEqual(before);
    expect(openAuto(st, null).error!.text).toBe("{oops");
    box.full = () => false;
    expect(saveAuto(st, p).ok).toBe(true);
    expect(backups()).toHaveLength(1);
    expect(openAuto(st, p.id).error!.text).toBe("{oops");
    expect(kept("{oops")).toBe(true);
  });
  it("a failed main write leaves an earlier backup and the way to it alone", () => {
    const { m, st, box } = make("{first");
    saveAuto(st, p); m.set(KEYS.autos, "{second");
    const before = [...m];
    box.full = k => k === KEYS.autos;
    saveAuto(st, p);
    expect([...m]).toEqual(before);
  });
  it("dismissed before the first save, it is still backed up", () => {
    const { st, kept } = make("{oops");
    dismiss(st, openAuto(st, null).error!);
    saveAuto(st, p);
    expect(kept("{oops")).toBe(true);
    expect(listAutos(st)).toHaveLength(1);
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
