import { newProject } from "../src/model/project";
import type { Project } from "../src/model/types";
import { deleteAuto, duplicateAuto, KEYS, listAutos, loadAuto, renameAuto, restoreAuto, saveAuto, storePose, type Store } from "../src/store/library";
import { Desk, type Saved } from "../src/ui/desk";
import { openAuto, putDown } from "../src/ui/session";
import { autoFile } from "../src/share/autoFile";

/** A browser's storage. `before` runs ahead of each call, as another tab might, and can refuse it by throwing. */
const disk = () => {
  const m = new Map<string, string>(), d = { m, before: (_op: "get" | "set" | "remove", _key: string) => {} };
  const st: Store = {
    getItem: k => { d.before("get", k); return m.get(k) ?? null; },
    setItem: (k, v) => { d.before("set", k); m.set(k, v); },
    removeItem: k => { d.before("remove", k); m.delete(k); },
  };
  return Object.assign(d, { st });
};
const auto = (name: string, more: Partial<Project> = {}): Project => ({ ...newProject(name), ...more });
/** Edits are told apart by their start delay. */
const edit = (d: Desk, startDelayMs: number) => { d.draft.push(p => ({ ...p, startDelayMs })); d.dirty = true; };
const rename = (d: Desk, name: string) => { d.draft.push(p => ({ ...p, name })); d.dirty = true; };
const tab = (st: Store, id: string | null) => {
  const said: Saved[] = [], d = new Desk(st, openAuto(st, id), r => said.push(r));
  return Object.assign(d, { said, note: () => { const r = said.at(-1); return r?.ok ? r.note : r?.reason; } });
};
const stored = (st: Store) => listAutos(st).map(a => loadAuto(st, a.id)!);
const names = (st: Store) => stored(st).map(p => p.name).sort();
const delays = (st: Store) => stored(st).map(p => p.startDelayMs).sort((a, b) => a - b);

const setup = (...more: string[]) => {
  const d = disk(), x = auto("Xray");
  for (const p of [x, ...more.map(n => auto(n))]) saveAuto(d.st, p);
  return { ...d, d, x };
};

describe("two tabs on one auto", () => {
  it("the second to save keeps both, and goes on with its own", () => {
    const { st, x } = setup(), a = tab(st, x.id), b = tab(st, x.id);
    edit(a, 11); a.save();
    edit(b, 21); edit(b, 22); b.save();
    expect(b.note()).toBe('"Xray" was changed in another tab, so your version is saved as a new auto, "Xray2"');
    expect(loadAuto(st, x.id)).toMatchObject({ name: "Xray", startDelayMs: 11 });
    expect(loadAuto(st, b.auto.id)).toMatchObject({ name: "Xray2", startDelayMs: 22 });
    b.draft.undo(); b.dirty = true; b.save(); // undo stays in the new auto
    edit(a, 12); a.save();
    expect(delays(st)).toEqual([12, 21]);
    expect([a.note(), b.note()]).toEqual([undefined, undefined]);
  });
  it("deleted or renamed in the other tab: the edits are kept under a name that is free", () => {
    const { st, x } = setup(), a = tab(st, x.id);
    edit(a, 11); deleteAuto(st, x.id); a.save();
    expect(a.note()).toBe('"Xray" was deleted in another tab, so your version is saved as a new auto, "Xray"');
    expect(a.auto.id).not.toBe(x.id);
    renameAuto(st, a.auto.id, "Yankee"); edit(a, 12); a.save();
    expect(a.note()).toBe('"Xray" was renamed to "Yankee" in another tab, so your version is saved as a new auto, "Xray"');
    expect(names(st)).toEqual(["Xray", "Yankee"]);
    expect(delays(st)).toEqual([11, 12]);
  });
  it("with no edits here it takes the newer version, which undo can take back", () => {
    const { st, x } = setup(), a = tab(st, x.id), b = tab(st, x.id);
    expect(a.catchUp()).toBeNull();
    edit(b, 22); b.save();
    expect(a.catchUp()).toEqual({ note: '"Xray" was changed in another tab, so this is the newer version' });
    expect(a.auto.startDelayMs).toBe(22);
    renameAuto(st, x.id, "Yankee");
    expect(a.catchUp()).toEqual({ note: '"Xray" was renamed to "Yankee" in another tab' });
    edit(a, 33); a.save();
    expect(stored(st)).toMatchObject([{ id: x.id, name: "Yankee", startDelayMs: 33 }]);
    a.draft.undo(); a.draft.undo(); a.draft.undo();
    expect(a.auto.startDelayMs).toBe(x.startDelayMs);
  });
  it("saved again as it was, it says nothing", () => {
    const { st, x } = setup(), a = tab(st, x.id);
    vi.useFakeTimers(); vi.setSystemTime(5e12); saveAuto(st, x); vi.useRealTimers();
    expect(a.catchUp()).toBeNull();
    edit(a, 11); a.save();
    expect(stored(st)).toHaveLength(1);
  });
  it("with edits here it waits for the save", () => {
    const { st, x } = setup(), a = tab(st, x.id);
    renameAuto(st, x.id, "Yankee"); edit(a, 11);
    expect(a.catchUp()).toBeNull();
    expect(a.auto).toMatchObject({ name: "Xray", startDelayMs: 11 });
  });
  it("deleted there with no edits here, another opens and the way back is offered", () => {
    const { st, x } = setup("Other"), a = tab(st, x.id);
    deleteAuto(st, x.id);
    const r = a.catchUp()!;
    expect(r.note).toBe('"Xray" was deleted in another tab');
    expect(a.auto.name).toBe("Other");
    a.restore(r.gone!);
    expect(a.auto).toMatchObject({ id: x.id, name: "Xray" });
  });
  it("storage that can't be read for a moment is not a deleted auto", () => {
    const { d, st, x } = setup(), a = tab(st, x.id);
    d.before = () => { throw new Error("denied"); };
    expect(a.catchUp()).toBeNull();
    expect(a.auto.id).toBe(x.id);
  });
  it("an auto that was stored before saves were compared still saves in place", () => {
    const { st } = disk(), old = { ...auto("Old"), poses: [] }; // it opens repaired, with the default poses
    st.setItem(KEYS.autos, JSON.stringify({ [old.id]: old }));
    const a = tab(st, old.id);
    edit(a, 11); a.save();
    expect(stored(st)).toMatchObject([{ id: old.id, name: "Old", startDelayMs: 11 }]);
  });
});

