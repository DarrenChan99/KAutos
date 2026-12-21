import { newProject, newStep, validateStepName, insertStep, removeStep, moveStep, findStep } from "../src/model/project";
import { resolveDeps, findCycles } from "../src/model/deps";
import { History } from "../src/model/history";
import type { Step } from "../src/model/types";

const wait = (id: string, after: Step["after"]): Step => ({ id, name: id, kind: "wait", after, params: { ms: 1 } });

test("newStep names", () => {
  let p = newProject();
  const d1 = newStep(p, "drive");
  expect(d1.name).toBe("drive1");
  expect(newStep(p, "shoot").name).toBe("shoot1");
  p = insertStep(p, null, null, 0, d1);
  const d2 = newStep(p, "drive");
  expect(d2.name).toBe("drive2");
  expect([d1.color, d2.color]).toEqual(["#C7B8FF", "#5FE0CF"]);
});

test("newProject deep-copies defaults", () => {
  const a = newProject(), b = newProject();
  expect(a.field).not.toBe(b.field);
  expect(a.poses[0]).not.toBe(b.poses[0]);
});

test("validateStepName", () => {
  let p = newProject();
  const s = newStep(p, "shoot");
  p = insertStep(p, null, null, 0, s);
  const o = newStep(p, "wait");
  p = insertStep(p, null, null, 1, o);
  for (const n of ["intake", "auto", "class", "Drive", "2x", o.name]) expect(validateStepName(p, s.id, n)).not.toBeNull();
  expect(validateStepName(p, s.id, "trip1GoToGarden")).toBeNull();
  expect(validateStepName(p, s.id, s.name)).toBeNull();
});

test("resolveDeps", () => {
  const m = resolveDeps([
    wait("a", { mode: "prev" }), wait("b", { mode: "prev" }), wait("c", { mode: "withPrev" }),
    wait("d", { mode: "custom", ids: ["a", "missing"] }), wait("e", { mode: "none" }),
  ]);
  expect(Object.fromEntries(m)).toEqual({ a: [], b: ["a"], c: ["a"], d: ["a"], e: [] });
});

test("withPrev edge cases", () => {
  expect(resolveDeps([wait("a", { mode: "withPrev" })]).get("a")).toEqual([]);
  expect(resolveDeps([wait("a", { mode: "none" }), wait("b", { mode: "withPrev" })]).get("b")).toEqual([]);
});

test("findCycles", () => {
  const c = findCycles([wait("x", { mode: "custom", ids: ["y"] }), wait("y", { mode: "custom", ids: ["x"] }), wait("z", { mode: "prev" })]);
  expect([...c].sort()).toEqual(["x", "y"]);
});

test("removeStep cleans references", () => {
  let p = newProject();
  const a = wait("a", { mode: "prev" });
  const d = wait("d", { mode: "custom", ids: ["a"] });
  const i: Step = { id: "i", name: "i", kind: "intake", after: { mode: "prev" }, params: { side: "back", stopAfter: "a" } };
  const sec: Step = { id: "sec", name: "sec", kind: "section", after: { mode: "prev" }, params: {}, children: [wait("k", { mode: "prev" })] };
  p = { ...p, steps: [a, d, i, sec] };
  const q = removeStep(p, "a");
  expect(q.steps.find(s => s.id === "d")!.after).toEqual({ mode: "none" });
  expect((q.steps.find(s => s.id === "i") as any).params.stopAfter).toBeUndefined();
  const r = removeStep(q, "sec");
  expect(findStep(r, "k")).toBeNull();
});

test("insertStep / moveStep into branches", () => {
  let p = newProject();
  const h: Step = { id: "h", name: "h", kind: "pickByHive", after: { mode: "prev" }, params: { cell: "A" }, branches: { a: [], b: [] } };
  p = insertStep(p, null, null, 0, h);
  p = insertStep(p, "h", "b", 0, wait("w", { mode: "prev" }));
  expect(findStep(p, "w")!.list.map(s => s.id)).toEqual(["w"]);
  expect(findStep(p, "w")!.parent!.id).toBe("h");
  p = insertStep(p, null, null, 1, wait("v", { mode: "prev" }));
  p = moveStep(p, "v", "h", "a", 0);
  expect((findStep(p, "v")!.parent as any).branches.a[0].id).toBe("v");
  expect(p.steps.map(s => s.id)).toEqual(["h"]);
});

test("History", () => {
  const h = new History(1);
  h.push(2); h.push(3);
  h.undo();
  expect(h.undo()).toBe(1);
  expect(h.redo()).toBe(2);
  h.push(9);
  expect(h.canRedo).toBe(false);
  const c = new History(0, 100);
  for (let i = 1; i <= 150; i++) c.push(i);
  let n = 0; while (c.canUndo) { c.undo(); n++; }
  expect(n).toBe(99); // 100 states kept
  expect(c.current).toBe(51);
});
