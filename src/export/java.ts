import type { NamedPose, Pose, Project, Step, Waypoint } from "../model/types";
import { findCycles, resolveDeps, parkedIn } from "../model/deps";
import { branchNames, findStep, LOOK_TIMEOUT_MS, posesOf, walk } from "../model/project";
import { DEFAULT_ROBOT } from "../field/robot";
import { outcomes, PLAN, sameCause, type Outcome } from "../sim/outcomes";
import { DEFAULT_INTAKE_POSE, facesFlower, viaPose } from "../sim/build";
import { isShaped, planPath } from "../sim/pursuit";
import { lowerFirst, whenText } from "../sim/words";
import { cap, num, posExpr, samePose } from "./fmt";
import { classTop, CURVE_IMPORTS, fixedPart, FLOWER_PICKUP, FLOWER_PUSH_FORWARD, GO_TO, imports, OPMODE_METHODS, SPIN_UP, TEMPLATE_CONSTANTS, TEMPLATE_IDENTIFIERS, type Needs } from "./template";
import { aimsOf, cellOf } from "./aim";
import { limitOf, nextShotOf, startOf } from "./values";

export { num, posExpr } from "./fmt";

const IND = "        ";

interface Ctx { p: Project; list: Outcome[]; poses: NamedPose[]; builders: string[]; pickBySide: boolean; curves: boolean; needs: Needs; declared: Set<string>;
  consts: string[]; taken: Set<string> } // the numbers and paths at the top of the file, and the names no more of them can have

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
  return { p, list, poses, builders: [], pickBySide: false, curves: false, needs: { followPath: false, goTo: false, flower: false, flowerForward: false, spinUp: false }, declared: new Set(TEMPLATE_IDENTIFIERS),
    consts: [], taken: new Set([...TEMPLATE_CONSTANTS, ...posesOf(p).map(q => q.name)]) };
}

/** Puts a value at the top of the file, named after its step: goToFlower2 and PATH make GO_TO_FLOWER2_PATH. */
function constant(ctx: Ctx, step: string, what: string, value: string, type = "double", note = ""): string {
  let name = `${step.replace(/[A-Z]/g, c => `_${c}`).toUpperCase()}_${what}`;
  while (ctx.taken.has(name)) name += "_";
  ctx.taken.add(name);
  ctx.consts.push(`    static final ${type} ${name} = ${value};${note}`);
  return name;
}

/** A name no step's variable has: they have no _. */
function free(ctx: Ctx, name: string): string {
  let taken = false;
  walk(ctx.p.steps, s => { taken ||= s.name === name; });
  return taken ? `${name}_` : name;
}

/** The method that builds a group or a side of a branch. */
const methodOf = (name: string): string => OPMODE_METHODS.includes(name) ? `build${cap(name)}` : name;

/** Every step list in the project: the top level, section children and branch lists. */
function allLists(steps: Step[], out: Step[][] = []): Step[][] {
  out.push(steps);
  for (const s of steps) {
    if (s.kind === "section") allLists(s.children, out);
    else if (s.kind === "pickByHive" || s.kind === "pickBySide") { allLists(s.branches.a, out); allLists(s.branches.b, out); }
  }
  return out;
}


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
  const pose = (w: Waypoint) => tagged(ctx, w) ? `KalipsoFrame.toPedro(${w.pose})` : `KalipsoFrame.toPedro(${num(w.x)}, ${num(w.y)}, Math.toRadians(${num(w.deg)}))`;
  const point = (w: { x: number; y: number }) => `KalipsoFrame.toPedro(${num(w.x)}, ${num(w.y)}, 0).position()`;
  const heading = (w: Waypoint) => {
    const to = tagged(ctx, w) ? `${pose(w)}.heading` : `Math.toRadians(${num(-w.deg)})`;
    return w.heading === "tangent" ? "Heading.tangent()" : w.heading === "reverse" ? "Heading.tangent().plus(Math.PI)"
      : w.heading === "constant" ? `(${["part", "from", "onPath"].map(n => free(ctx, n)).join(", ")}) -> ${to}` : `Heading.linearTo(${to})`;
  };
  const calls: string[][] = [];
  for (let i = 0; i < points.length; i++) {
    const w = points[i]!;
    if (isShaped(w)) {
      const bends = w.curve ? w.bends ?? [] : [];
      calls.push([`.${w.curve ?? "line"}To(${heading(w)}`, ...bends.map(point), tagged(ctx, w) ? `${pose(w)}.position()` : point(w)]);
    } else if (i > 0 && !isShaped(points[i - 1]!)) calls.at(-1)!.push(pose(w)); // rounds the corner, as addPoint does
    else calls.push([".waypoints(DriveConstants.FOLLOWER.lookahead", pose(w)]);
  }
  const at = free(ctx, "robot"), lines = calls.flatMap(c => c.map((x, i) => `${i ? "                " : "        "}${x}${i < c.length - 1 ? "," : ")"}`));
  return [`${v}.setPath(${at} -> Path.from(${at})`, ...lines.slice(0, -1), `${lines.at(-1)});`];
}