/** Both save before either sees the other's, as real tabs can: `b` writes over what `a` wrote. */
const clash = ({ m }: { m: Map<string, string> }, a: Desk, b: Desk) => {
  const was = m.get(KEYS.autos);
  a.save();
  if (was === undefined) m.delete(KEYS.autos); else m.set(KEYS.autos, was);
  b.save();
};

describe("a save that another tab wrote over in the same moment", () => {
  it("of two autos: it is made again, without a word", () => {
    const { d, st, x } = setup("Other"), other = listAutos(st).find(a => a.name === "Other")!, a = tab(st, x.id), b = tab(st, other.id);
    edit(a, 11); edit(b, 22); clash(d, a, b);
    expect(delays(st)).toEqual([0, 22]);
    expect([a.catchUp(), b.catchUp()]).toEqual([null, null]);
    expect(delays(st)).toEqual([11, 22]);
    expect(stored(st)).toHaveLength(2);
    expect(a.auto.startDelayMs).toBe(11);
  });
  it("of an auto's first save: it is not taken for a deleted one", () => {
    const { d, st, x } = setup(), a = tab(st, null), b = tab(st, x.id), { id } = a.auto;
    edit(a, 11); edit(b, 22); clash(d, a, b);
    expect(a.catchUp()).toBeNull();
    expect(a.auto.id).toBe(id);
    expect(delays(st)).toEqual([11, 22]);
  });
  it("with edits here since, the next save keeps its place", () => {
    const { d, st, x } = setup("Other"), other = listAutos(st).find(a => a.name === "Other")!, a = tab(st, x.id), b = tab(st, other.id);
    edit(a, 11); edit(b, 22); clash(d, a, b);
    edit(a, 12); a.save();
    expect(a.note()).toBeUndefined();
    expect(loadAuto(st, x.id)!.startDelayMs).toBe(12);
  });
  it("of the same auto: both are kept", () => {
    const { d, st, x } = setup(), a = tab(st, x.id), b = tab(st, x.id);
    edit(a, 11); edit(b, 22); clash(d, a, b);
    expect([a.catchUp(), b.catchUp()]).toEqual([null, null]);
    expect(a.note()).toBe('"Xray" was changed in another tab, so your version is saved as a new auto, "Xray2"');
    expect(delays(st)).toEqual([11, 22]);
  });
  it("a new auto that is deleted there later is taken for deleted", () => {
    vi.useFakeTimers();
    const { st } = setup(), a = tab(st, null);
    edit(a, 11); a.save(); vi.advanceTimersByTime(2000);
    deleteAuto(st, a.auto.id);
    expect(a.catchUp()!.note).toBe('"NewAuto" was deleted in another tab');
    vi.useRealTimers();
  });
});

