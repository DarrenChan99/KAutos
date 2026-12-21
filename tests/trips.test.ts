import { insertStep, newProject, newStep } from "../src/model/project";
import type { Project, Step, StepKind } from "../src/model/types";
import { tripCount, trips } from "../src/model/trips";

function add(p: Project, kind: StepKind, cfg: (s: any) => void = () => {}, owner: string | null = null, branch: "a" | "b" | null = null): [Project, Step] {
  const s = newStep(p, kind);
  cfg(s);
  return [insertStep(p, owner, branch, Number.MAX_SAFE_INTEGER, s), s];
}
const withPrev = (s: any) => { s.after = { mode: "withPrev" }; };
/** Build a top-level project from kinds; a `+` suffix marks withPrev. Returns ids in order. */
function build(kinds: string[]): [Project, string[]] {
  let p = newProject("T"); const ids: string[] = [];
  for (const k of kinds) {
    let s: Step;
    [p, s] = add(p, k.replace("+", "") as StepKind, k.endsWith("+") ? withPrev : undefined);
    ids.push(s.id);
  }
  return [p, ids];
}
const of = (p: Project, ids: string[]) => ids.map(i => trips(p).get(i));

describe("trips", () => {
  it("preload alone is trip 1", () => {
    const [p, ids] = build(["shoot", "drive", "intake", "shoot"]);
    expect(of(p, ids)).toEqual([1, 2, 2, 2]);
    expect(tripCount(p)).toBe(2);
  });
  it("steps after the last shot are null", () => {
    const [p, ids] = build(["shoot", "drive"]);
    expect(of(p, ids)).toEqual([1, null]);
  });
  it("withPrev joins its partner", () => {
    const [p, ids] = build(["shoot", "drive", "intake+", "shoot"]);
    expect(of(p, ids)).toEqual([1, 2, 2, 2]);
    const [q, qi] = build(["shoot", "shoot", "intake+"]);
    expect(of(q, qi)).toEqual([1, 2, 2]);
  });
  it("a withPrev shot closes the pair's trip once", () => {
    const [p, ids] = build(["shoot", "drive", "shoot+", "drive", "shoot"]);
    expect(of(p, ids)).toEqual([1, 2, 2, 3, 3]);
  });
  it("a section shares the walk", () => {
    let p = newProject("T"), sec: Step; const ids: string[] = [];
    const push = (k: StepKind, owner: string | null = null) => { let s: Step; [p, s] = add(p, k, undefined, owner); ids.push(s.id); return s; };
    push("shoot"); sec = push("section");
    push("drive", sec.id); push("shoot", sec.id); push("drive"); push("shoot");
    const t = trips(p);
    expect(ids.map(i => t.get(i))).toEqual([1, 2, 2, 2, 3, 3]);
  });
  it("branches continue their own lineage and resume at the larger count", () => {
    let p = newProject("T"), pick: Step; const a: string[] = [], b: string[] = [], tail: string[] = [];
    const push = (k: StepKind, owner: string | null, br: "a" | "b" | null, into: string[]) => { let s: Step; [p, s] = add(p, k, undefined, owner, br); into.push(s.id); return s; };
    push("shoot", null, null, tail);
    pick = push("pickByHive", null, null, tail);
    for (const k of ["drive", "shoot", "drive", "shoot"] as StepKind[]) push(k, pick.id, "a", a);
    for (const k of ["drive", "shoot"] as StepKind[]) push(k, pick.id, "b", b);
    push("drive", null, null, tail); push("shoot", null, null, tail);
    const t = trips(p);
    expect(a.map(i => t.get(i))).toEqual([2, 2, 3, 3]);
    expect(b.map(i => t.get(i))).toEqual([2, 2]);
    expect(tail.map(i => t.get(i))).toEqual([1, 2, 4, 4]);
  });
  it("a project with no shot is all null", () => {
    const [p, ids] = build(["drive", "intake"]);
    expect(of(p, ids)).toEqual([null, null]);
    expect(tripCount(p)).toBe(0);
  });
});
