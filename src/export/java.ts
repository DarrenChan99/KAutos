import type { NamedPose, Pose, Project, Step } from "../model/types";
import { findCycles, resolveDeps } from "../model/deps";
import { findStep, LOOK_TIMEOUT_MS, posesOf } from "../model/project";
import { DEFAULT_ROBOT } from "../field/robot";
import { outcomes, PLAN, sameCause, type Outcome } from "../sim/outcomes";
import { DEFAULT_INTAKE_POSE, viaPose } from "../sim/build";
import { lowerFirst, whenText } from "../sim/words";
import { cap, num, posExpr, samePose } from "./fmt";
import { classHead, classTail, FLOWER_PICKUP, imports, initMethods, runOpModeHead, runOpModeTail, TEMPLATE_IDENTIFIERS } from "./template";
import { aimsOf, cellOf } from "./aim";
import { limitOf, startOf } from "./values";

export { num, posExpr } from "./fmt";

const IND = "        ";

interface Ctx { p: Project; list: Outcome[]; poses: NamedPose[]; builders: string[]; pickBySide: boolean; followPath: boolean; declared: Set<string> }

/** Record a Java identifier; two declarations of one name (or a builder method twice) would not compile. */
function declare(ctx: Ctx, id: string): void {
  if (ctx.declared.has(id)) throw new Error(`KAutos export: duplicate Java identifier "${id}"; rename the step that uses it`);
  ctx.declared.add(id);
}

export function errorHeader(n: number): string {
  return `// KAutos: ${n} errors, see checks before running`;
}

/** `poses`: the ones the text can name. */
function context(p: Project, list: Outcome[], poses: NamedPose[]): Ctx {
  if (p.unplaced) throw new Error("KAutos export: The robot isn't on the field yet. Choose where it starts first");
  return { p, list, poses, builders: [], pickBySide: false, followPath: false, declared: new Set(TEMPLATE_IDENTIFIERS) };
}

/** Every step list in the project: the top level, section children and branch lists. */
function allLists(steps: Step[], out: Step[][] = []): Step[][] {
  out.push(steps);
  for (const s of steps) {
    if (s.kind === "section") allLists(s.children, out);
    else if (s.kind === "pickByHive" || s.kind === "pickBySide") { allLists(s.branches.a, out); allLists(s.branches.b, out); }
  }
  return out;
}

const branchNames = (s: Step): [string, string] => (s.kind === "pickBySide" ? ["Low", "High"] : ["Up", "Down"]);

/** Says which run a value is from, unless it is the plan. */
const source = (ctx: Ctx, what: string, { cause }: Outcome): string =>
  sameCause(cause, PLAN) ? "" : ` // ${what} ${lowerFirst(whenText(ctx.p, cause))}`;

/** Where a drive or flower path plans from: the user's planStart, else a run that gets to it, else the previous drive's end. */
function planStart(ctx: Ctx, s: Step & { params: { planStart?: Pose } }, lastEnd: Pose | null): { start: Pose; note: string } {
  if (s.params.planStart) return { start: s.params.planStart, note: "" };
  const found = startOf(ctx.list, s.id);
  return found ? { start: found.pose, note: source(ctx, "plan start", found.from) } : { start: lastEnd ?? ctx.p.start, note: " // plan start not simulated" };
}

