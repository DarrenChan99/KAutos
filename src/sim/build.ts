import type { Pose, Project, Step, Waypoint } from "../model/types";
import { findCycles, resolveDeps, parkedIn } from "../model/deps";
import { isBranch, LOOK_TIMEOUT_MS, walk } from "../model/project";
import { obbCorners, toDeg, toRad, type Vec } from "../field/geom";
import { PickAction, SimAction, SimSet, WaitSim, type SimCtx } from "./scheduler";
import { DriveFollower } from "./follower";
import { FollowPath, MoveStraight } from "./pursuit";
import { other, type World } from "./world";

/** Test settings. None of them changes the auto or the exported Java. */
export interface SimOptions {
  force?: Record<string, "a" | "b">; // branch id → side
  misses?: Record<string, number>;   // shoot id → how many of its balls miss, the last ones first
  blind?: string[];                  // look ids where the camera sees nothing
  misread?: string[];                // look ids that read a Cell that is up as down, where they are too far away to tell
  assume?: Record<string, { side: "a" | "b"; look?: string }>; // branch id → side it is made to take: a HIVE branch by turning the HIVE before this look
}

/** `actual` is the Cell really up when the branch chose; `look` is what the robot's answer came from. "oldReading": the last look saw nothing, so an earlier one decided. */
export interface HivePick { side: "a" | "b"; why: "reading" | "oldReading" | "noReading" | "forced"; actual: "A" | "B"; look?: string }

/** How long a ball is in the air. A display assumption, not measured; a short feed shortens it. */
const SHOT_FLIGHT_MS = 500;

/** `n` balls leave evenly from `from`; the last lands at `end`. All on sim ticks. */
function feed(n: number, from: number, end: number, dt: number): { leaveT: number; landT: number }[] {
  const flight = Math.min(SHOT_FLIGHT_MS, Math.floor((end - from) / 2 / dt) * dt), last = end - flight;
  return Array.from({ length: n }, (_, i) => {
    const leaveT = last - Math.round(((last - from) * (n - 1 - i)) / Math.max(1, n - 1) / dt) * dt;
    return { leaveT, landT: leaveT + flight };
  });
}

