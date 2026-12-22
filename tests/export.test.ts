import { errorHeader, exportOpMode, exportSection, num, posExpr } from "../src/export/java";
import { insertStep, newProject, newStep, updateStep, walk } from "../src/model/project";
import type { Project, Step } from "../src/model/types";
import { DEFAULT_POSES } from "../src/field/field";
import { branchAfterTip, branchInBranch, bothSides, flowerTrip, nested, tipOnce } from "./fixtures/projects";
import { ordinaryAuto, randomRun, seeded, tangledAuto } from "./fixtures/brute";
import { simulate } from "../src/sim/simulate";
import { outcomes, type Outcome } from "../src/sim/outcomes";
import { driveTimeoutMs, limitOf, startOf, unchecked, undecided } from "../src/export/values";
import { cellOf, aimsOf } from "../src/export/aim";
import { chooseSide } from "../src/ui/branch";
import { safeExport } from "../src/ui/problems";
import { TEMPLATE_IDENTIFIERS } from "../src/export/template";

const nameOf = (p: Project, kind: string, nth = 0) => {
  const hits: string[] = [];
  walk(p.steps, s => { if (s.kind === kind) hits.push(s.name); });
  return hits[nth]!;
};
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
/** The body of `private KActionSet <method>() { … }`, without the braces. */
const methodBody = (java: string, method: string) => {
  const start = java.indexOf(`private KActionSet ${method}() {`);
  expect(start).toBeGreaterThanOrEqual(0);
  const open = java.indexOf("{", start) + 1;
  return java.slice(open, java.indexOf("\n    }", open));
};

/** A project holding one section `s` with the given children configured by `fill`. */
function withSection(fill: (p: Project, sectionId: string) => Project = p => p): { p: Project; id: string } {
  let p = newProject("SectionAuto");
  const s = newStep(p, "section");
  s.name = "s";
  p = insertStep(p, null, null, 0, s);
  return { p: fill(p, s.id), id: s.id };
}

describe("num", () => {
  it("prints at most 2 decimals, no trailing zeros, no -0", () => {
    expect(num(787)).toBe("787");
    expect(num(3417.5)).toBe("3417.5");
    expect(num(1.005)).toBe("1.01");
    expect(num(-0)).toBe("0");
    expect(num(259.120)).toBe("259.12");
  });
});

describe("posExpr", () => {
  it("snaps to a named pose, else writes a Position in radians", () => {
    const start = DEFAULT_POSES.find(q => q.name === "ROBOT_START_POS")!;
    expect(posExpr({ x: start.x, y: start.y, deg: start.deg }, DEFAULT_POSES)).toBe("ROBOT_START_POS");
    expect(posExpr({ x: 1, y: 2, deg: 90 }, DEFAULT_POSES)).toBe("new Position(1, 2, Math.toRadians(90))");
  });
});