/** `new` through the setters for one step (not deps, not addAction). Returns the lines and the drive end, if any. */
function stepBody(ctx: Ctx, s: Step, lastEnd: Pose | null): { lines: string[]; end?: Pose | null } {
  const v = s.name, named = `${v}.setName("${v}");`;
  declare(ctx, v);
  switch (s.kind) {
    case "drive": {
      // On the robot it would never plan a path, and only a planned one can time out, so it would never end.
      if (!s.params.waypoints.length) throw new Error(`KAutos export: "${v}" has no path. Draw its path or delete it`);
      const q = s.params, { start, note } = planStart(ctx, s, lastEnd), limit = limitOf(ctx.list, s.id);
      const timeout = q.timeoutMs !== undefined ? `${num(q.timeoutMs)});`
        : limit ? `${limit.ms});${source(ctx, "longest", limit.from)}` : `15000); // ${startOf(ctx.list, s.id) ? "always cut short by force park" : "not reached"} in the sim`;
      if (q.follower === "followPath") {
        ctx.followPath = true;
        return { end: q.waypoints.at(-1)!, lines: [
          `FollowPathAction ${v} = new FollowPathAction(pathDrive);`,
          named,
          ...q.waypoints.map(w => ctx.poses.some(n => n.name === w.pose && samePose(n, w))
            ? `${v}.addPoint(${w.pose}.getX(), ${w.pose}.getY(), Math.toDegrees(${w.pose}.getTheta()));`
            : `${v}.addPoint(${num(w.x)}, ${num(w.y)}, ${num(w.deg)});`),
          `${v}.setTimeoutMs(${timeout}`,
        ] };
      }
      const lines = [
        `IPurePursuitAction ${v} = new ${q.follower === "legacy" ? "PurePursuitAction" : "AdaptivePurePursuitAction"}(driveTrain);`,
        named,
        `${v}.setPlanStartPosition(${posExpr(start, ctx.poses)});${note}`,
        ...q.waypoints.map(w => ctx.poses.some(n => n.name === w.pose && samePose(n, w)) // a stale tag loses to the coordinates
          ? `${v}.addPosition(${w.pose});`
          : `${v}.addPosition(${num(w.x)}, ${num(w.y)}, ${num(w.deg)});`),
        `${v}.setMaxTimeOutMS(${timeout}`,
        `${v}.setFinalSearchRadiusMM(${num(q.finalRadiusMm)});`,
        `${v}.setFinalAngleLockingThresholdDeg(${num(q.angleLockDeg)});`,
      ];
      return { lines, end: q.waypoints.at(-1) ?? start };
    }
    case "shoot": {
      const q = s.params, lines = [`ShootAllAction ${v} = new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign);`, named];
      if (q.target === "auto") {
        const cell = cellOf(aimsOf(ctx.p, s));
        if (!cell) throw new Error(`KAutos export: ${v} needs a Cell`);
        lines.push(`${v}.setTargetPoint(ShooterConfig.TARGET_POINT_${cell === "B" ? 2 : 1}); // auto target`);
      } else lines.push(`${v}.setTargetPoint(ShooterConfig.TARGET_POINT_${q.target === "A" ? 1 : 2});`);
      if (q.readyTimeoutMs !== undefined) lines.push(`${v}.setShooterReadyTimeoutMs(${num(q.readyTimeoutMs)});`);
      const feed = q.shootTimeMs ?? ctx.p.robot.shotFeedMs;
      if (feed !== DEFAULT_ROBOT.shotFeedMs) lines.push(`${v}.setShootTimeMs(${num(feed)});`); // IntakeConfig.shootTimeMS unless set
      return { lines };
    }
    case "intake": {
      const q = s.params, side = q.side === "both" ? "intake" : `intake.getModule(IntakeSide.${q.side.toUpperCase()})`;
      const ms = q.timeMs !== undefined ? num(q.timeMs) : "1_000_000";
      return { lines: [`IntakeFullAction ${v} = new IntakeFullAction(stopper, ${side}, ${ms}, IntakeConfig.intakePower);`, named] };
    }
    case "flower": {
      const q = s.params, { start, note } = planStart(ctx, s, lastEnd);
      const pose = posExpr(q.intakePose ?? DEFAULT_INTAKE_POSE[q.flower], ctx.poses);
      if (q.follower) {
        ctx.followPath = true;
        if (!ctx.builders.includes(FLOWER_PICKUP)) { declare(ctx, "newFlowerPickup"); ctx.builders.push(FLOWER_PICKUP); }
        return { lines: [`KActionSet ${v} = newFlowerPickup(${posExpr(viaPose(s), ctx.poses)}, ${pose}, ${num(q.intakeTimeMs)}, ${q.flowerSideOnly});`, named] };
      }
      return { lines: [
        `FullFlowerAction ${v} = new FullFlowerAction(stopper, intake, ${num(q.intakeTimeMs)}, IntakeConfig.intakePower, flowerMech, driveTrain, ${pose}, ${q.flowerSideOnly});`,
        named,
        `${v}.getGoToFlower().setPlanStartPosition(${posExpr(start, ctx.poses)});${note}`,
      ] };
    }
    case "pivot": {
      const cls = s.params.pos === "down" ? "IntakeModuleLower" : "IntakeModuleRaise";
      return { lines: [`${cls} ${v} = new ${cls}(intake.getModule(IntakeSide.${s.params.side.toUpperCase()}));`, named] };
    }
    case "wait": return { lines: [`WaitAction ${v} = new WaitAction(${num(s.params.ms)});`, named] };
    case "look": {
      const { cell, timeoutMs = LOOK_TIMEOUT_MS } = s.params;
      return { lines: [`CheckHiveStateAction ${v} = CheckHiveStateAction.untilKnown(Cell.${cell}, ${num(timeoutMs)}).setKnownEndsOnTip(false);`, named] };
    }
    case "arm": {
      const q = s.params, waits = q.waitBeforeMs !== undefined || q.waitAfterMs !== undefined
        ? `, ${num(q.waitBeforeMs ?? 0)}, ${num(q.waitAfterMs ?? 0)}` : "";
      return { lines: [`KServoAutoAction ${v} = new KServoAutoAction(flowerMech.getServo(), FlowerMech.${q.pos}_POS${waits});`, named] };
    }
    case "section": {
      declare(ctx, `build${cap(v)}`);
      const slot = ctx.builders.push("") - 1;
      const { lines, end } = listLines(ctx, s.children, v, false, lastEnd);
      ctx.builders[slot] = builder(`build${cap(v)}`, v, lines, s.params.description);
      return { lines: [`KActionSet ${v} = build${cap(v)}();`], end };
    }
    case "pickByHive":
    case "pickBySide": {
      // Both branches plan from where the robot is before the pick; afterwards, assume branch a's end.
      const [a, b] = (["a", "b"] as const).map((k, i) => {
        const set = v + branchNames(s)[i];
        declare(ctx, set);
        declare(ctx, `build${cap(set)}`);
        const slot = ctx.builders.push("") - 1;
        const r = listLines(ctx, s.branches[k], set, false, lastEnd);
        ctx.builders[slot] = builder(`build${cap(set)}`, set, r.lines);
        return { call: `build${cap(set)}()`, end: r.end };
      }) as [{ call: string; end: Pose | null }, { call: string; end: Pose | null }];
      if (s.kind === "pickBySide") ctx.pickBySide = true;
      const ctor = s.kind === "pickByHive"
        ? `PickByHiveAction ${v} = new PickByHiveAction(Cell.${s.params.cell}, ${a.call}, ${b.call});`
        : `PickBySideAction ${v} = new PickBySideAction(${a.call}, ${b.call});`;
      return { lines: [ctor, named], end: a.end };
    }
  }
}

