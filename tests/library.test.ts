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
    expect(saveAuto(st, p)).toEqual({ ok: true });
    expect(listAutos(st)).toEqual([{ id: p.id, name: "TipOnce", updatedAt: expect.any(Number) }]);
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
    expect(saveAuto(st, p)).toEqual({ ok: true });
    expect(listAutos(st)).toHaveLength(1);
    const r = saveAuto(st, newProject("TipOnce"));
    expect(r.ok).toBe(false);
    expect(listAutos(st)).toHaveLength(1);
  });
  it("saveAuto rejects an invalid name", () => {
    expect(saveAuto(mem(), newProject("bad name")).ok).toBe(false);
  });
  it("deleteAuto removes it", () => {
    const st = mem(), p = tipOnce(); saveAuto(st, p); deleteAuto(st, p.id);
    expect(loadAuto(st, p.id)).toBeNull();
  });
  it("duplicateAuto numbers the copies and gives new ids", () => {
    const st = mem(), p = tipOnce(); saveAuto(st, p);
    const c1 = duplicateAuto(st, p.id), c2 = duplicateAuto(st, p.id);
    expect([c1.name, c2.name]).toEqual(["TipOnceCopy", "TipOnceCopy2"]);
    expect(new Set([p.id, c1.id, c2.id]).size).toBe(3);
    expect(listAutos(st)).toHaveLength(3);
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
  it("a successful save over corrupt data keeps the raw text in a backup key", () => {
    const st = mem({ [KEYS.autos]: "{not json" });
    expect(saveAuto(st, tipOnce()).ok).toBe(true);
    expect(Object.values(st.m)).toContain("{not json");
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
  it("getItem throwing is treated as empty", () => {
    const st = { ...mem(), getItem: () => { throw new Error("denied"); } };
    expect(listAutos(st)).toEqual([]);
    expect(loadAuto(st, "x")).toBeNull();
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
});
