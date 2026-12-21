import { errorHeader, exportOpMode, exportSection, num, posExpr } from "../src/export/java";
import { insertStep, newProject, newStep, walk } from "../src/model/project";
import type { Project } from "../src/model/types";
import { DEFAULT_POSES } from "../src/field/field";
import { branchAfterTip, tipOnce } from "./fixtures/projects";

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

  it("branches are passed, not added", () => {
    const p = branchAfterTip(), java = exportOpMode(p), pick = cap(nameOf(p, "pickByHive"));
    expect(java).toContain(`new PickByHiveAction(Cell.A, build${pick}Up(), build${pick}Down())`);
    expect(java).not.toContain("auto.addAction(upWait)");
    expect(methodBody(java, `build${pick}Up`)).toContain(".addAction(upWait)");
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