/** All lines for one step: body, deps (or a disable for cycle members), addAction. */
function stepLines(ctx: Ctx, s: Step, deps: string[], cyclic: boolean, top: boolean, set: string, lastEnd: Pose | null) {
  const { lines, end } = stepBody(ctx, s, lastEnd), v = s.name;
  if (cyclic) lines.push(`${v}.setDisabled(true); // dependency cycle: never runs`);
  else if (deps.length) lines.push(`${v}.setDependentActions(${deps.join(", ")});`);
  else if (top) lines.push(`${v}.setDependentActions(delayBeforeStart);`);
  else if (s.kind === "section") lines.push(`// ${v} starts with ${set}`);
  lines.push(`${set}.addAction(${v});`);
  return { lines, end };
}

/**
 * One list in a stable dependency order: list order, except that a step waits until everything it names is declared
 * (Java can't reference a variable before its declaration). Cycle members are declared without deps and disabled.
 */
function listLines(ctx: Ctx, list: Step[], set: string, top: boolean, lastEnd: Pose | null): { lines: string[]; end: Pose | null } {
  const deps = resolveDeps(list), cyc = findCycles(list), byId = new Map(list.map(s => [s.id, s]));
  const name = (id: string) => byId.get(id)!.name;
  const declared = new Set<string>(), out: string[] = [];
  const stops = list.filter(s => s.kind === "intake" && s.params.stopAfter && byId.has(s.params.stopAfter)) as Extract<Step, { kind: "intake" }>[];
  const pending = [...list];
  while (pending.length) {
    const i = pending.findIndex(s => cyc.has(s.id) || deps.get(s.id)!.every(d => declared.has(d)));
    const s = pending.splice(i, 1)[0]!;
    const r = stepLines(ctx, s, deps.get(s.id)!.map(name), cyc.has(s.id), top, set, lastEnd);
    if (r.end) lastEnd = r.end;
    out.push(...(out.length ? [""] : []), ...r.lines);
    declared.add(s.id);
    for (const st of stops.filter(x => declared.has(x.id) && declared.has(x.params.stopAfter!) && !declared.has(`${x.id}:stop`))) {
      const v = `${st.name}Stop`;
      declare(ctx, v);
      out.push("", `IntakeStop ${v} = new IntakeStop(${st.name});`, `${v}.setName("${v}");`,
        `${v}.setDependentActions(${name(st.params.stopAfter!)});`, `${set}.addAction(${v});`);
      declared.add(`${st.id}:stop`);
    }
  }
  return { lines: out, end: lastEnd };
}

