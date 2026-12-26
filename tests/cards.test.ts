import { insertStep, newProject, newStep, removeStep, updateStep, walk } from "../src/model/project";
import { trips } from "../src/model/trips";
import type { Project, Step, StepKind } from "../src/model/types";
import { outcomes, routesOf } from "../src/sim/outcomes";
import { simulate } from "../src/sim/simulate";
import { deckOf, gapId, MIN_FRONT, PEEK, places, runningAt, runsOf, spotOf, type Card } from "../src/ui/cards";
import { routeWhy } from "../src/ui/labels";
import { moveTo } from "../src/ui/tree";
import { bothSides, branchAfterTip, branchInBranch, flowerTrip, longWait, nested, shootOnly, tipOnce } from "./fixtures/projects";

const P = newProject("T"), all = { bothSides, branchAfterTip, branchInBranch, flowerTrip, longWait, nested, shootOnly, tipOnce };
const make = (kind: StepKind, cfg: (s: any) => void = () => {}): Step => { const s = newStep(P, kind); cfg(s); return s; };
const project = (...steps: Step[]): Project => steps.reduce((p, s) => insertStep(p, null, null, p.steps.length, s), P);
const named = (p: Project, name: string): Step => { let hit: Step | undefined; walk(p.steps, s => { if (s.name === name) hit = s; }); return hit!; };
const deck = (p: Project, sel: string | null = null) => deckOf(p, simulate(p), trips(p), sel);
/** Each card with its rows, a step inside groups after a dot for each. */
const outline = (cards: Card[]) => cards.map(c => [c.trip, c.label, ...c.items.flatMap(q => q.type === "gap" ? [] : ["·".repeat(q.indent) + q.step.name + (q.type === "branch" ? ` ${q.side}` : "")])]);

describe("deckOf", () => {
  it("a card per trip, in order", () => {
    expect(outline(deck(tipOnce()))).toEqual([[1, "Preload", "shoot1"], [2, "Garden", "drive1", "intake1", "shoot2"]]);
  });
  it("steps after the last shot come last, and an empty auto still has a place for its first", () => {
    expect(deck(project(make("shoot"), make("drive"))).map(c => c.trip)).toEqual([1, null]);
    const [only, ...more] = deck(P);
    expect(more).toEqual([]);
    expect(only!.items).toMatchObject([{ type: "gap", empty: true, index: 0, owner: null }]);
  });
  it("shows the side of a branch that the run takes, or the one that is chosen", () => {
    const p = branchAfterTip(), id = named(p, "pickByHive1").id, rows = (q: Project) => outline(deck(q)).flat();
    expect(rows(p)).toContain("downWait");
    expect(rows(p)).not.toContain("upWait");
    const chosen = updateStep(p, id, s => ({ ...s, params: { ...s.params, force: "a" } }) as Step);
    expect(rows(chosen)).toContain("upWait");
    expect(rows(chosen)).not.toContain("downWait");
  });
  it("a trip inside a group has its own card, and the group's own steps are set in", () => {
    const p = project(make("shoot"), make("section", s => { s.name = "group"; s.children = [make("drive", s => { s.name = "go"; }), make("shoot", s => { s.name = "one"; }), make("shoot", s => { s.name = "two"; })]; }));
    expect(outline(deck(p)).map(([trip, , ...rows]) => [trip, rows])).toEqual([[1, ["shoot1"]], [2, ["group", "·go", "·one"]], [3, ["two"]]]);
  });
  it("a folded group hides its steps, but not from the one that is selected, nor those of other trips", () => {
    const start = nested(), id = named(start, "trip").id, p = updateStep(start, id, s => ({ ...s, collapsed: true })), inside = named(p, "tripWait").id;
    const ids = (sel: string | null) => deck(p, sel).flatMap(c => c.ids);
    expect(ids(null)).not.toContain(inside);
    expect(ids(inside)).toContain(inside);
    expect(new Set(deck(p).map(c => c.trip))).toEqual(new Set(deck(start).map(c => c.trip)));
  });
  it("a step that never ran has no start", () => {
    const start = (name: string) => deck(nested()).flatMap(c => c.items).flatMap(q => q.type === "step" && q.step.name === name ? [q.start] : []);
    expect(start("shoot1")).toEqual([0]);
    expect(start("cycA")).toEqual([null]);
  });

  for (const [name, fixture] of Object.entries(all)) it(`${name}: every shown step once, and a gap on each side of it that is found only once`, () => {
    const p = fixture(), cards = deck(p), gaps = cards.flatMap(c => c.items).flatMap(q => q.type === "gap" ? [q] : []), ids = cards.flatMap(c => c.ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(gaps.map(g => g.id)).size).toBe(gaps.length);
    for (const g of gaps) expect(spotOf(g.id)).toEqual({ owner: g.owner, branch: g.branch, index: g.index });
    for (const c of cards) for (const [i, q] of c.items.entries()) if (q.type !== "gap") {
      expect(c.items[i - 1]).toMatchObject({ type: "gap" });
      expect(c.items[i + 1]).toMatchObject({ type: "gap" });
    }
    expect(gaps.some(g => gapId(g) === gapId({ owner: null, branch: null, index: p.steps.length }))).toBe(true); // the end can be reached
  });
  it("still lists every step after one is moved or deleted", () => {
    const p = tipOnce(), [first, second] = p.steps.map(s => s.id) as [string, string], count = (q: Project) => deck(q).flatMap(c => c.ids).length;
    expect(count(moveTo(p, second, { owner: null, branch: null, index: 0 }))).toBe(4);
    expect(count(removeStep(p, first))).toBe(3);
  });
});

