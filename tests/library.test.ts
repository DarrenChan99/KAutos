import { listAutos, loadAuto, saveAuto, deleteAuto, duplicateAuto, renameAuto, isProject, debounce, KEYS, type Store } from "../src/store/library";
import { newProject } from "../src/model/project";
import { tipOnce } from "./fixtures/projects";

const mem = (init: Record<string, string> = {}): Store & { m: Record<string, string> } => {
  const m = { ...init };
  return { m, getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = v; }, removeItem: k => { delete m[k]; } };
};

describe("library", () => {
  it("saves, lists and loads the same project", () => {
    const st = mem(), p = tipOnce();
    expect(saveAuto(st, p).ok).toBe(true);
    expect(listAutos(st)).toEqual([{ id: p.id, name: "TipOnce", alliance: "RED", updatedAt: expect.any(Number) }]);
    expect(loadAuto(st, p.id)).toEqual({ ...p, updatedAt: expect.any(Number) });
  });
  it("lists newest first and stamps updatedAt on save", () => {
    const st = mem(), a = { ...newProject("Aaa"), updatedAt: 0 }, b = newProject("Bbb");
    saveAuto(st, a); vi.useFakeTimers(); vi.setSystemTime(5e12); saveAuto(st, b); vi.useRealTimers();
    expect(listAutos(st).map(x => x.name)).toEqual(["Bbb", "Aaa"]);
    expect(loadAuto(st, a.id)!.updatedAt).toBeGreaterThan(0);
  });
  it("saving the same id is an update; a different id with a used name is refused", () => {
    const st = mem(), p = tipOnce();
    saveAuto(st, p);
    expect(saveAuto(st, p).ok).toBe(true);
    expect(listAutos(st)).toHaveLength(1);
    const r = saveAuto(st, newProject("TipOnce"));
    expect(r.ok).toBe(false);
    expect(listAutos(st)).toHaveLength(1);
  });
  it("saveAuto rejects an invalid name", () => {
    expect(saveAuto(mem(), newProject("bad name")).ok).toBe(false);
  });
  it("deleteAuto removes it", () => {
    const st = mem(), p = tipOnce(); saveAuto(st, p);
    expect(deleteAuto(st, p.id)).toMatchObject({ ok: true, auto: { id: p.id } });
    expect(loadAuto(st, p.id)).toBeNull();
  });
  it("deleteAuto returns a reason for a missing id and for a throwing setItem", () => {
    const st = mem(), p = tipOnce(); saveAuto(st, p);
    expect(deleteAuto(st, "nope")).toEqual({ ok: false, reason: expect.any(String) });
    const before = st.m[KEYS.autos];
    expect(deleteAuto({ ...st, setItem: () => { throw new Error("quota"); } }, p.id)).toEqual({ ok: false, reason: expect.any(String) });
    expect(st.m[KEYS.autos]).toBe(before);
  });
  it("duplicateAuto numbers the copies and gives new ids", () => {
    const st = mem(), p = tipOnce(); saveAuto(st, p);
    const r1 = duplicateAuto(st, p.id), r2 = duplicateAuto(st, p.id);
    if (!r1.ok || !r2.ok) throw new Error("duplicate failed");
    const c1 = r1.project, c2 = r2.project;
    expect([c1.name, c2.name]).toEqual(["TipOnceCopy", "TipOnceCopy2"]);
    expect(new Set([p.id, c1.id, c2.id]).size).toBe(3);
    expect(listAutos(st)).toHaveLength(3);
  });
  it("duplicateAuto fails without a project when the save fails or the id is unknown", () => {
    const st = mem(), p = tipOnce(); saveAuto(st, p);
    const r = duplicateAuto({ ...st, setItem: () => { throw new Error("quota"); } }, p.id);
    expect(r.ok).toBe(false);
    expect(r).not.toHaveProperty("project");
    expect(listAutos(st)).toHaveLength(1);
    expect(duplicateAuto(st, "nope").ok).toBe(false);
  });
  it("renameAuto returns a reason for bad or taken names, null on success", () => {
    const st = mem(), p = tipOnce(), q = newProject("Other"); saveAuto(st, p); saveAuto(st, q);
    expect(renameAuto(st, p.id, "bad name")).toEqual(expect.any(String));
    expect(renameAuto(st, p.id, "Other")).toEqual(expect.any(String));
    expect(renameAuto(st, p.id, "Fresh")).toBeNull();
    expect(loadAuto(st, p.id)!.name).toBe("Fresh");
  });
  it("renameAuto on a missing id returns a reason", () => {
    expect(renameAuto(mem(), "nope", "Fresh")).toEqual(expect.any(String));
  });
});