function builder(method: string, set: string, lines: string[], description?: string): string {
  return [
    ...(description ? [`    /** ${description.replace(/\\/g, "\\\\").replace(/\*\//g, "*\\/")} */`] : []),
    `    private KActionSet ${method}() {`,
    `${IND}KActionSet ${set} = new KActionSet();`,
    `${IND}${set}.setName("${set}");`,
    ...(lines.length ? [""] : []),
    ...lines.map(l => (l ? IND + l : l)),
    `${IND}return ${set};`,
    "    }",
  ].join("\n");
}

/** `list`: every way the auto can go. A shot at the auto target that has no one Cell is an error; `undecided` finds those first. */
export function exportOpMode(p: Project, list: Outcome[] = outcomes(p)): string {
  const ctx = context(p, list, posesOf(p));
  const body = listLines(ctx, p.steps, "auto", true, null).lines.map(l => (l ? IND + l : l)).join("\n");
  const builders = ctx.builders.map(b => `\n${b}\n`).join("");
  const used = ctx.poses.slice(2).filter(q => new RegExp(`\\b${q.name}\\b`).test(body + builders));
  const field = (q: Pose) => `new Position(${num(q.x)}, ${num(q.y)}, Math.toRadians(${num(q.deg)}));`;
  const poseFields = [
    `    public static final Position ROBOT_START_POS = ${field(p.start)}`,
    `    static final Position PARK_POSITION = ${field(p.park)}`,
    ...used.map(q => `    static final Position ${q.name} = ${field(q)}`),
  ].join("\n");
  const errors = allLists(p.steps).reduce((n, l) => n + findCycles(l).size, 0);
  return (errors ? errorHeader(errors) + "\n" : "")
    + imports(ctx.pickBySide, ctx.followPath)
    + classHead(p.name, num(p.forceParkMsLeft), poseFields, ctx.followPath)
    + initMethods(p.alliance, ctx.followPath)
    + runOpModeHead(num(p.startDelayMs))
    + "\n" + body + "\n"
    + runOpModeTail(p.name, String(Math.round(p.startDelayMs)))
    + builders
    + classTail(p.name);
}

/** The builder method(s) for one section, and the 3 lines that call it from its parent list. It names no poses: the file it is pasted into can have others by those names. */
export function exportSection(p: Project, sectionId: string, list: Outcome[] = outcomes(p)): { method: string; callLines: string } {
  const hit = findStep(p, sectionId);
  if (!hit || hit.step.kind !== "section") throw new Error(`No section ${sectionId}`);
  const ctx = context(p, list, []), par = hit.parent;
  const set = !par ? "auto"
    : par.kind === "section" ? par.name
    : par.name + branchNames(par)["branches" in par && hit.list === par.branches.a ? 0 : 1]; // in a branch builder
  const deps = resolveDeps(hit.list).get(sectionId)!.map(id => hit.list.find(s => s.id === id)!.name);
  const { lines } = stepLines(ctx, hit.step, deps, findCycles(hit.list).has(sectionId), !par, set, null);
  return { method: ctx.builders.join("\n\n"), callLines: lines.map(l => IND + l).join("\n") };
}
