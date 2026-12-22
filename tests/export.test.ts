import { errorHeader, exportOpMode, exportSection, num, posExpr } from "../src/export/java";
import { insertStep, newProject, newStep, updateStep, walk } from "../src/model/project";
import type { Project, Step } from "../src/model/types";
import { DEFAULT_POSES } from "../src/field/field";
import { branchAfterTip, flowerTrip, nested, tipOnce } from "./fixtures/projects";
import { simulate } from "../src/sim/simulate";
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
    expect(exportOpMode(p, sim)).toContain(`${d.name}.setMaxTimeOutMS(1000);`);

    const q = nested(), qs = simulate(q);
    let id = ""; walk(q.steps, s => { if (s.name === "tripDrive") id = s.id; });
    const sp = qs.spans.get(id)!, want = Math.max(1000, Math.ceil((sp.end! - sp.start) * 1.5 / 100) * 100);
    expect(want).toBeGreaterThan(1000);
    expect(exportOpMode(q, qs)).toContain(`tripDrive.setMaxTimeOutMS(${want});`);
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