describe("two new autos", () => {
  it("the second to be stored takes the next free name", () => {
    const { st } = disk(), a = tab(st, null), b = tab(st, null);
    edit(a, 11); a.save(); edit(b, 22); b.save();
    expect(names(st)).toEqual(["NewAuto", "NewAuto2"]);
    expect(b.auto.name).toBe("NewAuto2");
    b.draft.undo(); expect(b.auto.name).toBe("NewAuto2");
  });
  it("a name somebody chose is refused as before", () => {
    const { st } = setup(), a = tab(st, null);
    rename(a, "Xray"); expect(a.save()).toMatchObject({ ok: false, rename: true });
    const b = tab(st, null); edit(b, 1); b.save(); saveAuto(st, auto("NewAuto7"));
    rename(b, "NewAuto7"); expect(b.save()).toMatchObject({ ok: false, rename: true }); // it has been stored
  });
});

describe("leaving an auto", () => {
  it("stores its edits first", () => {
    const { st, x } = setup("Other"), other = listAutos(st).find(a => a.name === "Other")!, a = tab(st, x.id);
    edit(a, 11); a.open(other.id);
    expect(a.auto.id).toBe(other.id);
    edit(a, 12); a.fresh();
    expect(a.auto).toMatchObject({ name: "NewAuto", steps: [] });
    expect(delays(st)).toEqual([11, 12]);
    expect(stored(st)).toHaveLength(2); // the new one is stored once it is edited
  });
  it("a live change that isn't an entry to undo yet counts as an edit", () => {
    const { st, x } = setup("Other"), a = tab(st, x.id);
    a.draft.live(p => ({ ...p, startDelayMs: 11 })); a.dirty = true;
    a.fresh();
    expect(delays(st)).toContain(11);
  });
  it("stays when they can't be stored, whichever way it is left", () => {
    const { d, st, x } = setup("Other"), other = listAutos(st).find(a => a.name === "Other")!, a = tab(st, x.id);
    const gone = deleteAuto(st, other.id);
    if (!gone.ok) throw new Error(gone.reason);
    edit(a, 11);
    d.before = op => { if (op === "set") throw new Error("quota"); };
    const before = [...d.m];
    expect([a.open(other.id), a.fresh(), a.remove(x.id), a.duplicate(x.id)]).toEqual([null, null, null, null]);
    expect(a.auto).toMatchObject({ id: x.id, startDelayMs: 11 });
    expect([...d.m]).toEqual(before);
    d.before = () => {};
    a.open(x.id);
    expect(loadAuto(st, x.id)!.startDelayMs).toBe(11);
  });
  it("stays when its name is taken", () => {
    const { st, x } = setup("Other"), a = tab(st, x.id);
    rename(a, "Other");
    expect(a.fresh()).toBeNull();
    expect(a.auto.id).toBe(x.id);
  });
  it("a new auto keeps the alliance", () => {
    const { st } = disk(), p = auto("Blue", { alliance: "BLUE" }); saveAuto(st, p);
    const a = tab(st, p.id); a.fresh();
    expect(a.auto.alliance).toBe("BLUE");
  });
  it("a copy of the open auto has its latest edits, and opens", () => {
    const { st, x } = setup(), a = tab(st, x.id);
    edit(a, 11); a.duplicate(x.id);
    expect(a.auto).toMatchObject({ name: "XrayCopy", startDelayMs: 11 });
    edit(a, 12); a.save();
    expect(loadAuto(st, x.id)!.startDelayMs).toBe(11);
  });
});

it.each(["changed", "deleted"])("%s there with edits here: a copy is of the version here", how => {
  const { st, x } = setup(), a = tab(st, x.id), b = tab(st, x.id);
  edit(a, 11); if (how === "deleted") deleteAuto(st, x.id); else { edit(b, 22); b.save(); }
  expect(a.duplicate(x.id)).toEqual({});
  expect(a.auto.startDelayMs).toBe(11);
});