describe("exportOpMode", () => {
  it("golden OpMode: TipOnce", async () => {
    const p = tipOnce(), java = exportOpMode(p);
    await expect(java).toMatchFileSnapshot("./__golden__/TipOnce.java");

    const shoot1 = nameOf(p, "shoot", 0), drive = nameOf(p, "drive"), intake = nameOf(p, "intake");
    expect(java).toContain("public class TipOnce extends KOpMode");
    expect(java).toContain(`${shoot1}.setDependentActions(delayBeforeStart);`);
    expect(java).toContain(`${drive}.setPlanStartPosition(ROBOT_START_POS);`);
    expect(java).toContain(`${drive}.addPosition(GARDEN_POS);`);
    expect(java).toContain(`IntakeStop ${intake}Stop = new IntakeStop(${intake});`);
    expect(java).toContain(`${intake}Stop.setDependentActions(${drive});`);
    expect(java).toContain("AllianceColor.RED");
    expect(java).not.toContain("START_SHIFT");
    expect(java.split("{").length).toBe(java.split("}").length);
  });

  it("golden OpMode: FlowerTrip (pivot, arm, flower)", async () => {
    const java = exportOpMode(flowerTrip());
    await expect(java).toMatchFileSnapshot("./__golden__/FlowerTrip.java");
    expect(java).toContain("IntakeModuleLower pivot1 = new IntakeModuleLower(intake.getModule(IntakeSide.BACK));");
    expect(java).toContain("pivot1.setName(\"pivot1\");");
  });

  it("pivot up raises the chosen side", () => {
    let p = newProject("PivotAuto");
    const s = newStep(p, "pivot");
    s.params = { side: "front", pos: "up" };
    p = insertStep(p, null, null, 0, s);
    expect(exportOpMode(p)).toContain("IntakeModuleRaise pivot1 = new IntakeModuleRaise(intake.getModule(IntakeSide.FRONT));");
  });

  it("branches are passed, not added", () => {
    const p = branchAfterTip(), java = exportOpMode(p), pick = cap(nameOf(p, "pickByHive"));
    expect(java).toContain(`new PickByHiveAction(Cell.A, build${pick}Up(), build${pick}Down())`);
    expect(java).not.toContain("auto.addAction(upWait)");
    expect(methodBody(java, `build${pick}Up`)).toContain(".addAction(upWait)");
  });

  it("a look is a CheckHiveStateAction the branch waits for", () => {
    const p = branchAfterTip(), java = exportOpMode(p);
    expect(java).toContain([
      "CheckHiveStateAction look1 = CheckHiveStateAction.untilKnown(Cell.A, 2000).setKnownEndsOnTip(false);",
      'look1.setName("look1");', "look1.setDependentActions(shoot2);", "auto.addAction(look1);",
    ].join("\n        "));
    expect(java).toContain("pickByHive1.setDependentActions(look1);");
    const slow = updateStep(p, p.steps[4]!.id, s => ({ ...s, params: { cell: "B", timeoutMs: 750 } }) as typeof s);
    expect(exportOpMode(slow)).toContain("untilKnown(Cell.B, 750)");
  });

  it("an auto shot cut by force park still aims at the Cell it fired at", () => {
    let p = { ...newProject("CutAuto"), startDelayMs: 26240 };
    const { x, y, deg } = DEFAULT_POSES.find(q => q.name === "B_SHOOT_POS")!;
    p = { ...insertStep(p, null, null, 0, newStep(p, "shoot")), start: { x, y, deg } } as typeof p;
    expect(exportOpMode(p)).toContain("shoot1.setTargetPoint(ShooterConfig.TARGET_POINT_2); // auto target");
  });

  it("pickBySide: imports PickBySideAction and passes Low/High builders", () => {
    let p = newProject("SideAuto");
    const s = newStep(p, "pickBySide");
    p = insertStep(p, null, null, 0, s);
    const java = exportOpMode(p);
    expect(java).toContain("import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.actionUtilities.PickBySideAction;");
    expect(java).toContain(`new PickBySideAction(build${cap(s.name)}Low(), build${cap(s.name)}High())`);
    expect(exportOpMode(tipOnce())).not.toContain("PickBySideAction");
  });

  it("blue alliance: same numbers, BLUE colour", () => {
    const red = exportOpMode(tipOnce());
    const blue = exportOpMode({ ...tipOnce(), alliance: "BLUE" });
    expect(blue).toContain("AllianceColor.BLUE");
    expect(blue).toBe(red.replace("AllianceColor.RED", "AllianceColor.BLUE"));
  });

  it("is deterministic", () => {
    const p = branchAfterTip();
    expect(exportOpMode(p)).toBe(exportOpMode(p));
  });

  it("orders a forward custom dependency after its target", () => {
    const { p } = withSection((p, sid) => {
      const a = newStep(p, "wait"), b = newStep(p, "wait");
      a.name = "first"; b.name = "second";
      a.after = { mode: "custom", ids: [b.id] };
      b.after = { mode: "none" };
      return insertStep(insertStep(p, sid, null, 0, a), sid, null, 1, b);
    });
    const body = methodBody(exportOpMode(p), "buildS");
    expect(body.indexOf("WaitAction second =")).toBeLessThan(body.indexOf("first.setDependentActions(second);"));
  });

  it("prefixes the error header when steps form a cycle", () => {
    const { p } = withSection((p, sid) => {
      const a = newStep(p, "wait"), b = newStep(p, "wait");
      a.name = "first"; b.name = "second";
      a.after = { mode: "custom", ids: [b.id] };
      b.after = { mode: "custom", ids: [a.id] };
      return insertStep(insertStep(p, sid, null, 0, a), sid, null, 1, b);
    });
    const java = exportOpMode(p);
    expect(java.startsWith(errorHeader(2) + "\n")).toBe(true);
    expect(errorHeader(2)).toBe("// KAutos: 2 errors, see checks before running");
    expect(java).toContain("first.setDisabled(true);");
  });
});