/** What makes one step: its class, the action, and the lines that set it up. `end`: where a drive leaves the robot. `before`: lines it needs above it. */
interface Body { type: string; action: string; set?: string[]; end?: Pose | null; before?: string[] }

const tagged = (ctx: Ctx, w: Waypoint): boolean => ctx.poses.some(n => n.name === w.pose && samePose(n, w)); // a stale tag loses to the coordinates
const position = (ctx: Ctx, w: Waypoint): string => tagged(ctx, w) ? w.pose! : posExpr(w, []);

function timeLimit(ctx: Ctx, s: Extract<Step, { kind: "drive" }>): { ms: string; note: string } {
  const { timeoutMs } = s.params, limit = limitOf(ctx.list, s.id);
  return timeoutMs !== undefined ? { ms: num(timeoutMs), note: "" }
    : limit ? { ms: String(limit.ms), note: source(ctx, "longest", limit.from) } : { ms: "15000", note: ` // ${startOf(ctx.list, s.id) ? "always cut short by force park" : "not reached"} in the sim` };
}
const slower = (q: { speed?: number }): boolean => q.speed !== undefined && q.speed !== 1;
// On the robot a drive without a path would never plan one, and only a planned one can time out, so it would never end.
const needsPath = (s: Extract<Step, { kind: "drive" }>): void => { if (!s.params.waypoints.length) throw new Error(`KAutos export: "${s.name}" has no path. Draw its path or delete it`); };