describe("delete and undo", () => {
  it.each(["changed", "deleted"])("%s there with edits here: the version here goes, and undo brings it back", how => {
    const { st, x } = setup("Other"), a = tab(st, x.id), b = tab(st, x.id);
    edit(a, 11); if (how === "deleted") deleteAuto(st, x.id); else { edit(b, 22); b.save(); }
    const r = a.remove(x.id)!, left = how === "deleted" ? [0] : [0, 22];
    expect(r.reason).toBeUndefined();
    expect(delays(st)).toEqual(left);
    a.restore(r.gone!);
    expect(delays(st)).toEqual([...left, 11].sort((p, q) => p - q));
    expect(a.auto.startDelayMs).toBe(11);
  });
  it("the open auto: the newest other one opens, and undo brings it back as it was, in its place", () => {
    vi.useFakeTimers();
    const { st } = disk(), all = ["Aaa", "Bbb", "Ccc"].map((n, i) => { vi.setSystemTime(1000 * (i + 1)); const p = auto(n); saveAuto(st, p); return p; });
    vi.setSystemTime(9000);
    const before = listAutos(st), a = tab(st, all[1]!.id), was = loadAuto(st, all[1]!.id);
    const r = a.remove(all[1]!.id)!;
    expect(a.auto.name).toBe("Ccc");
    expect(names(st)).toEqual(["Aaa", "Ccc"]);
    a.restore(r.gone!);
    vi.useRealTimers();
    expect(listAutos(st)).toEqual(before);
    expect(loadAuto(st, all[1]!.id)).toEqual(was);
    expect(a.auto.id).toBe(all[1]!.id);
  });
  it("another auto: the open one and its edits are left alone, there and back", () => {
    const { st, x } = setup("Other"), other = listAutos(st).find(a => a.name === "Other")!, a = tab(st, x.id);
    edit(a, 11);
    const r = a.remove(other.id)!; a.restore(r.gone!);
    expect(a.auto).toMatchObject({ id: x.id, startDelayMs: 11 });
    expect(a.draft.canUndo).toBe(true);
    expect(names(st)).toEqual(["Other", "Xray"]);
  });
  it("the last one leaves a new auto open", () => {
    const { st, x } = setup(), a = tab(st, x.id);
    a.remove(x.id);
    expect(a.auto.steps).toEqual([]);
    expect(listAutos(st)).toEqual([]);
  });
  it("what the deleted auto had pending is in what undo restores, and no save brings it back before that", () => {
    const { st, x } = setup("Other"), a = tab(st, x.id);
    edit(a, 11);
    const r = a.remove(x.id)!;
    edit(a, 12); a.save(); a.leave();
    expect(names(st)).toEqual(["Other"]);
    a.restore(r.gone!);
    expect(loadAuto(st, x.id)!.startDelayMs).toBe(11);
  });
  it("undo takes a free name when its own is taken, and says so", () => {
    const { st, x } = setup("Other"), a = tab(st, x.id), r = a.remove(x.id)!;
    saveAuto(st, auto("Xray"));
    expect(a.restore(r.gone!)).toEqual({ ok: true, note: 'Restored as "Xray2", because another auto is now called "Xray"' });
    expect(a.auto).toMatchObject({ id: x.id, name: "Xray2" });
  });
  it("undo after another tab already did keeps what that tab made of it", () => {
    const { st, x } = setup("Other"), a = tab(st, x.id), r = a.remove(x.id)!;
    restoreAuto(st, r.gone!.auto);
    a.restore(r.gone!);
    expect(names(st)).toEqual(["Other", "Xray"]);
    const again = a.remove(x.id)!; restoreAuto(st, again.gone!.auto);
    const b = tab(st, x.id); edit(b, 22); b.save();
    a.restore(again.gone!);
    expect(names(st)).toEqual(["Other", "Xray", "Xray2"]);
    expect(delays(st)).toContain(22);
  });
  it("an undo that can't be stored says why, and works when tried again", () => {
    const { d, st, x } = setup("Other"), a = tab(st, x.id), r = a.remove(x.id)!;
    d.before = op => { if (op === "set") throw new Error("quota"); };
    expect(a.restore(r.gone!)).toEqual({ ok: false, reason: "Could not save: quota" });
    d.before = () => {};
    a.restore(r.gone!);
    expect(a.auto.id).toBe(x.id);
  });
  it("a delete that fails leaves the auto stored and open", () => {
    const { d, st, x } = setup("Other"), a = tab(st, x.id);
    d.before = (op, k) => { if (op === "set" && k === KEYS.autos) throw new Error("quota"); };
    expect(a.remove(x.id)).toEqual({ reason: "Could not delete: quota" });
    expect(a.auto.id).toBe(x.id);
    expect(names(st)).toEqual(["Other", "Xray"]);
  });
  it("one that can't be read is never deleted", () => {
    const { st, m } = disk(); m.set(KEYS.autos, JSON.stringify({ x: { name: "Half" } }));
    expect(deleteAuto(st, "x").ok).toBe(false);
    expect(m.get(KEYS.autos)).toContain("Half");
  });
});

