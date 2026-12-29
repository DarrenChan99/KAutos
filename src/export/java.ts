import type { NamedPose, Pose, Project, Step, Waypoint } from "../model/types";
import { findCycles, resolveDeps, parkedIn } from "../model/deps";
import { findStep, LOOK_TIMEOUT_MS, posesOf, walk } from "../model/project";
import { DEFAULT_ROBOT } from "../field/robot";
import { outcomes, PLAN, sameCause, type Outcome } from "../sim/outcomes";
import { DEFAULT_INTAKE_POSE, facesFlower, viaPose } from "../sim/build";
import { isShaped, planPath } from "../sim/pursuit";
import { lowerFirst, whenText } from "../sim/words";
import { cap, num, posExpr, samePose } from "./fmt";
import { classHead, classTail, CURVE_IMPORTS, FLOWER_PICKUP, FLOWER_PUSH_FORWARD, imports, initMethods, runOpModeHead, runOpModeTail, TEMPLATE_IDENTIFIERS } from "./template";
import { aimsOf, cellOf } from "./aim";
import { limitOf, startOf } from "./values";

export { num, posExpr } from "./fmt";

const IND = "        ";

interface Ctx { p: Project; list: Outcome[]; poses: NamedPose[]; builders: string[]; pickBySide: boolean; followPath: boolean; curves: boolean; declared: Set<string> }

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
  return { p, list, poses, builders: [], pickBySide: false, followPath: false, curves: false, declared: new Set(TEMPLATE_IDENTIFIERS) };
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

/**
 * The setPath of a drive with curves or headings of its own. It starts from the robot's pose at that moment, so it fits wherever the auto has got to.
 * The follower's y and headings run the other way from ours: KalipsoFrame turns points over, and a heading changes its sign.
 */
function pathLines(ctx: Ctx, v: string, points: Waypoint[]): string[] {
  const names = new Set<string>();
  walk(ctx.p.steps, s => { names.add(s.name); });
  const free = (name: string) => names.has(name) ? `${name}_` : name; // no lambda may reuse the name of a step's variable, and no step has a _
  const tagged = (w: Waypoint) => ctx.poses.some(n => n.name === w.pose && samePose(n, w));
  const pose = (w: Waypoint) => tagged(w) ? `KalipsoFrame.toPedro(${w.pose})` : `KalipsoFrame.toPedro(${num(w.x)}, ${num(w.y)}, Math.toRadians(${num(w.deg)}))`;
  const point = (w: { x: number; y: number }) => `KalipsoFrame.toPedro(${num(w.x)}, ${num(w.y)}, 0).position()`;
  const heading = (w: Waypoint) => {
    const to = tagged(w) ? `${pose(w)}.heading` : `Math.toRadians(${num(-w.deg)})`;
    return w.heading === "tangent" ? "Heading.tangent()" : w.heading === "reverse" ? "Heading.tangent().plus(Math.PI)"
      : w.heading === "constant" ? `(${["part", "from", "onPath"].map(free).join(", ")}) -> ${to}` : `Heading.linearTo(${to})`;
  };
  const calls: string[][] = [];
  for (let i = 0; i < points.length; i++) {
    const w = points[i]!;
    if (isShaped(w)) {
      const bends = w.curve ? w.bends ?? [] : [];
      calls.push([`.${w.curve ?? "line"}To(${heading(w)}`, ...bends.map(point), tagged(w) ? `${pose(w)}.position()` : point(w)]);
    } else if (i > 0 && !isShaped(points[i - 1]!)) calls.at(-1)!.push(pose(w)); // rounds the corner, as addPoint does
    else calls.push([".waypoints(DriveConstants.FOLLOWER.lookahead", pose(w)]);
  }
  const at = free("robot"), lines = calls.flatMap(c => c.map((x, i) => `${i ? "                " : "        "}${x}${i < c.length - 1 ? "," : ")"}`));
  return [`${v}.setPath(${at} -> Path.from(${at})`, ...lines.slice(0, -1), `${lines.at(-1)});`];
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
        const curves = q.waypoints.some(isShaped);
        ctx.followPath = true;
        ctx.curves ||= curves;
        return { end: curves ? planPath(start, q.waypoints).at(-1)!.at(-1)! : q.waypoints.at(-1)!, lines: [
          `FollowPathAction ${v} = new FollowPathAction(follower);`,
          named,
          ...curves ? pathLines(ctx, v, q.waypoints) : q.waypoints.map(w => ctx.poses.some(n => n.name === w.pose && samePose(n, w))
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
        if (!ctx.builders.includes(FLOWER_PICKUP)) { declare(ctx, "newFlowerPickup"); declare(ctx, "newFlowerPushIn"); ctx.builders.push(FLOWER_PICKUP); }
        const front = facesFlower(ctx.p, s);
        if (front && !ctx.builders.includes(FLOWER_PUSH_FORWARD)) { declare(ctx, "newFlowerPushInForward"); ctx.builders.push(FLOWER_PUSH_FORWARD); }
        return { lines: [`KActionSet ${v} = newFlowerPickup(${posExpr(viaPose(s), ctx.poses)}, ${pose}, ${num(q.intakeTimeMs)}, ${q.flowerSideOnly}, newFlowerPushIn${front ? "Forward" : ""}());`, named] };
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
    const during = parkedIn(list, s, deps), waits = deps.get(s.id)!.map(id => name(id) + (during.some(f => f.id === id) ? "Parked" : ""));
    const r = stepLines(ctx, s, waits, cyc.has(s.id), top, set, lastEnd);
    if (list.some(x => parkedIn(list, x, deps).includes(s as never))) { // a look waits for the push into this Flower, so it gets a name
      const v = `${s.name}Parked`;
      declare(ctx, v);
      r.lines = [`MoveStraightPIDAction ${v} = newFlowerPushIn();`, ...r.lines.map(l => l.replace("newFlowerPushIn());", `${v});`))];
    }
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
    + imports(ctx.pickBySide, ctx.followPath, ctx.curves)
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

/** Only the lines that make one drive, to paste into any OpMode with a `follower`. It names no poses, as with a section. */
export function exportDrive(p: Project, id: string, list: Outcome[]): string {
  const step = findStep(p, id)?.step;
  if (step?.kind !== "drive") throw new Error(`No drive ${id}`);
  const ctx = context(p, list, []), { lines } = stepBody(ctx, step, null);
  const uses = ctx.curves ? CURVE_IMPORTS : "";
  return [...(uses ? ["// Imports it needs:", ...uses.trimEnd().split("\n").map(l => `// ${l}`)] : []), ...lines].join("\n") + "\n";
}