/** `parked`: the push into this Flower has a variable of its own, for a look to wait for. */
function stepBody(ctx: Ctx, s: Step, lastEnd: Pose | null, parked: boolean): Body {
  const v = s.name, ms = (what: string, value: number) => constant(ctx, v, what, num(value));
  declare(ctx, v);
  switch (s.kind) {
    case "drive": {
      needsPath(s);
      const q = s.params, { start, note } = planStart(ctx, s, lastEnd), curves = q.waypoints.some(isShaped), limit = timeLimit(ctx, s);
      const one = q.waypoints.length === 1 && tagged(ctx, q.waypoints[0]!);
      const path = curves ? "" : one ? q.waypoints[0]!.pose! : constant(ctx, v, "PATH", `{${q.waypoints.map(w => position(ctx, w)).join(", ")}}`, "Position[]");
      const timeout = constant(ctx, v, "TIMEOUT_MS", limit.ms, "double", limit.note);
      if (q.follower === "followPath") {
        const speed = slower(q) ? constant(ctx, v, "SPEED", num(q.speed!), "double", " // 1 is the usual speed") : null;
        ctx.needs.followPath = true;
        if (!curves) {
          ctx.needs.goTo = true;
          return { type: "FollowPathAction", action: `goTo(${path}).setTimeoutMs(${timeout})${speed ? `.setSpeedScale(${speed})` : ""}`, end: q.waypoints.at(-1)! };
        }
        ctx.curves = true;
        return { type: "FollowPathAction", action: "new FollowPathAction(follower)", set: [...pathLines(ctx, v, q.waypoints), `${v}.setTimeoutMs(${timeout});`, ...(speed ? [`${v}.setSpeedScale(${speed});`] : [])], end: planPath(start, q.waypoints).at(-1)!.at(-1)! };
      }
      const point = free(ctx, "point");
      return { type: "IPurePursuitAction", action: `new ${q.follower === "legacy" ? "PurePursuitAction" : "AdaptivePurePursuitAction"}(driveTrain)`, end: q.waypoints.at(-1)!, set: [
        `${v}.setPlanStartPosition(${posExpr(start, ctx.poses)});${note}`,
        one ? `${v}.addPosition(${path});` : `for (Position ${point} : ${path}) ${v}.addPosition(${point});`,
        `${v}.setMaxTimeOutMS(${timeout});`,
        `${v}.setFinalSearchRadiusMM(${num(q.finalRadiusMm)});`,
        `${v}.setFinalAngleLockingThresholdDeg(${num(q.angleLockDeg)});`,
      ] };
    }
    case "shoot": {
      const q = s.params, cell = q.target === "auto" ? cellOf(aimsOf(ctx.p, s)) : q.target;
      if (!cell) throw new Error(`KAutos export: ${v} needs a Cell`);
      const set = [`${v}.setTargetPoint(ShooterConfig.targetPoint(Cell.${cell}));${q.target === "auto" ? " // auto target" : ""}`];
      if (q.readyTimeoutMs !== undefined) set.push(`${v}.setShooterReadyTimeoutMs(${ms("READY_MS", q.readyTimeoutMs)});`);
      const feed = q.shootTimeMs ?? ctx.p.robot.shotFeedMs;
      if (feed !== DEFAULT_ROBOT.shotFeedMs) set.push(`${v}.setShootTimeMs(${ms("FEED_MS", feed)});`); // IntakeConfig.shootTimeMS unless set
      if (q.raise) set.push(`${v}.setRaiseIntake(${(q.raise === "both" ? ["front", "back"] : [q.raise]).map(x => `IntakeSide.${x.toUpperCase()}`).join(", ")});`);
      return { type: "ShootAllAction", action: "new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign)", set };
    }
    case "spinUp": {
      const { cell, pose } = s.params, found = pose ? null : nextShotOf(ctx.list, s.id), at = pose ?? found?.pose ?? lastEnd ?? ctx.p.start;
      const note = pose ? "" : found ? source(ctx, "next shot", found.from) : " // no shot after it in the sim";
      ctx.needs.spinUp = true;
      return { type: "Action", action: `spinUp(Cell.${cell}, ${ctx.poses.some(q => samePose(q, at)) ? posExpr(at, ctx.poses) : constant(ctx, v, "FROM", posExpr(at, []), "Position", note)})` };
    }
    case "intake": {
      const q = s.params, side = q.side === "both" ? "intake" : `intake.getModule(IntakeSide.${q.side.toUpperCase()})`;
      return { type: "IntakeFullAction", action: `new IntakeFullAction(stopper, ${side}, ${q.timeMs !== undefined ? ms("MS", q.timeMs) : "1_000_000"}, IntakeConfig.intakePower)` };
    }
    case "flower": {
      const q = s.params, { start, note } = planStart(ctx, s, lastEnd), time = ms("INTAKE_MS", q.intakeTimeMs);
      const pose = posExpr(q.intakePose ?? DEFAULT_INTAKE_POSE[q.flower], ctx.poses);
      if (!q.follower) return {
        type: "FullFlowerAction", action: `new FullFlowerAction(stopper, intake, ${time}, IntakeConfig.intakePower, flowerMech, driveTrain, ${pose}, ${q.flowerSideOnly})`,
        set: [`${v}.getGoToFlower().setPlanStartPosition(${posExpr(start, ctx.poses)});${note}`],
      };
      const front = facesFlower(ctx.p, s), push = `newFlowerPushIn${front ? "Forward" : ""}()`;
      ctx.needs.followPath = ctx.needs.flower = true;
      ctx.needs.flowerForward ||= front;
      if (parked) declare(ctx, `${v}Parked`);
      return {
        type: "KActionSet", action: `newFlowerPickup(${posExpr(viaPose(s), ctx.poses)}, ${pose}, ${time}, ${q.flowerSideOnly}, ${parked ? `${v}Parked` : push})`,
        ...(parked && { before: [`MoveStraightPIDAction ${v}Parked = ${push};`] }),
      };
    }
    case "pivot": {
      const type = s.params.pos === "down" ? "IntakeModuleLower" : "IntakeModuleRaise";
      return { type, action: `new ${type}(intake.getModule(IntakeSide.${s.params.side.toUpperCase()}))` };
    }
    case "wait": return { type: "WaitAction", action: `new WaitAction(${ms("MS", s.params.ms)})` };
    case "look": return { type: "CheckHiveStateAction", action: `CheckHiveStateAction.untilKnown(Cell.${s.params.cell}, ${ms("TIMEOUT_MS", s.params.timeoutMs ?? LOOK_TIMEOUT_MS)}).setKnownEndsOnTip(false)` };
    case "arm": {
      const q = s.params, waits = q.waitBeforeMs !== undefined || q.waitAfterMs !== undefined
        ? `, ${ms("WAIT_BEFORE_MS", q.waitBeforeMs ?? 0)}, ${ms("WAIT_AFTER_MS", q.waitAfterMs ?? 0)}` : "";
      return { type: "KServoAutoAction", action: `new KServoAutoAction(flowerMech.getServo(), FlowerMech.${q.pos}_POS${waits})` };
    }
    case "section": {
      const { call, end } = method(ctx, v, s.children, lastEnd, s.params.description);
      return { type: "KActionSet", action: call, end };
    }
    case "pickByHive":
    case "pickBySide": {
      // Both branches plan from where the robot is before the pick; afterwards, assume branch a's end.
      const names = branchNames(s), a = method(ctx, names.a, s.branches.a, lastEnd), b = method(ctx, names.b, s.branches.b, lastEnd);
      if (s.kind === "pickBySide") ctx.pickBySide = true;
      return s.kind === "pickByHive"
        ? { type: "PickByHiveAction", action: `new PickByHiveAction(Cell.${s.params.cell}, ${a.call}, ${b.call})`, end: a.end }
        : { type: "PickBySideAction", action: `new PickBySideAction(${a.call}, ${b.call})`, end: a.end };
    }
  }
}