describe("exportOpMode: fix round 1", () => {
  it("golden OpMode: Nested (sections, both branch kinds, a cycle)", async () => {
    const java = exportOpMode(nested());
    await expect(java).toMatchFileSnapshot("./__golden__/Nested.java");
    // entry steps of a section or branch have no deps of their own
    for (const [method, entry] of [["buildTrip", "tripWait"], ["buildHiveUp", "hiveUpWait"], ["buildHiveDown", "hiveDownWait"],
      ["buildSideLow", "lowWait"], ["buildSideHigh", "highWait"]] as const) {
      const body = methodBody(java, method);
      expect(body).toContain(`.addAction(${entry});`);
      expect(body).not.toContain(`${entry}.setDependentActions`);
    }
    expect(methodBody(java, "buildTrip")).toContain("tripDrive.setDependentActions(tripWait);");
    expect(methodBody(java, "buildTrip")).toContain("new PickByHiveAction(Cell.A, buildHiveUp(), buildHiveDown())");
    expect(java).toContain("KActionSet trip = buildTrip();\n        trip.setDependentActions(shoot1);\n        auto.addAction(trip);");
    expect(java).toContain("new PickBySideAction(buildSideLow(), buildSideHigh())");
    expect(java).toContain("side.setDependentActions(trip);");
    expect(java).toContain("cycA.setDisabled(true);");
    expect(java).toContain("cycB.setDisabled(true);");
    expect(java.startsWith("// KAutos: 2 errors")).toBe(true);
    expect(java.split("{").length).toBe(java.split("}").length);
  });

  it("every identifier the template declares is reserved for step names", () => {
    const java = exportOpMode(newProject("Empty"));
    const declared = [...java.matchAll(/^\s+(?:public |static |final |private )*[A-Z][\w.]*(?:<[^>]*>)? (\w+)(?: =|;)/gm)].map(m => m[1]!)
      .filter(n => /^[a-z]/.test(n));
    expect(declared.length).toBeGreaterThan(10);
    for (const n of declared) expect(TEMPLATE_IDENTIFIERS).toContain(n);
  });

  it("refuses an auto whose robot isn't placed yet", () => {
    const p: Project = { ...nested(), unplaced: true }, reason = "KAutos export: The robot isn't on the field yet. Choose where it starts first";
    expect(() => exportOpMode(p)).toThrow(reason);
    expect(() => exportSection(p, p.steps.find(s => s.kind === "section")!.id)).toThrow(reason);
  });
  it("throws on duplicate Java identifiers", () => {
    let p = tipOnce();
    const intake = p.steps[2]!;
    p = insertStep(p, null, null, 99, { ...newStep(p, "wait"), name: `${intake.name}Stop` });
    expect(() => exportOpMode(p)).toThrow(/duplicate Java identifier "intake1Stop"/);
  });

  it("drive timeout has a 1000 ms floor; longer drives use 1.5x the sim", () => {
    let p = newProject("Short");
    const d = newStep(p, "drive") as Extract<ReturnType<typeof newStep>, { kind: "drive" }>;
    d.params.waypoints = [{ x: p.start.x + 40, y: p.start.y, deg: 0 }];
    p = insertStep(p, null, null, 0, d);
    const sim = simulate(p), span = sim.spans.get(d.id)!;
    expect(Math.ceil((span.end! - span.start) * 1.5 / 100) * 100).toBeLessThan(1000);
    expect(exportOpMode(p)).toContain(`${d.name}.setMaxTimeOutMS(1000);`);

    const q = nested(), qs = simulate(q);
    let id = ""; walk(q.steps, s => { if (s.name === "tripDrive") id = s.id; });
    const sp = qs.spans.get(id)!, want = Math.max(1000, Math.ceil((sp.end! - sp.start) * 1.5 / 100) * 100);
    expect(want).toBeGreaterThan(1000);
    expect(exportOpMode(q)).toContain(`tripDrive.setMaxTimeOutMS(${want});`);
  });

  it("a pose tag no longer matching the waypoint writes the literal coordinates", () => {
    const base = tipOnce(), p = updateStep(base, base.steps[1]!.id, s => {
      if (s.kind !== "drive") return s;
      return { ...s, params: { ...s.params, waypoints: [{ x: 400, y: 3300, deg: 10, pose: "GARDEN_POS" }] } };
    });
    const java = exportOpMode(p);
    expect(java).toContain("drive1.addPosition(400, 3300, 10);");
    expect(java).not.toContain("addPosition(GARDEN_POS)");
    expect(java).not.toContain("Position GARDEN_POS");
  });
});