/** What a tab can do to storage, once it has opened what it needs. `kept`: the edit it was told is saved, wherever that is now. */
type Act = (st: Store, x: Project, other: Project) => () => { ok: boolean; kept?: number; gone?: Project; name?: string };
const ACTS: Record<string, (n: number) => Act> = {
  "saves this auto": n => (st, x) => { const d = tab(st, x.id); edit(d, n); return () => ({ ok: d.save().ok, kept: n }); },
  "saves another": n => (st, _, o) => { const d = tab(st, o.id); edit(d, n); return () => ({ ok: d.save().ok, kept: n }); },
  "saves a new one": n => st => () => ({ ok: saveAuto(st, auto(`New${n}`, { startDelayMs: n })).ok, kept: n }),
  "deletes this auto": () => (st, x) => () => { const r = deleteAuto(st, x.id); return r.ok ? { ok: true, gone: r.auto } : { ok: false }; },
  "deletes another": () => (st, _, o) => () => { const r = deleteAuto(st, o.id); return r.ok ? { ok: true, gone: r.auto } : { ok: false }; },
  "renames this auto": n => (st, x) => () => ({ ok: renameAuto(st, x.id, `Named${n}`) === null, name: `Named${n}` }),
  "duplicates it": () => (st, x) => () => { const r = duplicateAuto(st, x.id); return r.ok ? { ok: true, name: r.project.name } : { ok: false }; },
  "restores one": n => st => () => { const r = restoreAuto(st, auto("Back", { startDelayMs: n })); return { ok: r.ok, kept: n }; },
};
const fresh = () => {
  const d = disk(), x = auto("Xray", { startDelayMs: 1 }), other = auto("Other", { startDelayMs: 2 });
  saveAuto(d.st, x); saveAuto(d.st, other);
  return { d, x, other };
};

describe("whatever happens, all that was reported as saved is there", () => {
  const pairs = Object.keys(ACTS).flatMap(a => Object.keys(ACTS).map(b => [a, b] as const));
  it.each(pairs)("both tabs have opened what they need, one %s and then the other %s", (one, two) => {
    const { d, x, other } = fresh(), first = ACTS[one]!(11)(d.st, x, other), second = ACTS[two]!(22)(d.st, x, other);
    const done = [first(), second()].filter(r => r.ok), here = stored(d.st), gone = done.flatMap(r => r.gone ?? []), all = [...here, ...gone];
    for (const r of done) {
      if (r.kept) expect(all.map(p => p.startDelayMs)).toContain(r.kept);
      if (r.name && one !== two) expect(all.map(p => p.name)).toContain(r.name);
    }
    for (const p of gone) expect(here.map(q => q.id)).not.toContain(p.id);
    for (const p of [x, other]) expect(all.map(q => q.id)).toContain(p.id); // nothing else went
    expect(new Set(here.map(p => p.name)).size).toBe(here.length);
  });
  it.each(Object.keys(ACTS))("no room at any write while a tab %s", name => {
    for (let at = 0; ; at++) {
      const { d, x, other } = fresh(), before = [...d.m];
      const act = ACTS[name]!(11)(d.st, x, other);
      let writes = 0;
      d.before = op => { if (op === "set" && writes++ === at) throw new Error("quota"); };
      const r = act(), hit = writes > at;
      d.before = () => {};
      if (!r.ok) expect([...d.m], `write ${at}`).toEqual(before);
      else if (r.kept) expect(delays(d.st)).toContain(r.kept);
      if (!hit) { expect(r.ok).toBe(true); break; }
    }
  });
});