/** Writes the method for a list of steps, above the ones it calls. */
function method(ctx: Ctx, name: string, list: Step[], lastEnd: Pose | null, description?: string): { call: string; end: Pose | null } {
  const call = `${methodOf(name)}()`, set = free(ctx, "set");
  declare(ctx, call);
  const slot = ctx.builders.push("") - 1, { lines, end } = listLines(ctx, list, set, false, lastEnd);
  ctx.builders[slot] = builder(call, name, set, lines, description);
  return { call, end };
}

/** One step: what makes it, what it waits for (or a disable for cycle members), and the set it goes in. */
function stepLines(ctx: Ctx, s: Step, deps: string[], cyclic: boolean, top: boolean, set: string, lastEnd: Pose | null, parked = false): { lines: string[]; end?: Pose | null } {
  const { type, action, set: more = [], end, before = [] } = stepBody(ctx, s, lastEnd, parked), v = s.name;
  const waits = cyclic ? [] : deps.length ? deps : top ? ["delayBeforeStart"] : [];
  return { end, lines: [...before, `${type} ${v} = ${addCall(set, v, action, waits)}`, ...more, ...(cyclic ? [`${v}.setDisabled(true); // dependency cycle: never runs`] : [])] };
}
const addCall = (set: string, name: string, action: string, waits: string[]): string => `add(${[set, `"${name}"`, action, ...waits].join(", ")});`;