describe("runningAt", () => {
  it("is the drive rather than the intake beside it, and the last step once all are over", () => {
    const p = tipOnce(), sim = simulate(p), runs = runsOf(p, sim), at = (t: number) => p.steps.find(s => s.id === runningAt(runs, t))?.name;
    const { start, end } = sim.spans.get(p.steps[1]!.id)!;
    expect(at(0)).toBe("shoot1");
    expect(at((start + end!) / 2)).toBe("drive1");
    expect(at(29900)).toBe("shoot2");
    expect(runningAt([], 0)).toBeNull();
  });
});

describe("places", () => {
  it("fills the pane exactly, keeps the front card tall enough and in front, and never overlaps two heads", () => {
    for (const line of [false, true]) for (const h of [320, 420, 560, 700, 900]) for (let n = 1; n <= 9; n++) for (let f = 0; f < (line ? 1 : n); f++) {
      const all = places(n, f, h, line), front = all[f]!, shown = all.filter(q => q.shown), heads = shown.filter(q => q.peek).map(q => q.peek === "top" ? q.y : q.y + q.h - PEEK).sort((a, b) => a - b);
      expect(front.z).toBeGreaterThan(Math.max(0, ...all.filter(q => q !== front).map(q => q.z)));
      expect(front.h + heads.length * PEEK).toBe(h);
      if (h >= MIN_FRONT + PEEK) expect(front.h).toBeGreaterThanOrEqual(MIN_FRONT);
      expect(heads.every((y, i) => y >= 0 && y + PEEK <= h && (i === 0 || y - heads[i - 1]! >= PEEK) && (y + PEEK <= front.y || y >= front.y + front.h))).toBe(true);
    }
  });
});

describe("going round", () => {
  /** The cards from top to bottom, as they show. */
  const order = (n: number, f: number, h = 900) => places(n, f, h).map((q, i) => ({ ...q, i })).filter(q => q.shown).sort((a, b) => a.y - b.y).map(q => q.i + 1);
  it("the last card is before the first, and the first after the last", () => {
    expect([0, 1, 4].map(f => order(5, f))).toEqual([[4, 5, 1, 2, 3], [5, 1, 2, 3, 4], [3, 4, 5, 1, 2]]);
    expect([order(2, 0), order(2, 1), order(1, 0)]).toEqual([[1, 2], [1, 2], [1]]);
  });
  it("the front card keeps its place as they turn", () => {
    for (const n of [3, 5, 8]) for (const h of [360, 560, 900]) expect(new Set(Array.from({ length: n }, (_, f) => JSON.stringify(places(n, f, h)[f]))).size).toBe(1);
  });
});

it("routeWhy says why each branch is taken, never the same for two", () => {
  for (const fixture of [branchAfterTip, branchInBranch, nested]) {
    const p = fixture(), routes = routesOf(p, outcomes(p)), why = routes.map(o => routeWhy(p, o, routes));
    expect(why[0]).toBe("As planned");
    expect(new Set(why).size).toBe(why.length);
  }
});