describe("importing an auto", () => {
  it("stores the open one's edits first, then opens the file beside what is there", () => {
    const { st, x } = setup("Yankee"), a = tab(st, x.id), { text } = autoFile(auto("Zulu", { startDelayMs: 7 }));
    edit(a, 11); rename(a, "Zulu"); // the name in the file, taken by an edit that isn't stored yet
    expect(a.import(text)).toEqual({ ok: true });
    expect(a.auto).toMatchObject({ name: "Zulu2", startDelayMs: 7 });
    expect(names(st)).toEqual(["Yankee", "Zulu", "Zulu2"]);
    expect(loadAuto(st, x.id)).toMatchObject({ name: "Zulu", startDelayMs: 11 });
    edit(a, 8); a.save();
    expect(a.note()).toBeUndefined(); // it goes on as any stored auto
    expect(delays(st)).toEqual([0, 8, 11]);
  });
  it("changes nothing when the file is refused, storage is full, or the open auto can't be stored", () => {
    const { st, d, x } = setup(), a = tab(st, x.id), { text } = autoFile(auto("Zulu"));
    expect(a.import("{}")).toEqual({ ok: false, reason: "This isn't a KAutos auto" });
    d.before = op => { if (op === "set") throw new Error("quota"); };
    expect(a.import(text)).toEqual({ ok: false, reason: "Nothing was imported. Could not save: quota" });
    edit(a, 11);
    expect(a.import(text)).toEqual({ ok: false, reason: '"Xray" isn\'t saved, so nothing was imported' });
    expect(a.auto).toMatchObject({ id: x.id, startDelayMs: 11 });
    d.before = () => {};
    expect(names(st)).toEqual(["Xray"]);
  });
});

describe("putting the robot of a new auto on the field", () => {
  it("is one entry to undo, even where the start already was, and undo asks again", () => {
    const { st } = setup(), a = tab(st, null), { start } = a.auto;
    const asks = () => { a.dirty = true; a.save(); return [a.auto.unplaced, tab(st, a.auto.id).auto.unplaced]; }; // here, and after a reload
    edit(a, 11);
    expect(asks()).toEqual([true, true]);
    a.draft.push(p => putDown(p, start));
    expect(asks()).toEqual([undefined, undefined]);
    a.draft.undo();
    expect(asks()).toEqual([true, true]);
    expect(a.auto.startDelayMs).toBe(11);
    a.draft.redo();
    expect(asks()).toEqual([undefined, undefined]);
  });
  it("is still asked wherever the auto goes, and never of one that was placed", () => {
    const { st, x } = setup(), a = tab(st, null);
    a.fresh();
    edit(a, 11); a.save();
    const { id } = a.auto, { text } = autoFile(a.auto);
    a.open(x.id);
    expect(a.auto.unplaced).toBeUndefined();
    for (const get of [() => a.open(id), () => a.duplicate(id), () => a.import(text), () => a.restore(a.remove(a.auto.id)!.gone!)]) {
      get();
      expect(a.auto).toMatchObject({ unplaced: true, startDelayMs: 11 });
    }
  });
  it("goes with an auto that two tabs have open", () => {
    const { st } = setup(), a = tab(st, null);
    edit(a, 11); a.save();
    const b = tab(st, a.auto.id), c = tab(st, a.auto.id);
    a.draft.push(p => putDown(p, p.start)); a.dirty = true; a.save();
    edit(b, 22); b.save(); // beside the placed one
    expect(b.auto.id).not.toBe(a.auto.id);
    expect(tab(st, b.auto.id).auto).toMatchObject({ unplaced: true, startDelayMs: 22 });
    c.catchUp();
    expect(c.auto.unplaced).toBeUndefined();
    c.draft.undo();
    expect(c.auto.unplaced).toBe(true);
  });
});

describe("saved positions", () => {
  const spot = { name: "MY_SPOT", x: 800, y: 2600, deg: 90 }, has = (d: Desk) => d.auto.poses.filter(q => q.name === "MY_SPOT");
  it("are in every auto, however it comes here", () => {
    const { st, x } = setup("Yankee"), y = listAutos(st).find(a => a.name === "Yankee")!, text = autoFile(auto("Zulu")).text, d = tab(st, x.id);
    storePose(st, spot);
    d.open(y.id); expect(has(d)).toEqual([spot]);
    d.duplicate(y.id); expect(has(d)).toEqual([spot]);
    d.import(text); expect(has(d)).toEqual([spot]);
    d.fresh(); expect(has(d)).toEqual([spot]);
  });
  it("don't count as an edit", () => {
    const { st, x } = setup(), before = st.getItem(KEYS.autos);
    storePose(st, spot);
    const d = tab(st, x.id);
    expect(d.leave()).toBe(true);
    expect(d.catchUp()).toBeNull();
    expect(st.getItem(KEYS.autos)).toBe(before);
  });
});