/** Without the variables nothing uses. */
function tidy(lines: string[]): string[] {
  const code = lines.map(l => l.replace(/"[^"]*"|\/\/.*/g, ""));
  return lines.map((l, i) => {
    const v = /^\w+ (\w+) = add\(/.exec(l)?.[1];
    return v && !code.some((c, j) => j !== i && new RegExp(`\\b${v}\\b(?!\\()`).test(c)) ? l.slice(l.indexOf("add(")) : l;
  });
}

/**
 * One list in a stable dependency order: list order, except that a step waits until everything it names is declared
 * (Java can't reference a variable before its declaration). Cycle members are declared without deps and disabled.
 */
function listLines(ctx: Ctx, list: Step[], set: string, top: boolean, lastEnd: Pose | null): { lines: string[]; end: Pose | null } {
  const deps = resolveDeps(list), cyc = findCycles(list), byId = new Map(list.map(s => [s.id, s]));
  const name = (id: string) => byId.get(id)!.name;
  const feedOnly = (s: Step) => s.kind === "drive" && !!s.params.afterFeed && !cyc.size; // a step that is disabled doesn't disable what waits for its feed
  const declared = new Set<string>(), out: string[] = [];
  const stops = list.filter(s => s.kind === "intake" && s.params.stopAfter && byId.has(s.params.stopAfter)) as Extract<Step, { kind: "intake" }>[];
  const pending = [...list];
  let roomy = false; // the step before has lines of its own below it
  while (pending.length) {
    const i = pending.findIndex(s => cyc.has(s.id) || deps.get(s.id)!.every(d => declared.has(d)));
    const s = pending.splice(i, 1)[0]!;
    const during = parkedIn(list, s, deps), waits = [...new Set(deps.get(s.id)!)].map(id => name(id) + (during.some(f => f.id === id) ? "Parked" : feedOnly(s) && byId.get(id)!.kind === "shoot" ? ".getFeedTime()" : ""));
    const r = stepLines(ctx, s, waits, cyc.has(s.id), top, set, lastEnd, list.some(x => parkedIn(list, x, deps).includes(s as never)));
    if (r.end) lastEnd = r.end;
    if (out.length && (r.lines.length > 1 || roomy)) out.push("");
    roomy = r.lines.length > 1;
    out.push(...r.lines);
    declared.add(s.id);
    for (const st of stops.filter(x => declared.has(x.id) && declared.has(x.params.stopAfter!) && !declared.has(`${x.id}:stop`))) {
      declare(ctx, `${st.name}Stop`);
      out.push(addCall(set, `${st.name}Stop`, `new IntakeStop(${st.name})`, [name(st.params.stopAfter!)]));
      declared.add(`${st.id}:stop`);
    }
  }
  return { lines: tidy(out), end: lastEnd };
}

function builder(call: string, name: string, set: string, lines: string[], description?: string): string {
  return [
    ...(description ? [`    /** ${description.replace(/\\/g, "\\\\").replace(/\*\//g, "*\\/")} */`] : []),
    `    private KActionSet ${call} {`,
    `${IND}KActionSet ${set} = new KActionSet();`,
    `${IND}${set}.setName("${name}");`,
    ...(lines.length ? [""] : []),
    ...lines.map(l => (l ? IND + l : l)),
    `${IND}return ${set};`,
    "    }",
  ].join("\n");
}

/** `list`: every way the auto can go. A shot at the auto target that has no one Cell is an error; `undecided` finds those first. */
export function exportOpMode(p: Project, list: Outcome[] = outcomes(p)): string {
  const ctx = context(p, list, posesOf(p));
  const body = listLines(ctx, p.steps, "auto", true, null).lines.map(l => (l ? IND + l : l));
  const chart = [["    /** The whole auto. It starts when the start delay is over. */", "    private void buildAuto(Action delayBeforeStart) {", ...body, "    }"].join("\n"), ...ctx.builders].join("\n\n");
  const consts = ctx.consts.join("\n"), used = ctx.poses.slice(2).filter(q => new RegExp(`\\b${q.name}\\b`).test(chart + consts));
  const field = (q: Pose) => `${posExpr(q, [])};`;
  const tune = [
    `    static final AllianceColor ALLIANCE = AllianceColor.${p.alliance};`,
    `    static final int START_DELAY_MS = ${Math.round(p.startDelayMs)}; // the driver can change it before the match`,
    `    static final double FORCE_PARK_MS_LEFT = ${num(p.forceParkMsLeft)}; // with this much time left, drop everything and park`,
    "",
    `    public static final Position ROBOT_START_POS = ${field(p.start)}`,
    `    static final Position PARK_POSITION = ${field(p.park)}`,
    ...used.map(q => `    static final Position ${q.name} = ${field(q)}`),
    ...(consts ? ["", consts] : []),
  ].join("\n");
  const errors = allLists(p.steps).reduce((n, l) => n + findCycles(l).size, 0);
  return (errors ? errorHeader(errors) + "\n" : "") + imports(ctx.pickBySide, ctx.needs.followPath, ctx.curves) + classTop(p.name, tune, chart) + fixedPart(p.name, ctx.needs);
}

/** The numbers and methods for one section, and the lines that call it from its parent list. It names no poses: the file it is pasted into can have others by those names. */
export function exportSection(p: Project, sectionId: string, list: Outcome[] = outcomes(p)): { method: string; callLines: string } {
  const hit = findStep(p, sectionId);
  if (!hit || hit.step.kind !== "section") throw new Error(`No section ${sectionId}`);
  const ctx = context(p, list, []), top = !hit.parent;
  const deps = resolveDeps(hit.list).get(sectionId)!.map(id => hit.list.find(s => s.id === id)!.name);
  const { lines } = stepLines(ctx, hit.step, deps, findCycles(hit.list).has(sectionId), top, top ? "auto" : free(ctx, "set"), null);
  const helpers = [...(ctx.needs.goTo ? [GO_TO] : []), ...(ctx.needs.flower ? [FLOWER_PICKUP] : []), ...(ctx.needs.flowerForward ? [FLOWER_PUSH_FORWARD] : []), ...(ctx.needs.spinUp ? [SPIN_UP] : [])];
  return { method: [...(ctx.consts.length ? [ctx.consts.join("\n")] : []), ...ctx.builders, ...helpers].join("\n\n"), callLines: tidy(lines).map(l => IND + l).join("\n") };
}

/** Only the lines that make one drive, to paste into any OpMode with a `follower` or a `driveTrain`. It names no poses, as with a section, and none of our methods. */
export function exportDrive(p: Project, id: string, list: Outcome[]): string {
  const step = findStep(p, id)?.step;
  if (step?.kind !== "drive") throw new Error(`No drive ${id}`);
  needsPath(step);
  const ctx = context(p, list, []), v = step.name, q = step.params, { start, note } = planStart(ctx, step, null), { ms, note: longest } = timeLimit(ctx, step), curves = q.waypoints.some(isShaped);
  const named = `${v}.setName("${v}");`, xyDeg = (w: Pose) => `${num(w.x)}, ${num(w.y)}, ${num(w.deg)}`;
  const lines = q.follower === "followPath" ? [
    `FollowPathAction ${v} = new FollowPathAction(follower);`,
    named,
    ...curves ? pathLines(ctx, v, q.waypoints) : q.waypoints.map(w => `${v}.addPoint(${xyDeg(w)});`),
    `${v}.setTimeoutMs(${ms});${longest}`,
    ...slower(q) ? [`${v}.setSpeedScale(${num(q.speed!)});`] : [],
  ] : [
    `IPurePursuitAction ${v} = new ${q.follower === "legacy" ? "PurePursuitAction" : "AdaptivePurePursuitAction"}(driveTrain);`,
    named,
    `${v}.setPlanStartPosition(${posExpr(start, [])});${note}`,
    ...q.waypoints.map(w => `${v}.addPosition(${xyDeg(w)});`),
    `${v}.setMaxTimeOutMS(${ms});${longest}`,
    `${v}.setFinalSearchRadiusMM(${num(q.finalRadiusMm)});`,
    `${v}.setFinalAngleLockingThresholdDeg(${num(q.angleLockDeg)});`,
  ];
  return [...(curves ? ["// Imports it needs:", ...CURVE_IMPORTS.trimEnd().split("\n").map(l => `// ${l}`)] : []), ...lines].join("\n") + "\n";
}