describe("exportSection", () => {
  it("returns a builder and 3 call lines", () => {
    const { p, id } = withSection((p, sid) => {
      const w = newStep(p, "wait");
      w.params = { ms: 100 };
      return insertStep(p, sid, null, 0, w);
    });
    const { method, callLines } = exportSection(p, id);
    expect(method.trimStart().startsWith("private KActionSet build")).toBe(true);
    expect(method).toContain("new WaitAction(100)");
    const lines = callLines.trim().split("\n").map(l => l.trim());
    expect(lines).toEqual(["KActionSet s = buildS();", "s.setDependentActions(delayBeforeStart);", "auto.addAction(s);"]);
  });

  it("a description can't end its comment, not even with a Unicode escape, which Java reads first", () => {
    const { p, id } = withSection(), said = (description: string) => exportSection(updateStep(p, id, s => ({ ...s, params: { description } }) as Step), id).method.split("\n")[0]!.trim();
    expect(said("a */ b")).toBe("/** a *\\/ b */");
    expect(said("a \\u002a\\u002f b")).toBe("/** a \\\\u002a\\\\u002f b */"); // after another backslash, \u is only text
    expect(said("a \\\\*/ b")).toBe("/** a \\\\\\\\*\\/ b */");
  });

  it("empty builder is valid", () => {
    const { p, id } = withSection();
    const body = methodBody(exportSection(p, id).method, "buildS");
    expect(body.trim().split("\n").map(l => l.trim())).toEqual(['KActionSet s = new KActionSet();', 's.setName("s");', "return s;"]);
  });
});

test("a feed time other than the robot's own reaches every shot; a step's own time wins", () => {
  const p = tipOnce(), feeds = (q: Project) => exportOpMode(q).match(/shoot\d\.setShootTimeMs\(\d+\)/g);
  expect(feeds(p)).toBeNull();
  const slow = { ...p, robot: { ...p.robot, shotFeedMs: 3000 } }, id = p.steps.find(s => s.name === "shoot2")!.id;
  expect(feeds(slow)).toEqual(["shoot1.setShootTimeMs(3000)", "shoot2.setShootTimeMs(3000)"]);
  const own = (ms: number) => updateStep(slow, id, s => ({ ...s, params: { ...s.params, shootTimeMs: ms } }) as Step);
  expect(feeds(own(900))).toEqual(["shoot1.setShootTimeMs(3000)", "shoot2.setShootTimeMs(900)"]);
  expect(feeds(own(1200))).toEqual(["shoot1.setShootTimeMs(3000)"]); // the robot's own time already
});