/** The looks each HIVE branch goes by: the last one before it, in list order along each path to it. None: it goes by what the robot assumes. */
export function looksBefore(steps: Step[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const visit = (list: Step[], before: string[]): string[] => list.reduce((last, s) => {
    if (s.kind === "look") return [s.id];
    if (s.kind === "section") return visit(s.children, last);
    if (!isBranch(s)) return last;
    if (s.kind === "pickByHive") out.set(s.id, last);
    return [...new Set([...visit(s.branches.a, last), ...visit(s.branches.b, last)])];
  }, before);
  visit(steps, []);
  return out;
}

/** One stage of an action; `t0` is the tick the stage started. Returns true when the stage is done. */
type Phase = (ctx: SimCtx, t0: number) => boolean;

/** Runs phases in order; a finished phase hands over in the same tick, like a Java KActionSet sequence. */
class Seq extends SimAction {
  private i = 0;
  private t0 = -1;
  constructor(id: string, private phases: Phase[]) { super(id); }
  protected update(ctx: SimCtx): boolean {
    while (this.i < this.phases.length) {
      if (this.t0 < 0) this.t0 = ctx.t;
      if (!this.phases[this.i]!(ctx, this.t0)) return false;
      this.i++;
      this.t0 = -1;
    }
    return true;
  }
}

/** FLOWER_INTAKE_POSITION_1 and _2 in TwoTipSoloAuto. */
export const DEFAULT_INTAKE_POSE: Record<1 | 2, Pose> = { 1: { x: 1209.27, y: 560.39, deg: 90 }, 2: { x: 472.62, y: 2372.19, deg: 0 } };
type Flower = Extract<Step, { kind: "flower" }>;
type DriveOpts = { finalRadiusMm: number; angleLockDeg: number; timeoutMs: number; pushMm?: number; followPath?: boolean; speed?: number };

const PUSH_IN_MM = 300;
const pushTarget = ({ x, y, deg }: Pose, mm: number): Pose => ({ x: x + mm * Math.cos(toRad(deg)), y: y + mm * Math.sin(toRad(deg)), deg });

/** The real straight move stalls against the flower: moves a pose whose footprint has passed the flower's front face back to it. */
function stallAt({ robot, field }: Project, n: 1 | 2): (at: Pose) => Vec {
  const fp = field.flowers.find(f => f.id === n)!.p, size = field.size;
  // Inward normal of the wall the flower sits on, and the flower's front face distance from that wall.
  const walls = [
    { d: fp.x, n: { x: 1, y: 0 }, off: (v: Vec) => v.x },
    { d: size - fp.x, n: { x: -1, y: 0 }, off: (v: Vec) => size - v.x },
    { d: fp.y, n: { x: 0, y: 1 }, off: (v: Vec) => v.y },
    { d: size - fp.y, n: { x: 0, y: -1 }, off: (v: Vec) => size - v.y },
  ];
  const wall = walls.reduce((a, b) => (b.d < a.d ? b : a)), face = wall.d + field.flowerSize / 2;
  return ({ x, y, deg }) => {
    const gap = Math.max(0, face - Math.min(...obbCorners(x, y, deg, robot.length, robot.width).map(wall.off)));
    return { x: x + gap * wall.n.x, y: y + gap * wall.n.y };
  };
}

/** How long a shot waits before it feeds. */
export const shotWaitMs = ({ params }: Extract<Step, { kind: "shoot" }>, robot: Project["robot"]): number => Math.min(params.gateMs ?? robot.shotGateMs, params.readyTimeoutMs ?? 1000);

/** How long after a flower starts the robot lowers the arm: the wait of flowerLowering in FullFlowerAction. */
export const FLOWER_ARM_DELAY_MS = 1000;

const intakePose = (s: Flower): Pose => s.params.intakePose ?? DEFAULT_INTAKE_POSE[s.params.flower];

/** Does the robot face the flower at its intake pose? Then the arm is on the front and it pushes in forward. FullFlowerAction always backs in. */
export function facesFlower({ field }: Project, s: Flower): boolean {
  const { x, y, deg } = intakePose(s), to = field.flowers.find(f => f.id === s.params.flower)!.p;
  return s.params.follower === "followPath" && Math.cos(toRad(deg)) * (to.x - x) + Math.sin(toRad(deg)) * (to.y - y) > 0;
}
const pushMm = (p: Project, s: Flower): number => facesFlower(p, s) ? PUSH_IN_MM : -PUSH_IN_MM;

/** Where a flower takes the robot: its intake pose, then pushed against the flower. */
/** The point a flower's drive goes through first: straight in front of the intake pose, unless it has its own. */
export const viaPose = (s: Flower): Pose => { const at = intakePose(s); return s.params.follower && s.params.via || { ...at, y: at.y + 100 }; };
export function flowerPoses(p: Project, s: Flower): [Pose, Pose] {
  const at = intakePose(s), to = pushTarget(at, pushMm(p, s));
  return [at, { ...to, ...stallAt(p, s.params.flower)(to) }];
}

export interface Built {
  main: SimSet;
  forcePark: SimAction;
  actions: SimAction[];           // every step and generated action with a span (not branch sets or main)
  picks: PickAction[];
  hivePicks: Map<string, HivePick>;
  driveStarts: Map<string, Pose>;
  trails: Map<string, Vec[]>;
  aims: Map<string, "A" | "B">;   // shoot id → the Cell it aims at
  feeds: Map<string, number>;     // shoot id → when it starts to feed
  timedOut: Map<string, number>;  // drive and flower id → when its path ran out of time
  intakeId: () => string;         // ponytail: last-started intake owns collect events; per-side owners if two intakes overlap
}

export function build(p: Project, world: World, { force = {}, misses = {}, blind = [], misread = [], assume = {} }: SimOptions = {}): Built {
  const { robot, field } = p;
  const actions: SimAction[] = [], picks: PickAction[] = [];
  const hivePicks = new Map<string, HivePick>();
  const turned = new Map<string, "A" | "B">(); // look id → the Cell an assumption puts up before it
  walk(p.steps, s => { const to = assume[s.id]; if (to?.look && s.kind === "pickByHive") turned.set(to.look, to.side === "a" ? s.params.cell : other(s.params.cell)); });
  const driveStarts = new Map<string, Pose>(), trails = new Map<string, Vec[]>(), timedOut = new Map<string, number>(), aims = new Map<string, "A" | "B">(), feeds = new Map<string, number>();
  let spun: { cell: "A" | "B"; t: number } | null = null; // what the last spinUp is for, until a shot uses it
  let intakeId = "";
  const reg = <T extends SimAction>(a: T): T => { actions.push(a); return a; };

  /** A follower phase built from the world pose when the phase starts; `clamp` may correct the pose after each step. */
  const drive = (id: string, wps: () => Waypoint[], o: DriveOpts, flagTimeout = true, clamp?: () => void): Phase => {
    let f: DriveFollower | FollowPath | MoveStraight | undefined;
    return ctx => {
      if (!f) {
        f = o.pushMm ? new MoveStraight(world.pose, o.pushMm, o.timeoutMs, world.motors) : o.followPath ? new FollowPath(world.pose, wps(), o.timeoutMs, o.speed, world.motors) : new DriveFollower(world.pose, wps(), robot, o);
        if (f instanceof DriveFollower) world.motors.stop(); // it has a speed of its own
        world.clamp = clamp;
        if (!driveStarts.has(id)) {
          driveStarts.set(id, { x: world.pose.x, y: world.pose.y, deg: toDeg(world.pose.theta) });
          trails.set(id, []);
        }
      }
      const r = f.step(world.pose, ctx.dt);
      world.pose = r.pose;
      world.hold();
      if (!r.done) world.driven = true;
      trails.get(id)!.push({ x: world.pose.x, y: world.pose.y });
      if (r.timedOut && flagTimeout) timedOut.set(id, ctx.t);
      return r.done;
    };
  };
  const wait = (ms: number): Phase => (ctx, t0) => ctx.t - t0 >= ms;

  const parked = new Set<string>(); // Flowers the robot has got into
  function flower(s: Flower): Phase[] {
    const n = s.params.flower, ip = intakePose(s), stalled = stallAt(p, n), front = facesFlower(p, s), sides = sidesOf(s.params.flowerSideOnly ? front ? "front" : "back" : "both");
    const here = (): Pose => ({ x: world.pose.x, y: world.pose.y, deg: toDeg(world.pose.theta) });
    const stall = () => { world.pose = { ...stalled(here()), theta: world.pose.theta }; };
    // FullFlowerAction runs the arm DOWN → HOVER → DOWN (one servoMs each) by time from the step's start, whatever the robot is doing.
    let armT0 = -1;
    const withArm = (phase: Phase): Phase => (ctx, t0) => {
      if (armT0 < 0) armT0 = ctx.t + FLOWER_ARM_DELAY_MS;
      const e = ctx.t - armT0;
      if (e >= 0) world.mech.arm = e >= robot.servoMs && e < 2 * robot.servoMs ? "HOVER" : "DOWN";
      if (!front && e >= 0 && e < 3 * robot.servoMs) world.mech.back.partly = true; // FlowerMoveAction lifts the back pivot with each move, past IntakeModule
      return phase(ctx, t0);
    };
    const pushDrive = drive(s.id, () => [], { finalRadiusMm: 0, angleLockDeg: 0, timeoutMs: 1000, pushMm: pushMm(p, s) }, false, stall);
    const phases: Phase[] = [
      () => { sides.forEach(x => { world.mech[x].down = world.mech[x].running = true; }); intakeId = s.id; return true; },
      drive(s.id, () => [viaPose(s), ip], { finalRadiusMm: 75, angleLockDeg: 15, timeoutMs: 5000, followPath: s.params.follower === "followPath" }),
      pushDrive,
      () => { parked.add(s.id); return true; },
      wait(s.params.intakeTimeMs),
      ctx => { world.takeFlower(ctx.t, s.id, n); sides.forEach(x => { world.mech[x].running = false; }); return true; },
      ctx => ctx.t - armT0 >= 3 * robot.servoMs, // the step isn't over until the arm is
    ];
    return phases.map(withArm);
  }

  function buildList(list: Step[], gate: SimAction | null): SimAction[] {
    const deps = resolveDeps(list), cyc = findCycles(list);
    const byId = new Map<string, SimAction>(), stops = new Map<SimAction, string>(), out: SimAction[] = [];
    for (const s of list) {
      const a = buildStep(s);
      if (cyc.has(s.id)) a.disabled = true;
      byId.set(s.id, a);
      out.push(a);
      if (s.kind === "intake" && s.params.stopAfter && list.some(x => x.id === s.params.stopAfter)) {
        const sides = sidesOf(s.params.side);
        const stop = reg(new Seq(`${s.id}:stop`, [ctx => {
          if (!a.done) { a.done = true; a.endT = ctx.t; }
          sides.forEach(x => { world.mech[x].running = false; });
          return true;
        }]));
        stops.set(stop, s.params.stopAfter);
        out.push(stop);
      }
    }
    for (const s of list) {
      const a = byId.get(s.id)!;
      a.deps = deps.get(s.id)!.map(id => byId.get(id)!);
      for (const f of parkedIn(list, s, deps)) { // until the robot is in the Flower, not until the pickup is over
        const pickup = byId.get(f.id)!, into = reg(new Seq(`${s.id}:parked`, [() => parked.has(f.id)]));
        into.deps = deps.get(f.id)!.map(id => byId.get(id)!);
        if (gate && into.deps.length === 0) into.deps = [gate];
        into.disabled = pickup.disabled;
        a.deps = a.deps.map(d => d === pickup ? into : d);
        out.push(into);
      }
      if (gate && a.deps.length === 0) a.deps = [gate];
    }
    for (const [stop, id] of stops) stop.deps = [byId.get(id)!];
    return out;
  }

  const sidesOf = (side: "front" | "back" | "both"): ("front" | "back")[] => (side === "both" ? ["front", "back"] : [side]);

  function buildStep(s: Step): SimAction {
    switch (s.kind) {
      case "drive":
        return reg(new Seq(s.id, [drive(s.id, () => s.params.waypoints, {
          finalRadiusMm: s.params.finalRadiusMm, angleLockDeg: s.params.angleLockDeg, timeoutMs: s.params.timeoutMs ?? 15000, followPath: s.params.follower === "followPath", speed: s.params.speed,
        })]));
      case "shoot": {
        const feedMs = s.params.shootTimeMs ?? robot.shotFeedMs, raise = s.params.raise ? sidesOf(s.params.raise) : [];
        let gate = shotWaitMs(s, robot), total = gate + feedMs, raised = !raise.length;
        let cell: "A" | "B" | undefined, plan: { leaveT: number; landT: number }[] | undefined, next = 0;
        return reg(new Seq(s.id, [(ctx, t0) => {
          if (!cell) {
            aims.set(s.id, cell = world.resolveTarget(s.params.target));
            // Taken as right: the shooter is as far along as if the shot had started with the spinUp.
            if (spun?.cell === cell && s.params.gateMs === undefined) total = (gate = Math.max(0, gate - (t0 - spun.t))) + feedMs;
            spun = null;
            feeds.set(s.id, t0 + gate);
          }
          // The shot doesn't wait for the raise, so one that is slower is shown as over with the shot.
          if (!raised && (ctx.t - t0 >= robot.pivotMs || ctx.t - t0 >= total)) {
            raised = true;
            for (const x of raise) {
              world.mech[x].down = false;
              if (x === "back") { world.mech.arm = "UP"; world.mech.back.partly = false; }
            }
          }
          if (ctx.t - t0 < gate) return false;
          plan ??= feed(world.claim(), ctx.t, t0 + Math.ceil(total / ctx.dt) * ctx.dt, ctx.dt);
          for (; next < plan.length && plan[next]!.leaveT <= ctx.t; next++) {
            world.launch({ stepId: s.id, ball: next, cell, ...plan[next]! }, next >= plan.length - (misses[s.id] ?? 0));
          }
          world.land(ctx.t); // a feed too short for a flight lands at once
          if (ctx.t - t0 < total) return false;
          world.endShot(ctx.t, s.id, cell);
          return true;
        }]));
      }
      case "spinUp": return reg(new Seq(s.id, [ctx => { spun = { cell: s.params.cell, t: ctx.t }; return true; }]));
      case "intake": {
        const sides = sidesOf(s.params.side), ms = s.params.timeMs;
        return reg(new Seq(s.id, [(ctx, t0) => {
          if (ctx.t === t0) { sides.forEach(x => { world.mech[x].down = world.mech[x].running = true; }); intakeId = s.id; }
          if (ms === undefined || ctx.t - t0 < ms) return false;
          sides.forEach(x => { world.mech[x].running = false; });
          return true;
        }]));
      }
      case "flower": return reg(new Seq(s.id, flower(s)));
      case "wait": return reg(new WaitSim(s.id, s.params.ms));
      case "look": {
        const { cell, timeoutMs = LOOK_TIMEOUT_MS } = s.params, to = cell === "A" ? field.cellA : field.cellB;
        // As HiveStateDetectionAction: an up Cell's tags answer at once, and no tags for hiveDownMs mean it is down. Too far away nothing answers, and
        // the robot goes on with what it knew when the time is up. Taken as right here: `blind` and `misread` are for when it isn't.
        const answerMs = (): number => Math.hypot(to.x - world.pose.x, to.y - world.pose.y) > robot.hiveLookMaxMm ? timeoutMs
          : (turned.get(s.id) ?? world.hive.up) === cell ? robot.hiveLookMs : robot.hiveDownMs;
        const sees = !blind.includes(s.id) && Math.min(robot.hiveLookMs, robot.hiveDownMs) <= timeoutMs;
        return reg(new Seq(s.id, [
          (ctx, t0) => ctx.t - t0 >= (sees ? Math.min(answerMs(), timeoutMs) : timeoutMs),
          ctx => {
            const up = turned.get(s.id);
            if (up && sees) world.turn(up);
            world.look(ctx.t, s.id, cell, { sees, misread: misread.includes(s.id) });
            return true;
          },
        ]));
      }
      case "arm": return reg(new Seq(s.id, [
        wait((s.params.waitBeforeMs ?? 0) + robot.servoMs + (s.params.waitAfterMs ?? 0)),
        () => { world.mech.arm = s.params.pos; return true; },
      ]));
      case "pivot": {
        const { side, pos } = s.params;
        return reg(new Seq(s.id, [
          // Raise lifts the flower arm first when it is down (handoff §6); only the back pivot shares the arm.
          (ctx, t0) => {
            if (side !== "back" || pos !== "up" || world.mech.arm === "UP") return true;
            if (ctx.t - t0 < robot.servoMs) return false;
            world.mech.arm = "UP";
            return true;
          },
          wait(robot.pivotMs),
          () => { world.mech[side].down = pos === "down"; if (side === "back" && pos === "up") world.mech.back.partly = false; return true; },
        ]));
      }
      case "section": return reg(new SimSet(s.id, buildList(s.children, null)));
      case "pickByHive":
      case "pickBySide": {
        const pick = reg(new PickAction(s.id, () => {
          const forced = force[s.id] ?? s.params.force;
          if (s.kind === "pickBySide") return forced ?? assume[s.id]?.side ?? (world.pose.y < field.size / 2 ? "a" : "b");
          const { up, why, look } = world.known, side = forced ?? (up === s.params.cell ? "a" : "b");
          hivePicks.set(s.id, { side, why: forced ? "forced" : why, actual: world.hive.up, ...(look && { look }) });
          return side;
        },
          new SimSet(`${s.id}:a`, buildList(s.branches.a, null)), new SimSet(`${s.id}:b`, buildList(s.branches.b, null))));
        picks.push(pick);
        return pick;
      }
    }
  }

  const delay = reg(new WaitSim("delayBeforeStart", p.startDelayMs));
  const main = new SimSet("main", [delay, ...buildList(p.steps, delay)]);
  const forcePark = reg(new Seq("forcePark", [drive("forcePark", () => [p.park], { finalRadiusMm: 50, angleLockDeg: 5, timeoutMs: 3000 })]));
  return { main, forcePark, actions, picks, hivePicks, driveStarts, trails, aims, feeds, timedOut, intakeId: () => intakeId };
}