describe("corrupt storage", () => {
  it("unparseable autos lists nothing, loads null, and is not overwritten by reading", () => {
    const st = mem({ [KEYS.autos]: "{not json" });
    expect(listAutos(st)).toEqual([]);
    expect(loadAuto(st, "x")).toBeNull();
    expect(st.m[KEYS.autos]).toBe("{not json");
  });
  it("a save over corrupt data backs the raw text up under a timestamped key", () => {
    vi.useFakeTimers(); vi.setSystemTime(1000);
    const st = mem({ [KEYS.autos]: "{not json" });
    expect(saveAuto(st, tipOnce()).ok).toBe(true);
    expect(st.m[`${KEYS.autos}.corrupt.1000`]).toBe("{not json");
    vi.useRealTimers();
  });
  it("a second corruption keeps its own raw text", () => {
    vi.useFakeTimers(); vi.setSystemTime(1000);
    const st = mem({ [KEYS.autos]: "{first" });
    saveAuto(st, tipOnce());
    st.m[KEYS.autos] = "{second"; vi.setSystemTime(2000);
    saveAuto(st, newProject("Other"));
    expect(st.m[`${KEYS.autos}.corrupt.1000`]).toBe("{first");
    expect(st.m[`${KEYS.autos}.corrupt.2000`]).toBe("{second");
    vi.useRealTimers();
  });
  it("refuses to save over corrupt data when the backup cannot be written", () => {
    const base = mem({ [KEYS.autos]: "{not json" });
    const st = { ...base, setItem: () => { throw new Error("quota"); } };
    const r = saveAuto(st, tipOnce());
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toBe("Couldn't back up the unreadable autos (quota)");
    expect(base.m[KEYS.autos]).toBe("{not json");
  });
  it("deleteAuto on a corrupt key refuses and leaves it untouched", () => {
    const st = mem({ [KEYS.autos]: "{not json" });
    expect(deleteAuto(st, "x")).toEqual({ ok: false, reason: expect.any(String) });
    expect(st.m[KEYS.autos]).toBe("{not json");
  });
  it("saveAuto preserves invalid sibling entries", () => {
    const st = mem({ [KEYS.autos]: JSON.stringify({ bad: { foo: 1 } }) });
    saveAuto(st, tipOnce());
    expect(JSON.parse(st.m[KEYS.autos]!).bad).toEqual({ foo: 1 });
  });
  it("autos that is valid JSON but not an object lists nothing", () => {
    for (const raw of ["[]", "null", "5", '"x"']) expect(listAutos(mem({ [KEYS.autos]: raw }))).toEqual([]);
  });
  it("skips invalid entries", () => {
    const p = tipOnce();
    const st = mem({ [KEYS.autos]: JSON.stringify({ [p.id]: p, bad: { foo: 1 } }) });
    expect(listAutos(st).map(x => x.id)).toEqual([p.id]);
    expect(loadAuto(st, "bad")).toBeNull();
  });
  it("getItem throwing reads as empty but save, delete and rename refuse and write nothing", () => {
    const p = tipOnce(), base = mem({ [KEYS.autos]: JSON.stringify({ [p.id]: p }) });
    const set = vi.fn(base.setItem);
    const st = { ...base, getItem: () => { throw new Error("denied"); }, setItem: set };
    expect(listAutos(st)).toEqual([]);
    expect(loadAuto(st, p.id)).toBeNull();
    expect(saveAuto(st, newProject("Other")).ok).toBe(false);
    expect(deleteAuto(st, p.id)).toEqual({ ok: false, reason: expect.any(String) });
    expect(renameAuto(st, p.id, "Fresh")).toEqual(expect.any(String));
    expect(set).not.toHaveBeenCalled();
    expect(Object.keys(base.m)).toEqual([KEYS.autos]);
  });
  it("only a refused name asks for a new one", () => {
    const st = mem(), p = newProject("Same");
    saveAuto(st, p);
    expect(saveAuto(st, newProject("Same"))).toMatchObject({ ok: false, rename: true });
    expect(saveAuto(st, newProject("not a name"))).toMatchObject({ ok: false, rename: true });
    expect(saveAuto({ ...st, setItem: () => { throw new Error("quota"); } }, p)).not.toHaveProperty("rename");
  });
  it("saveAuto reports quota errors instead of throwing", () => {
    const st = { ...mem(), setItem: () => { throw new Error("quota"); } };
    const r = saveAuto(st, tipOnce());
    expect(r.ok).toBe(false);
  });
});

describe("isProject", () => {
  it("accepts a real project", () => expect(isProject(tipOnce())).toBe(true));
  it.each(["version", "id", "name", "alliance", "start", "park", "forceParkMsLeft", "startDelayMs", "field", "robot", "poses", "steps", "updatedAt"])(
    "rejects a project missing %s", k => {
      const p: Record<string, unknown> = { ...tipOnce() }; delete p[k];
      expect(isProject(p)).toBe(false);
    });
  it("rejects wrong shapes", () => {
    const p = tipOnce();
    for (const bad of [null, 5, "x", [], { ...p, steps: {} }, { ...p, alliance: "GREEN" }, { ...p, start: { x: 1 } }, { ...p, version: 2 }, { ...p, name: 3 }])
      expect(isProject(bad)).toBe(false);
  });
});

describe("debounce", () => {
  it("runs once with the last arguments", () => {
    vi.useFakeTimers();
    const fn = vi.fn(), d = debounce(fn, 500);
    d(1); vi.advanceTimersByTime(200); d(2); vi.advanceTimersByTime(200); d(3);
    vi.advanceTimersByTime(499); expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1); expect(fn).toHaveBeenCalledWith(3);
    vi.useRealTimers();
  });
  it("flush runs a pending call at once, and only once", () => {
    vi.useFakeTimers();
    const fn = vi.fn(), d = debounce(fn, 500);
    d.flush(); expect(fn).not.toHaveBeenCalled();
    d(1); d(2); d.flush();
    expect(fn.mock.calls).toEqual([[2]]);
    d.flush(); vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
  it("cancel drops a pending call", () => {
    vi.useFakeTimers();
    const fn = vi.fn(), d = debounce(fn, 500);
    d(1); d.cancel(); d.flush(); vi.advanceTimersByTime(500);
    expect(fn).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
