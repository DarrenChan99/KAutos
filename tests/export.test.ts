import { errorHeader, exportOpMode, exportSection, num, posExpr } from "../src/export/java";
import { insertStep, newProject, newStep, updateStep, walk } from "../src/model/project";
import type { Branching, Project, Step } from "../src/model/types";
import { DEFAULT_POSES } from "../src/field/field";
import { branchAfterTip, branchInBranch, bothSides, flowerTrip, nested, tipOnce } from "./fixtures/projects";
import { randomAuto, seeded } from "./fixtures/brute";
import { simulate } from "../src/sim/simulate";
import { outcomes, type Outcome } from "../src/sim/outcomes";
import { defaulted, startOf, undecided } from "../src/export/values";
import { against, chooseSide } from "../src/ui/branch";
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
    expect(exportOpMode(p)).toContain("shoot1.setTargetPoint(ShooterConfig.TARGET_POINT_2); // auto target, resolved from the sim");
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
  it("a step the plan skips gets its start, time and Cell from the simplest run that reaches it, and says which", () => {
    const p = bothSides(), java = exportOpMode(p), miss = outcomes(p)[1]!.sim, { x, y, deg } = miss.driveStarts.get(id(p, "drive6"))!;
    expect(line(java, "drive6.setPlanStart")).toBe(`drive6.setPlanStartPosition(new Position(${num(x)}, ${num(y)}, Math.toRadians(${num(deg)}))); // plan start when shoot2 misses 1 ball`);
    expect(line(java, "drive6.setMaxTime")).toMatch(/^drive6\.setMaxTimeOutMS\(1\d00\); \/\/ longest when shoot2 misses 1 ball$/);
    expect(line(java, "shoot6.setTarget")).toBe("shoot6.setTargetPoint(ShooterConfig.TARGET_POINT_2); // auto target when shoot2 misses 1 ball");
    expect(line(java, "shoot4.setTarget")).toBe("shoot4.setTargetPoint(ShooterConfig.TARGET_POINT_2); // auto target, resolved from the sim");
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
  it("a shot that would aim at different Cells must be given one", () => {
    const p = joined(800), shot = id(p, "shoot3"), [q, ...more] = undecided(p, outcomes(p));
    expect(more).toEqual([]);
    expect([q!.step.id, q!.aims.map(a => [a.cell, a.from.cause[0]])]).toEqual([shot, [["A", { kind: "asPlanned" }], ["B", { kind: "miss", stepId: id(p, "shoot2"), balls: 1 }]]]);
    expect(() => exportOpMode(p)).toThrow("KAutos export: shoot3 needs a Cell");
    const given = updateStep(p, shot, s => ({ ...s, params: { target: "B" } }) as Step);
    expect(undecided(given, outcomes(given))).toEqual([]);
    expect(line(exportOpMode(given), "shoot3.setTarget")).toBe("shoot3.setTargetPoint(ShooterConfig.TARGET_POINT_2);");
  });
  it("a run where the robot is wrong about the HIVE has no say while another is right", () => {
    let p = branchAfterTip();
    p = { ...p, robot: { ...p.robot, hiveLookMaxMm: 5000 } };
    const pick = id(p, "pickByHive1"), look = id(p, "look1");
    // Without its look the robot always goes Up: wrongly in the plan, rightly after a miss.
    p = { ...p, steps: p.steps.filter(s => s.id !== look) };
    p = updateStep(p, id(p, "shoot2"), s => ({ ...s, params: { target: "auto" } }) as Step); // before the branch, so the plan still counts
    [p] = add(p, "shoot", {}, pick, "a");
    const wrong = outcomes(p)[0]!.sim;
    expect([wrong.picks.get(pick)!.side, wrong.picks.get(pick)!.actual]).toEqual(["a", "B"]);
    const java = exportOpMode(p);
    expect(line(java, "shoot3.setTarget")).toBe("shoot3.setTargetPoint(ShooterConfig.TARGET_POINT_1); // auto target when shoot2 misses 1 ball");
    expect(line(java, "shoot2.setTarget")).toBe("shoot2.setTargetPoint(ShooterConfig.TARGET_POINT_1); // auto target, resolved from the sim");
  });
  it("no run reaches it: a drive and a flower say so, and a shot must be given its Cell", () => {
    let p: Project = { ...tipOnce(), startDelayMs: 28000 }, shot: string;
    [p] = add(p, "flower");
    const java = exportOpMode(p);
    expect(line(java, "drive1.setPlanStart")).toBe("drive1.setPlanStartPosition(ROBOT_START_POS); // plan start not simulated");
    expect(line(java, "drive1.setMaxTime")).toBe("drive1.setMaxTimeOutMS(15000); // not reached in the sim");
    expect(defaulted(p, outcomes(p)).map(s => s.name)).toEqual(["drive1", "flower1"]);
    const set = updateStep(p, id(p, "drive1"), s => ({ ...s, params: { ...s.params, planStart: p.start, timeoutMs: 900 } }) as Step);
    expect(defaulted(set, outcomes(set)).map(s => s.name)).toEqual(["flower1"]);
    [p, shot] = add(p, "shoot");
    expect(undecided(p, outcomes(p))).toMatchObject([{ step: { id: shot }, aims: [] }]);
  });
  it("a side taken only by assumption, with the robot still on the other half, doesn't settle a Cell; a drive there does", () => {
    let [p, side] = add(newProject("T"), "pickBySide"), shot: string; // starts at high y
    [p, shot] = add(p, "shoot", {}, side, "a");
    expect(outcomes(p).find(o => o.sim.spans.has(shot))!.sim.aims.get(shot)).toBe("A"); // but at low y it would be B
    expect(undecided(p, outcomes(p))).toMatchObject([{ step: { id: shot }, aims: [] }]);
    const drive = { ...newStep(p, "drive"), params: { ...newStep(p, "drive").params, ...to(700, 1000) } } as Step, moved = insertStep(p, side, "a", 0, drive);
    expect(line(exportOpMode(moved), "shoot1.setTarget")).toBe("shoot1.setTargetPoint(ShooterConfig.TARGET_POINT_2); // auto target assuming the robot is at low y at pickBySide1");
  });
  it("only the section's own shots matter to its Java", () => {
    let [p, group] = add(joined(800), "section");
    [p] = add(p, "wait", {}, group);
    expect(undecided(p, outcomes(p))).toHaveLength(1);
    expect(exportSection(p, group).method).toContain("buildSection1");
  });
  it("a side chosen for viewing changes nothing", () => {
    for (const make of [bothSides, branchInBranch, nested]) {
      const p = make(), java = exportOpMode(p);
      walk(p.steps, s => { if (s.kind === "pickByHive" || s.kind === "pickBySide") for (const side of ["a", "b"] as const) expect(exportOpMode(chooseSide(p, s.id, side))).toBe(java); });
    }
  });
  it("aims every auto target as each run does where the robot is right about the HIVE, or asks", () => {
    let ready = 0, asked = 0, atB = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const p = randomAuto(seeded(seed)), shots: Step[] = [];
      walk(p.steps, s => { if (s.kind === "shoot") { s.params.target = "auto"; shots.push(s); } });
      const list = outcomes(p);
      if (undecided(p, list).length) { asked++; expect(() => exportOpMode(p, list)).toThrow(/needs a Cell/); continue; }
      const java = exportOpMode(p, list);
      ready++;
      for (const { sim } of list) {
        let right = true;
        walk(p.steps, s => { if (s.kind === "pickByHive" && against(p, sim, s as Branching)) right = false; });
        if (!right) continue;
        for (const e of sim.events) {
          if (e.type !== "shot") continue;
          const { name } = shots.find(s => s.id === e.stepId)!;
          expect(java, `seed ${seed}: ${name}`).toContain(`${name}.setTargetPoint(ShooterConfig.TARGET_POINT_${e.cell === "A" ? 1 : 2});`);
          if (e.cell === "B") atB++;
        }
      }
    }
    expect(Math.min(ready, asked, atB)).toBeGreaterThan(5);
  });
});