describe("every side of a branch", () => {
  const id = (p: Project, name: string) => { let hit = ""; walk(p.steps, s => { if (s.name === name) hit = s.id; }); return hit; };
  /** The Java line that sets something, without its indent. */
  const line = (java: string, start: string) => java.split("\n").map(l => l.trim()).find(l => l.startsWith(start));
  const add = (p: Project, kind: Step["kind"], params: object = {}, owner: string | null = null, side: "a" | "b" | null = null): [Project, string] => {
    const s = newStep(p, kind);
    Object.assign(s.params, params);
    return [insertStep(p, owner, side, 999, s), s.id];
  };
  const to = (x: number, y: number) => ({ waypoints: [{ x, y, deg: 0 }] });

  it.each([["BothSides", bothSides], ["BranchInBranch", branchInBranch]])("golden OpMode: %s", async (name, make) => {
    const p = make(), java = exportOpMode(p);
    await expect(java).toMatchFileSnapshot(`./__golden__/${name}.java`);
    expect(java).not.toMatch(/not simulated|not reached/);
  });
  it("a step the plan skips gets its start and time from the simplest run that reaches it, and says which", () => {
    const p = bothSides(), java = exportOpMode(p), miss = outcomes(p)[1]!.sim, { x, y, deg } = miss.driveStarts.get(id(p, "drive6"))!;
    expect(line(java, "drive6.setPlanStart")).toBe(`drive6.setPlanStartPosition(new Position(${num(x)}, ${num(y)}, Math.toRadians(${num(deg)}))); // plan start when shoot2 misses 1 ball`);
    expect(line(java, "drive6.setMaxTime")).toMatch(/^drive6\.setMaxTimeOutMS\(1\d00\); \/\/ longest when shoot2 misses 1 ball$/);
    expect(line(java, "shoot6.setTarget")).toBe("shoot6.setTargetPoint(ShooterConfig.TARGET_POINT_2); // auto target");
    expect(line(java, "shoot4.setTarget")).toBe("shoot4.setTargetPoint(ShooterConfig.TARGET_POINT_2); // auto target");
    expect(line(java, "drive2.setPlanStart")).not.toContain("//");
  });
  it("a run that rests on an assumption has the last word", () => {
    const p = bothSides(), miss = outcomes(p)[1]!, guess: Outcome = { ...miss, cause: [{ kind: "assumed", stepId: id(p, "pickByHive1"), side: "a" }] };
    expect(startOf([guess, miss], id(p, "drive6"))!.from).toBe(miss);
  });
  it("what the user set wins", () => {
    const p = bothSides(), own = updateStep(p, id(p, "drive6"), s => ({ ...s, params: { ...s.params, planStart: { x: 1, y: 2, deg: 3 }, timeoutMs: 700 } }) as Step), java = exportOpMode(own);
    expect(line(java, "drive6.setPlanStart")).toBe("drive6.setPlanStartPosition(new Position(1, 2, Math.toRadians(3)));");
    expect(line(java, "drive6.setMaxTime")).toBe("drive6.setMaxTimeOutMS(700);");
  });
  /** Down stays where it is, Up drives `far`, and both go on to one drive and one shot. */
  const joined = (far: number, last?: number) => {
    let p = branchAfterTip();
    [p] = add(p, "drive", to(600, far), id(p, "pickByHive1"), "a");
    if (last) [p] = add(p, "drive", to(700, last));
    return add(p, "shoot")[0];
  };
  it("a drive both sides lead to starts where the plan does, with time for the longest way there", () => {
    const p = joined(800, 3000), d = id(p, "drive3"), java = exportOpMode(p), ms = (o: Outcome) => { const s = o.sim.spans.get(d)!; return s.end! - s.start; }, [plan, ...rest] = outcomes(p);
    const longest = Math.max(...rest.map(ms));
    expect(longest).toBeGreaterThan(ms(plan!) * 1.5);
    expect(line(java, "drive3.setMaxTime")).toBe(`drive3.setMaxTimeOutMS(${Math.ceil(longest * 1.5 / 100) * 100}); // longest when shoot2 misses 1 ball`);
    expect(line(java, "drive3.setPlanStart")).not.toContain("//");
  });
  const after = (p: Project, name: string, how: Step["after"]) => updateStep(p, id(p, name), s => ({ ...s, after: how }));
  const custom = (p: Project, ...names: string[]): Step["after"] => ({ mode: "custom", ids: names.map(n => id(p, n)) });
  /** The shots that must be given a Cell. */
  const asks = (p: Project) => { const e = safeExport(p, outcomes(p)); return e.state === "asking" ? e.shots.map(q => q.step.name) : []; };
  it("a shot that could aim at different Cells must be given one, and says where each comes from", () => {
    const p = joined(800), shot = id(p, "shoot3"), [q, ...more] = undecided(p);
    expect(more).toEqual([]);
    const from = (cell: "A" | "B") => q!.aims[cell].map(({ how, step }) => [how, step?.name]);
    expect([q!.step.id, from("A"), from("B")]).toEqual([shot, [["after", "drive1"]], [["after", "drive2"]]]);
    expect(() => exportOpMode(p)).toThrow("KAutos export: shoot3 needs a Cell");
    const given = updateStep(p, shot, s => ({ ...s, params: { target: "B" } }) as Step);
    expect(undecided(given)).toEqual([]);
    expect(line(exportOpMode(given), "shoot3.setTarget")).toBe("shoot3.setTargetPoint(ShooterConfig.TARGET_POINT_2);");
  });
  it("no run reaches it: a drive and a flower say so, and a shot still has the Cell of where it would be", () => {
    let p: Project = { ...tipOnce(), startDelayMs: 28000 };
    [p] = add(p, "flower");
    const java = exportOpMode(p);
    expect(line(java, "drive1.setPlanStart")).toBe("drive1.setPlanStartPosition(ROBOT_START_POS); // plan start not simulated");
    expect(line(java, "drive1.setMaxTime")).toBe("drive1.setMaxTimeOutMS(15000); // not reached in the sim");
    expect(unchecked(p, outcomes(p)).unreached.map(s => s.name)).toEqual(["drive1", "flower1"]);
    const set = updateStep(p, id(p, "drive1"), s => ({ ...s, params: { ...s.params, planStart: p.start, timeoutMs: 900 } }) as Step);
    expect(unchecked(set, outcomes(set)).unreached.map(s => s.name)).toEqual(["flower1"]);
    [p] = add(p, "shoot");
    expect(line(exportOpMode(p), "shoot3.setTarget")).toBe("shoot3.setTargetPoint(ShooterConfig.TARGET_POINT_2); // auto target");
  });
  it("a shot on a side of a Side branch must be given a Cell, unless a drive there is sure to be over", () => {
    let [p, side] = add(newProject("T"), "pickBySide"); // starts at high y, so Low is never taken
    [p] = add(p, "drive", to(700, 900), side, "a");
    [p] = add(p, "wait", { ms: 200 }, side, "a");
    p = after(p, "wait1", { mode: "withPrev" });
    [p] = add(p, "shoot", {}, side, "a");
    expect(undecided(p)).toMatchObject([{ step: { name: "shoot1" }, aims: { side: { id: side } } }]);
    expect(asks(after(p, "shoot1", custom(p, "drive1", "wait1")))).toEqual([]);
    [p] = add(p, "shoot", {}, side, "b"); // so must one on the side it starts on
    expect(asks(p)).toEqual(["shoot1", "shoot2"]);
    expect(unchecked(p, outcomes(p)).assumed.map(s => s.name)).toEqual(["drive1"]);
    const own = updateStep(p, id(p, "drive1"), s => ({ ...s, params: { ...s.params, planStart: p.start, timeoutMs: 900 } }) as Step);
    expect(unchecked(own, outcomes(own)).assumed).toEqual([]);
  });
  describe("a shot whose Cell comes down to timing", () => {
    /** Shoots, drives to `y` while it looks, and shoots after the look. */
    const beside = (y: number, kind: "drive" | "flower" = "drive") => {
      let [p] = add(newProject("T"), "shoot", { target: "A" });
      [p] = add(p, kind, kind === "drive" ? to(800, y) : { flower: y });
      [p] = add(p, "look");
      p = after(p, "look1", { mode: "withPrev" });
      return add(p, "shoot")[0];
    };
    it("while a drive or a flower goes to the other half: asks", () => {
      expect(asks(beside(900))).toEqual(["shoot2"]);
      expect(asks(beside(1, "flower"))).toEqual(["shoot2"]);
    });
    it("not when the robot stays on one half, or waits for it", () => {
      expect(asks(beside(2500))).toEqual([]);
      const p = beside(900), java = exportOpMode(after(p, "shoot2", custom(p, "drive1", "look1")));
      expect(line(java, "shoot2.setTarget")).toContain("TARGET_POINT_2");
    });
    it("a drive that is over in the sim, but could still be where it starts: asks", () => {
      let [p] = add(newProject("T"), "drive", to(800, 900));
      [p] = add(p, "wait", { ms: 5000 });
      [p] = add(after(p, "wait1", { mode: "withPrev" }), "shoot");
      expect(asks(p)).toEqual(["shoot1"]);
    });
    it("a drive beside the one it waits for can lead back to where it starts", () => {
      const p: Project = { ...newProject("T"), start: { x: 800, y: 1000, deg: 0 } }, [one] = add(p, "drive", to(3000, 1900));
      const [two] = add(one, "drive", to(800, 2600)), [q] = add(after(two, "drive2", { mode: "none" }), "shoot");
      expect(asks(q)).toEqual(["shoot1"]);
      expect(asks({ ...q, start: { x: 800, y: 2000, deg: 0 } })).toEqual([]);
      expect(asks(after(q, "drive2", { mode: "prev" }))).toEqual([]);
    });
    it("a path over the other half and back counts, one before the drives it waits for doesn't", () => {
      let p = beside(2500);
      const via = updateStep(p, id(p, "drive1"), s => ({ ...s, params: { ...s.params, waypoints: [...to(800, 900).waypoints, ...to(800, 2500).waypoints] } }) as Step);
      expect(asks(via)).toEqual(["shoot2"]);
      [p] = add(via, "drive", to(900, 2600));
      p = after(p, "drive2", custom(p, "drive1", "shoot2"));
      [p] = add(p, "shoot");
      expect(asks(p)).toEqual(["shoot2"]);
    });
    it("two drives before it that don't wait for each other: asks only if they end on different halves", () => {
      const two = (y: number) => {
        let [p] = add(newProject("T"), "drive", to(800, 2500));
        [p] = add(p, "drive", to(700, y));
        p = after(p, "drive2", { mode: "withPrev" });
        [p] = add(p, "shoot");
        return after(p, "shoot1", custom(p, "drive1", "drive2"));
      };
      expect(asks(two(900))).toEqual(["shoot1"]);
      expect(asks(two(2600))).toEqual([]);
    });
    it("waiting for a group, or for an intake until a drive ends, is waiting for the drive in it", () => {
      let [p, group] = add(newProject("T"), "section");
      [p] = add(p, "drive", to(800, 900), group);
      [p] = add(p, "shoot");
      expect(asks(p)).toEqual([]);
      let q = beside(900);
      [q] = add(q, "intake", { timeMs: undefined, stopAfter: id(q, "drive1") });
      q = after(after(q, "intake1", { mode: "none" }), "shoot2", { mode: "custom", ids: [id(q, "intake1")] });
      expect(asks({ ...q, steps: [...q.steps.filter(s => s.name !== "shoot2"), q.steps.find(s => s.name === "shoot2")!] })).toEqual([]);
    });
    it("a step in a loop, or waiting for one, never runs, so it says nothing", () => {
      let [p] = add(newProject("T"), "section");
      const group = id(p, "section1");
      [p] = add(p, "drive", to(800, 900), group);
      [p] = add(p, "wait", {}, group);
      [p] = add(p, "shoot");
      expect(line(exportOpMode(p), "shoot1.setTarget")).toContain("TARGET_POINT_2");
      expect(line(exportOpMode(after(p, "drive1", custom(p, "wait1"))), "shoot1.setTarget")).toContain("TARGET_POINT_1"); // still at the start
    });
    /** drive1 to the other half; an intake after it that another step may stop before it starts; a shot after the intake. */
    const stopped = (stopper: "wait" | "pivot", timeMs?: number, order: { intake?: string; stopper?: string } = { intake: "drive1" }, p = newProject("T"), owner: string | null = null, side: "a" | "b" | null = null) => {
      [p] = add(p, "drive", to(800, 900), owner, side);
      [p] = add(p, stopper, stopper === "wait" ? { ms: 600 } : {}, owner, side);
      p = after(p, `${stopper}1`, order.stopper ? custom(p, order.stopper) : { mode: "none" });
      const s = { ...newStep(p, "intake"), after: order.intake ? custom(p, order.intake) : { mode: "none" }, params: { side: "front", timeMs, stopAfter: id(p, `${stopper}1`) } } as Step;
      return add(insertStep(p, owner, side, 999, s), "shoot", {}, owner, side)[0];
    };
    it("an intake stopped before it starts says nothing of the drive it waits for", () => {
      expect(asks(stopped("wait"))).toEqual(["shoot1"]);
      expect(asks(stopped("pivot", 300))).toEqual(["shoot1"]);
      const stopLate = { stopper: "drive1" };
      expect(asks(stopped("wait", 300, stopLate))).toEqual(["shoot1"]); // it can end by its time first
      expect(asks(stopped("wait", undefined, stopLate))).toEqual([]);
    });
    it("nor does it in a group or a nested branch, or for a shot after those", () => {
      const [g, group] = add(newProject("T"), "section"), [h, outer] = add(newProject("T"), "pickByHive"), [n, inner] = add(h, "pickByHive", {}, outer, "b");
      expect(asks(stopped("pivot", 300, undefined, g, group))).toEqual(["shoot1"]);
      expect(asks(stopped("wait", undefined, undefined, n, inner, "a"))).toEqual(["shoot1"]);
      expect(asks(add(stopped("wait", undefined, undefined, g, group), "shoot")[0])).toEqual(["shoot1"]); // the group is over only when the drive is
    });
    it("a side that only some timing takes counts, with the other side empty", () => {
      let p: Project = { ...newProject("T"), start: { x: 1500, y: 2500, deg: 0 } };
      p = { ...p, robot: { ...p.robot, tipThreshold: 4 } };
      [p] = add(p, "shoot", { target: "A" });
      [p] = add(p, "look");
      p = after(p, "look1", { mode: "withPrev" });
      let hive: string, side: string;
      [p, hive] = add(p, "pickByHive");
      p = after(p, "pickByHive1", custom(p, "shoot1", "look1"));
      [p] = add(p, "drive", to(800, 900), hive, "a");
      expect(asks(add(p, "shoot")[0])).toEqual(["shoot2"]);

      let [q] = add(newProject("T"), "drive", to(800, 2500));
      [q] = add(q, "wait", { ms: 3000 });
      [q] = add(after(q, "wait1", { mode: "none" }), "drive", to(700, 900));
      [q, side] = add(q, "pickBySide");
      q = after(q, "pickBySide1", custom(q, "drive1", "drive2"));
      [q] = add(q, "drive", to(700, 1000), side, "a");
      expect(asks(add(q, "shoot")[0])).toEqual(["shoot1"]);
    });
    it("a run that is out of time before the shot counts", () => {
      let [p] = add(newProject("T"), "shoot", { target: "A" }), hive: string;
      [p] = add(p, "look");
      [p] = add(p, "wait", { ms: 20000 });
      [p, hive] = add(p, "pickByHive");
      [p] = add(p, "wait", { ms: 100 }, hive, "a");
      [p] = add(p, "drive", to(800, 900), hive, "b");
      [p] = add(p, "wait", { ms: 4300 }, hive, "b");
      expect(asks(add(p, "shoot")[0])).toEqual(["shoot2"]);
    });
    it("a drive on the other side of the branch the shot is on doesn't count", () => {
      let [p, hive] = add(newProject("T"), "pickByHive");
      [p] = add(p, "drive", to(800, 900), hive, "a");
      [p] = add(p, "shoot", {}, hive, "b");
      expect(asks(p)).toEqual([]);
    });
  });
  it("a drive that force park always cuts short gets the default limit; one uncut run is enough for a real one", () => {
    let p = newProject("T");
    [p] = add(p, "wait", { ms: 27200 });
    [p] = add(p, "drive", to(700, 900));
    expect(line(exportOpMode(p), "drive1.setMaxTime")).toBe("drive1.setMaxTimeOutMS(15000); // always cut short by force park in the sim");
    expect(unchecked(p, outcomes(p))).toMatchObject({ unreached: [], cut: [{ name: "drive1" }] });
    const free = outcomes({ ...p, forceParkMsLeft: 0 })[0]!, { start, end } = free.sim.spans.get(id(p, "drive1"))!;
    expect(limitOf([...outcomes(p), free], id(p, "drive1"))).toEqual({ ms: driveTimeoutMs(end! - start), from: free });
  });
  it("shots after a tip count on nothing missing, unless there is a HIVE branch", () => {
    const [p] = add(tipOnce(), "flower"), [more] = add(p, "shoot"), says = (q: Project, section?: string) => unchecked(q, outcomes(q), section).misses;
    expect([says(p), says(more), says(add(more, "pickByHive")[0])]).toEqual([false, true, false]);
    const [grouped, group] = add(more, "section");
    expect(says(grouped, group)).toBe(false);
  });
  it("only the section's own shots matter to its Java", () => {
    let [p, group] = add(joined(800), "section");
    [p] = add(p, "wait", {}, group);
    expect(undecided(p)).toHaveLength(1);
    expect(exportSection(p, group).method).toContain("buildSection1");
  });
  it("a section names no poses: the file it goes into can have others by those names", () => {
    const group = { ...newStep(newProject("T"), "section"), children: [...tipOnce().steps, ...flowerTrip().steps.slice(-2).map(s => ({ ...s, id: `${s.id}b`, name: `${s.name}b` }))] } as Step;
    const p = insertStep(newProject("T"), null, null, 0, group), { method, callLines } = exportSection(p, group.id);
    expect(exportOpMode(p)).toContain("addPosition(GARDEN_POS)");
    expect(method).toContain("drive1.addPosition(259.12, 3401.89, 0);");
    expect(method).toContain("setPlanStartPosition(new Position(787, 3417.5, Math.toRadians(0)));");
    expect(method + callLines).not.toMatch(/\b[A-Z][A-Z\d]*_(POS|POSITION)\b/);
  });
  it("a side chosen for viewing changes nothing", () => {
    for (const make of [bothSides, branchInBranch, nested]) {
      const p = make(), java = exportOpMode(p);
      walk(p.steps, s => { if (s.kind === "pickByHive" || s.kind === "pickBySide") for (const side of ["a", "b"] as const) expect(exportOpMode(chooseSide(p, s.id, side))).toBe(java); });
    }
  });
  it("over random autos: a Cell that needs no question is the one every run aims at, however long steps take", () => {
    const seen = { A: 0, B: 0, asked: 0 };
    for (let seed = 1; seed <= 300; seed++) {
      const rand = seeded(seed), p = tangledAuto(rand), cells = new Map<string, "A" | "B">();
      walk(p.steps, s => { if (s.kind !== "shoot") return; const cell = cellOf(aimsOf(p, s)); if (cell) cells.set(s.id, cell); else seen.asked++; });
      for (let run = 0; cells.size && run < 12; run++) {
        for (const [shot, cell] of randomRun(p, rand)) if (cells.has(shot)) { seen[cell]++; expect(cell, `seed ${seed}, run ${run}: ${shot}`).toBe(cells.get(shot)); }
      }
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(50);
  });
  it("an ordinary auto, each step after the last, never gets a question", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const p = ordinaryAuto(seeded(seed)), { aims } = simulate({ ...p, forceParkMsLeft: 0 });
      walk(p.steps, s => { if (s.kind === "shoot") { const cell = cellOf(aimsOf(p, s)); expect(cell, `seed ${seed}: ${s.name}`).toBe(aims.get(s.id) ?? cell ?? "a Cell"); } });
    }
  });
});
