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
    expect(ids.map(i => t.get(i))).toEqual([1, 2, 2, 2, 3, 3]); // section id = first child's trip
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
    expect(tail.map(i => t.get(i))).toEqual([1, 2, 4, 4]); // pick id is 2
  });
  it("a project with no shot is all null", () => {
    const [p, ids] = build(["drive", "intake"]);
    expect(of(p, ids)).toEqual([null, null]);
    expect(tripCount(p)).toBe(0);
  });

  // builds [shoot, pick{a, b}, ...trailing] from kind lists; returns ids per part
  function branched(a: StepKind[], b: StepKind[], trailing: StepKind[] = []) {
    let p = newProject("T"), s: Step; const r = { a: [] as string[], b: [] as string[], tail: [] as string[], pick: "" };
    [p] = add(p, "shoot");
    [p, s] = add(p, "pickBySide"); r.pick = s.id;
    for (const k of a) { [p, s] = add(p, k, undefined, r.pick, "a"); r.a.push(s.id); }
    for (const k of b) { [p, s] = add(p, k, undefined, r.pick, "b"); r.b.push(s.id); }
    for (const k of trailing) { [p, s] = add(p, k); r.tail.push(s.id); }
    return { p, ...r, t: trips(p) };
  }
  it("a non-shooting arm is null unless a shot follows on its path", () => {
    const x = branched(["drive", "shoot"], ["drive"]);
    expect(x.a.map(i => x.t.get(i))).toEqual([2, 2]);
    expect(x.b.map(i => x.t.get(i))).toEqual([null]);
    const y = branched(["drive", "shoot"], ["drive"], ["drive", "shoot"]);
    expect(y.b.map(i => y.t.get(i))).toEqual([2]);
    expect(y.tail.map(i => y.t.get(i))).toEqual([3, 3]);
  });
  it("an empty arm leaves the count to the other arm", () => {
    const x = branched(["drive", "shoot"], [], ["drive", "shoot"]);
    expect(x.tail.map(i => x.t.get(i))).toEqual([3, 3]);
    expect(x.t.get(x.pick)).toBe(2);
  });
  it("a withPrev section walks from its partner's index", () => {
    let p = newProject("T"), sec: Step, d: Step, c: Step;
    [p] = add(p, "shoot");
    [p, sec] = add(p, "section", withPrev);
    [p, c] = add(p, "drive", undefined, sec.id);
    [p, d] = add(p, "shoot");
    const t = trips(p);
    expect([sec.id, c.id, d.id].map(i => t.get(i))).toEqual([1, 1, 2]);
  });
  it("nests: a section in an arm and a branch in a section", () => {
    let p = newProject("T"), pick: Step, sec: Step, sec2: Step, pick2: Step, s: Step;
    const ids: string[] = [];
    const put = (k: StepKind, o: string | null, br: "a" | "b" | null = null, cfg?: (x: any) => void) => { [p, s] = add(p, k, cfg, o, br); ids.push(s.id); return s; };
    put("shoot", null);
    pick = put("pickByHive", null);
    sec = put("section", pick.id, "a");
    put("drive", sec.id); put("shoot", sec.id);
    put("drive", pick.id, "b");
    sec2 = put("section", null);
    pick2 = put("pickBySide", sec2.id);
    put("shoot", pick2.id, "a"); put("drive", pick2.id, "b");
    put("drive", null); put("shoot", null);
    const t = trips(p);
    // shoot, pick, sec, drive, shoot, b-drive, sec2, pick2, a-shoot, b-drive, drive, shoot
    expect(ids.map(i => t.get(i))).toEqual([1, 2, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4]);
  });
});
