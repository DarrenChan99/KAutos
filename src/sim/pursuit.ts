import { toRad, wrapDeg, toDeg } from "../field/geom";
import type { Pose, Waypoint } from "../model/types";
import type { RobotPose } from "./follower";

/*
 * The robot's FollowPathAction (Curve, Heading, Path, Profile, DriveFeedforward, PurePursuitController and Follower of its `pursuit` package) and
 * MoveStraightPIDAction, on a robot that moves as the real one was measured to (MEASURED), which is not quite what the follower is tuned with. As on the robot, the follower works in inches with
 * y up and counterclockwise headings. tests/fixtures/followPath.json has what the Java itself does.
 */

const MM = 25.4;
/** DriveConstants, with the wheelbase and track width of PurePursuitConfig. Change them here when they change on the robot. */
const KS = 1.76, KV = 0.00434 * MM, KA = 0.001 * MM, LOOKAHEAD = 150 / MM, MAX_SPEED = 2000 / MM, MAX_ACCEL = 4300 / MM, POSITION_TOLERANCE = 50 / MM, HEADING_TOLERANCE = toRad(5);
const VELOCITY_KP = 0.008 * MM, POSITION_KP = 5, HEADING_KP = 5, SPEED_FRACTION = 0.8, VOLTS = 12, FRICTION_FADES_BELOW = 50 / MM;
const LEVER_ARM = (232.414 + 264.03) / 2 / MM;
/** Path. */
const SPACING = 1, SAME_POINT = 0.04, HEADING_BLEND = 12, SAMPLING_ERROR = 0.01, DIRECTION_STEP = 2 * SAMPLING_ERROR;
/** Steps of the motor model in each tick. */
const SUBSTEPS = 20;

interface Vec { x: number; y: number }
interface P extends Vec { h: number }
interface Speeds { vx: number; vy: number; omega: number }
type Curve = (t: number) => Vec;
/** Heading: `s` is how much of the part is driven, `start` the heading it starts with, `direction` the way it drives. */
type Rule = (s: number, start: number, direction: number) => number;
/** `point`: the waypoint it goes to. */
interface Segment { poses: P[]; fromRest: boolean; endDirection: number; point: number }
/** `rate`: heading change per inch. `speed`: the fastest it may pass here and still brake for what follows. */
interface Point { pose: P; distance: number; rate: number; speed: number }

/** KalipsoFrame. The follower's (72, 72) is the middle of the field: where a point is exactly a lookahead away, the rounding this gives decides which one it takes. */
const CENTER = 142 * MM / 2;
const toPedro = ({ x, y, theta }: RobotPose): P => ({ x: 72 + (x - CENTER) / MM, y: 72 - (y - CENTER) / MM, h: -theta });
const fromPedro = ({ x, y, h }: P): Pose => ({ x: CENTER + (x - 72) * MM, y: CENTER - (y - 72) * MM, deg: wrapDeg(toDeg(-h)) });
const dist = (a: Vec, b: Vec) => { const x = b.x - a.x, y = b.y - a.y; return Math.sqrt(x * x + y * y); }; // hypot is many times slower
const angle = (a: Vec, b: Vec) => Math.atan2(b.y - a.y, b.x - a.x);
const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));
const mix = (a: Vec, b: Vec, t: number): Vec => ({ x: a.x * (1 - t) + b.x * t, y: a.y * (1 - t) + b.y * t });
/** The short way round. An exact half turn keeps the sign of to - from. */
function turn(from: number, to: number): number {
  const rad = toRad(wrapDeg(toDeg(to - from)));
  return Math.PI - Math.abs(rad) < 1e-9 ? Math.abs(rad) * Math.sign(to - from) : rad;
}
const lerp = (a: P, b: P, t: number): P => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, h: a.h + turn(a.h, b.h) * t });
const toRobot = (v: Speeds, h: number): Speeds => {
  const cos = Math.cos(h), sin = Math.sin(h);
  return { vx: cos * v.vx + sin * v.vy, vy: -sin * v.vx + cos * v.vy, omega: v.omega };
};

// ---- Curve

/** Of any degree. */
const bezier = (control: Vec[]): Curve => t => {
  let p = control;
  while (p.length > 1) p = p.slice(1).map((b, i) => mix(p[i]!, b, t));
  return p[0]!;
};
/** The control point next to b that makes b to c continue smoothly from a to b. */
function handle(a: Vec, b: Vec, c: Vec): Vec {
  const ab = dist(a, b), bc = dist(b, c), both = Math.sqrt(ab * bc), k = 1 / (3 * (ab + both));
  const on = (a: number, b: number, c: number) => (c * ab - a * bc + b * (2 * ab + 3 * both + bc)) * k;
  return { x: on(a.x, b.x, c.x), y: on(a.y, b.y, c.y) };
}
/** A centripetal Catmull-Rom spline through every point, leaving the first one in a direction. */
function spline(direction: number, points: Vec[]): Curve {
  const p: Vec[] = [];
  for (const q of points) if (!p.length || dist(q, p.at(-1)!) > 1e-6) p.push(q);
  const spans = p.length - 1;
  if (spans === 0) return () => points[0]!;
  const parts = Array.from({ length: spans }, (_, i) => {
    const a = p[i]!, b = p[i + 1]!, third = dist(a, b) / 3;
    const leave = i === 0 ? { x: a.x + Math.cos(direction) * third, y: a.y + Math.sin(direction) * third } : handle(p[i - 1]!, a, b);
    return bezier([a, leave, i === spans - 1 ? mix(b, a, 1 / 3) : handle(p[i + 2]!, b, a), b]);
  });
  return t => { const i = Math.min(spans - 1, Math.trunc(t * spans)); return parts[i]!(t * spans - i); };
}

// ---- Path

function distances(curve: Curve, steps = 32): number[] {
  const measure = (n: number) => { const d = [0]; let last = curve(0); for (let i = 1; i <= n; i++) { const next = curve(i / n); d.push(d[i - 1]! + dist(last, next)); last = next; } return d; };
  let coarse = measure(steps);
  for (;;) {
    const fine = measure(2 * (coarse.length - 1));
    let error = 0;
    for (let i = 1; i < coarse.length; i++) error = Math.max(error, Math.abs(fine[2 * i - 1]! - (coarse[i - 1]! + coarse[i]!) / 2));
    if (!(error > SAMPLING_ERROR) || fine.length > 8192) return fine;
    coarse = fine;
  }
}
function tAt(distance: number[], target: number): number {
  let low = 0, after = distance.length - 1; // the first one that is at least the target
  while (low < after) { const mid = (low + after) >> 1; if (distance[mid]! >= target) after = mid; else low = mid + 1; }
  after = Math.max(1, after);
  const step = distance[after]! - distance[after - 1]!, into = step > 0 ? (target - distance[after - 1]!) / step : 0;
  return (after - 1 + into) / (distance.length - 1);
}
/** A turn of more than 90 degrees. */
const reverses = (a: number, b: number) => Math.cos(b - a) < -0.01;

function append(path: Segment[], point: number, from: P, curve: Curve, rule: Rule): P {
  const distance = distances(curve), length = distance.at(-1)!, moves = length >= SAME_POINT, steps = moves ? Math.ceil(length / SPACING) : 0;
  const poses: P[] = [];
  let startDirection = 0, direction = from.h, jump = 0;
  for (let k = 0; k <= steps; k++) {
    const s = k === steps ? 1 : k / steps, at = curve(s === 1 ? 1 : tAt(distance, s * length));
    const a = curve(tAt(distance, Math.max(0, s * length - DIRECTION_STEP))), b = curve(tAt(distance, Math.min(length, s * length + DIRECTION_STEP)));
    if (moves && dist(a, b) > 0) direction = angle(a, b);
    const h = rule(s, from.h, direction);
    if (k === 0) { startDirection = direction; jump = moves ? turn(h, from.h) : 0; }
    poses.push({ ...at, h: h + jump * (moves ? Math.max(0, 1 - s * length / Math.min(HEADING_BLEND, length)) : 0) });
  }
  const last = path.at(-1);
  path.push({ poses, fromRest: !last || !moves || last.poses.length === 1 || reverses(last.endDirection, startDirection), endDirection: direction, point });
  return poses.at(-1)!;
}

const linearTo = (heading: number): Rule => (s, start) => start + turn(start, heading) * s;

/** Straight lines through the points, with each corner rounded. `first`: which waypoint the first one is. Returns where the path ends. */
function waypoints(path: Segment[], first: number, start: P, points: P[]): P {
  let end = start;
  points.forEach((corner, i) => {
    const line = (to: P) => { const a = end; end = append(path, first + i, a, t => mix(a, to, t), linearTo(to.h)); };
    const before = points[i - 1] ?? end, after = points[i + 1] ?? corner;
    const cut = Math.min(LOOKAHEAD, dist(before, corner) / 2, dist(corner, after) / 2);
    if (cut < SAME_POINT || reverses(angle(before, corner), angle(corner, after))) return line(corner);
    const a = lerp(corner, before, cut / dist(corner, before)), b = lerp(corner, after, cut / dist(corner, after));
    if (dist(end, a) >= SAME_POINT) line(a);
    end = append(path, first + i, end, t => mix(mix(a, corner, t), mix(corner, b, t), t), s => (s < 0.5 ? lerp(a, corner, 2 * s) : lerp(corner, b, 2 * s - 1)).h);
  });
  return end;
}

/** Not the default: neither a straight line nor an even turn. */
export const isShaped = (w: Waypoint): boolean => w.curve !== undefined || w.heading !== undefined;

const RULES: Record<NonNullable<Waypoint["heading"]>, (heading: number) => Rule> = {
  constant: heading => () => heading,
  tangent: () => (_s, _start, direction) => direction,
  reverse: () => (_s, _start, direction) => direction + Math.PI,
};

/** The path the exported setPath builds: each run of plain points with waypoints(), every other one with a lineTo, bezierTo or splineTo of its own. */
function shaped(start: P, points: Waypoint[]): Segment[] {
  const path: Segment[] = [], pedro = ({ x, y, deg }: Pose) => toPedro({ x, y, theta: toRad(deg) });
  let end = start;
  for (let i = 0; i < points.length; i++) {
    const w = points[i]!, to = pedro(w), from = end;
    if (!isShaped(w)) {
      let n = i + 1;
      while (n < points.length && !isShaped(points[n]!)) n++;
      end = waypoints(path, i, from, points.slice(i, n).map(pedro));
      i = n - 1;
      continue;
    }
    const all = [from, ...(w.curve ? w.bends ?? [] : []).map(b => pedro({ ...b, deg: 0 })), to];
    let curve = bezier(all);
    if (w.curve === "spline") {
      const last = path.at(-1), next = all.slice(1).find(q => dist(q, from) > SAME_POINT) ?? to, ahead = angle(from, next);
      curve = spline(last && last.poses.length > 1 && !reverses(last.endDirection, ahead) ? last.endDirection : ahead, all);
    }
    end = append(path, i, from, curve, w.heading ? RULES[w.heading](to.h) : linearTo(to.h));
  }
  return path;
}

/** Where a drive of the followPath follower plans to be, about every inch, for each of its points: on its way there, and there last. */
export function planPath(start: Pose, points: Waypoint[]): Pose[][] {
  const out = points.map((): Pose[] => []);
  for (const { poses, point } of shaped(toPedro({ x: start.x, y: start.y, theta: toRad(start.deg) }), points)) out[point]!.push(...poses.map(fromPedro));
  return out;
}

// ---- DriveFeedforward and Profile

const toWheels = ({ vx, vy, omega }: Speeds): number[] => { const t = LEVER_ARM * omega; return [vx - vy - t, vx + vy + t, vx + vy - t, vx - vy + t]; };
const largest = (wheels: number[]) => Math.max(...wheels.map(Math.abs));
/** setSpeedScale of the path being worked on. As on the robot every path shares the limits, and they are only lower while this one is updated. */
let scale = 1;
function scaled<T>(to: number, work: () => T): T { scale = to; try { return work(); } finally { scale = 1; } }
const maxSpeed = (direction: Speeds) => scale * SPEED_FRACTION * (VOLTS - KS) / (KV * largest(toWheels(direction)));
const maxAccel = (direction: Speeds, speed: number) => {
  const wheel = largest(toWheels(direction));
  return Math.max(0, Math.min(MAX_ACCEL, (VOLTS - KS - KV * wheel * speed) / KA) / wheel);
};
/** kP times the error, but never faster than it can brake from. */
function approachSpeed(error: number, kP: number, maxDecel: number): number {
  const d = Math.abs(error), lost = maxDecel / kP;
  return Math.sign(error) * (d <= maxDecel / (kP * kP) ? kP * d : Math.sqrt(2 * maxDecel * d - lost * lost));
}

/** Legs that start and end at rest. */
function legsOf(path: Segment[], end: P): Point[][] {
  const legs: P[][] = [];
  for (const { poses, fromRest } of path) {
    if (fromRest || !legs.length) legs.push([]);
    const leg = legs.at(-1)!;
    for (const pose of leg.length ? poses.slice(1) : poses) {
      if (leg.length && dist(pose, leg.at(-1)!) < 1e-6) leg[leg.length - 1] = pose;
      else leg.push(pose);
    }
  }
  return (legs.length ? legs : [[end]]).map(profile);
}

function curvature(poses: P[], at: number): number {
  if (poses.length < 3) return 0;
  const i = Math.max(1, Math.min(poses.length - 2, at)), [a, b, c] = [poses[i - 1]!, poses[i]!, poses[i + 1]!];
  const inX = b.x - a.x, inY = b.y - a.y, outX = c.x - b.x, outY = c.y - b.y, length = (Math.hypot(inX, inY) + Math.hypot(outX, outY)) / 2;
  return length < 1e-9 ? 0 : Math.atan2(inX * outY - inY * outX, inX * outX + inY * outY) / length;
}

/** The speed at every point of a leg. */
function profile(poses: P[]): Point[] {
  const n = poses.length, distance = [0], out: Point[] = poses.map(pose => ({ pose, distance: 0, rate: 0, speed: 0 }));
  if (n === 1) return out;
  for (let i = 1; i < n; i++) distance.push(distance[i - 1]! + dist(poses[i - 1]!, poses[i]!));
  let speed = 0;
  for (let i = n - 1; i >= 0; i--) {
    const from = Math.max(i - 1, 0), to = Math.min(i + 1, n - 1), a = poses[from]!, b = poses[to]!, span = distance[to]! - distance[from]!;
    const rate = turn(a.h, b.h) / span, bend = Math.abs(curvature(poses, i - 1) + curvature(poses, i) + curvature(poses, i + 1)) / 3;
    const direction = toRobot({ vx: (b.x - a.x) / span, vy: (b.y - a.y) / span, omega: rate }, poses[i]!.h);
    const limit = Math.min(scale * MAX_SPEED, maxSpeed(direction), approachSpeed(distance[n - 1]! - distance[i]!, POSITION_KP, MAX_ACCEL), bend > 1e-9 ? Math.sqrt(MAX_ACCEL / bend) : Infinity);
    speed = Math.min(limit, Math.sqrt(speed * speed + 2 * maxAccel(direction, 0) * (distance[to]! - distance[i]!)));
    out[i] = { pose: poses[i]!, distance: distance[i]!, rate, speed };
  }
  return out;
}

// ---- The motors

/** Forward, to the right and clockwise at each wheel (front left, front right, back left, back right), and back. */
const perWheel = ([f, r, c]: number[]) => [f! + r! + c!, f! - r! - c!, f! - r! + c!, f! + r! - c!];
const perAxis = ([a, b, c, d]: number[]) => [(a! + b! + c! + d!) / 4, (a! - b! - c! + d!) / 4, (a! - b! + c! - d!) / 4];

/** V = kS sgn(v) + kV v + kA a, at each wheel. */
export interface MotorModel { kS: number; kV: number; kA: number }
/** What the follower takes the robot for. */
export const AS_TUNED: MotorModel = { kS: KS, kV: KV, kA: KA };
/**
 * The real robot: the fit to the distance it drove in the 21 DriveSysIdTuner runs of 2026-12-24 where it moved, at the volts it had. That is 17.5 mm off (RMS)
 * over 1.5 m, where AS_TUNED is 49.5 mm off. Those runs are all straight forward or backward: strafing and turning are taken to be alike.
 */
export const MEASURED: MotorModel = { kS: 1.19, kV: 0.00448 * MM, kA: 0.00154 * MM };

/** What the motors make of the volts for each wheel. Kept from one drive to the next, so the robot keeps its speed. */
export class Motors {
  /** How fast it goes forward, to the right and clockwise, at the wheels, in in/s. */
  readonly rim = [0, 0, 0];

  constructor(private model = MEASURED) {}

  get moving(): boolean { return this.rim.some(v => v !== 0); }
  stop(): void { this.rim.fill(0); }

  /** Without power the motors float (DriveConstants.DRIVE), so only friction slows the robot down. */
  coast(pose: RobotPose, dt: number): RobotPose {
    const next = this.move(pose, [0, 0, 0, 0], dt);
    if (this.rim.every(v => Math.abs(v) < 1e-6)) this.stop();
    return next;
  }

  move({ x, y, theta }: RobotPose, volts: number[], dt: number): RobotPose {
    const { rim, model: { kS, kV, kA } } = this, h = dt / SUBSTEPS;
    for (let s = 0; s < SUBSTEPS; s++) {
      // Friction acts on each wheel, up to kS and never more than stops it. Per axis it would count up to three times in a curve.
      const speeds = perWheel(rim);
      const left = perAxis(volts.map((v, i) => { const push = v - kV * speeds[i]!; return push - clamp(push + kA * speeds[i]! / h, kS); }));
      for (let i = 0; i < 3; i++) rim[i]! += left[i]! / kA * h;
      x += (Math.cos(theta) * rim[0]! - Math.sin(theta) * rim[1]!) * h * MM;
      y += (Math.sin(theta) * rim[0]! + Math.cos(theta) * rim[1]!) * h * MM;
      theta += rim[2]! / LEVER_ARM * h;
    }
    return { x, y, theta };
  }
}

type StepResult = { pose: RobotPose; done: boolean; timedOut: boolean };

// ---- PurePursuitController and Follower

const PURE_TURN: Speeds = { vx: 0, vy: 0, omega: 1 };

export class FollowPath {
  private legs: Point[][] = [];
  private leg = 0;
  private index = 0;
  private command: Speeds | null = null; // the field velocity last asked for
  private elapsed = 0;

  constructor(start: RobotPose, points: Waypoint[], private timeoutMs: number, private speed = 1, private motors = new Motors()) { scaled(speed, () => this.plan(start, points)); }

  private plan(start: RobotPose, points: Waypoint[]): void {
    if (points.some(isShaped)) { this.legs = legsOf(shaped(toPedro(start), points), toPedro(start)); return; } // setPath, always from the robot
    const to = points.map(w => toPedro({ x: w.x, y: w.y, theta: toRad(w.deg) })), here = toPedro(start), away = !to[0] || dist(here, to[0]) > POSITION_TOLERANCE;
    const from = away ? here : to[0]!;
    const path: Segment[] = [];
    waypoints(path, 0, from, away ? to : to.slice(1));
    this.legs = legsOf(path, from);
  }

  step(pose: RobotPose, dtMs: number): StepResult {
    const dt = dtMs / 1000, volts = scaled(this.speed, () => this.control(toPedro(pose), dt)), timedOut = !!volts && this.elapsed > this.timeoutMs;
    this.elapsed += dtMs;
    if (!volts || timedOut) return { pose: { ...pose }, done: true, timedOut };
    return { pose: this.motors.move(pose, volts, dt), done: false, timedOut: false };
  }

  /** The volts for each wheel, or null once it is there. */
  private control(pose: P, dt: number): number[] | null {
    const points = this.legs[this.leg]!, end = points.at(-1)!, far = (i: number) => dist(pose, points[i]!.pose);
    while (this.index + 1 < points.length && far(this.index + 1) <= far(this.index)) this.index++;
    const reach = points[this.index]!.distance + LOOKAHEAD;
    for (let i = this.index + 1; i < points.length && points[i]!.distance <= reach; i++) if (far(i) <= far(this.index)) this.index = i;
    const closest = points[this.index]!, ending = end.distance - closest.distance <= LOOKAHEAD;
    let ahead = ending ? points.length - 1 : this.index;
    while (ahead < points.length - 1 && points[ahead]!.distance < closest.distance + LOOKAHEAD
      && dist(closest.pose, points[ahead + 1]!.pose) >= dist(closest.pose, points[ahead]!.pose)) ahead++;
    const target = points[ahead]!.pose, toTarget = dist(pose, target);
    const direction = toTarget < 1e-6 ? { vx: 0, vy: 0, omega: 0 }
      : toRobot({ vx: (target.x - pose.x) / toTarget, vy: (target.y - pose.y) / toTarget, omega: ending ? 0 : closest.rate }, pose.h);

    const { rim } = this.motors, now: Speeds = { vx: rim[0]!, vy: -rim[1]!, omega: -rim[2]! / LEVER_ARM };
    const last = this.command ? toRobot(this.command, pose.h) : now, lastSpeed = Math.max(0, last.vx * direction.vx + last.vy * direction.vy);
    const limit = ending ? Math.min(scale * MAX_SPEED, approachSpeed(toTarget, POSITION_KP, MAX_ACCEL)) : closest.speed;
    const speed = Math.min(limit, lastSpeed + maxAccel(direction, lastSpeed) * dt), accel = clamp((speed - lastSpeed) / dt, MAX_ACCEL);
    const dx = direction.vx * speed - last.vx, dy = direction.vy * speed - last.vy, change = Math.hypot(dx, dy), most = Math.SQRT2 * MAX_ACCEL * dt, share = change > most ? most / change : 1;

    const headingError = turn(pose.h, (ending ? end : closest).pose.h);
    const omega = clamp(speed * direction.omega + approachSpeed(headingError, HEADING_KP, maxAccel(PURE_TURN, 0)), maxSpeed(PURE_TURN));
    const want: Speeds = { vx: last.vx + dx * share, vy: last.vy + dy * share, omega };
    this.command = toRobot(want, -pose.h);

    if (ending && toTarget < POSITION_TOLERANCE && Math.abs(headingError) < HEADING_TOLERANCE
      && Math.hypot(now.vx, now.vy) < POSITION_KP * POSITION_TOLERANCE && Math.abs(now.omega) < HEADING_KP * HEADING_TOLERANCE) {
      if (this.leg === this.legs.length - 1) return null;
      this.leg++;
      this.index = 0;
    }

    const push = toWheels({ vx: direction.vx * accel, vy: direction.vy * accel, omega: 0 });
    const off = toWheels({ vx: want.vx - now.vx, vy: want.vy - now.vy, omega: want.omega - now.omega });
    const volts = toWheels(want).map((v, i) => KS * clamp(v / FRICTION_FADES_BELOW, 1) + KV * v + KA * push[i]! + VELOCITY_KP * off[i]!), top = largest(volts);
    return top > VOLTS ? volts.map(v => v * VOLTS / top) : volts;
  }
}

// ---- MoveStraightPIDAction

/** Its gains. D is for an error that changes by 1 mm in a ms. */
const P_XY = 1 / 350, D_XY = 1 / 200, S_XY = 0.06, P_ANGLE = 1 / toRad(90), S_ANGLE = 0.005, MAX_POWER = 0.7, CLOSE_MM = 10;

/** MoveStraightPIDAction with setFinishOnPass(true): straight along the way it faces, and done once it is there or past it. */
export class MoveStraight {
  private target: RobotPose;
  private elapsed = 0;
  private was: [number, number] | null = null;

  constructor(start: RobotPose, private mm: number, private timeoutMs: number, private motors = new Motors()) {
    this.target = { x: start.x + mm * Math.cos(start.theta), y: start.y + mm * Math.sin(start.theta), theta: start.theta };
  }

  step(pose: RobotPose, dtMs: number): StepResult {
    const dx = this.target.x - pose.x, dy = this.target.y - pose.y, cos = Math.cos(pose.theta), sin = Math.sin(pose.theta);
    const x = cos * dx + sin * dy, y = -sin * dx + cos * dy, round = turn(pose.theta, this.target.theta), timedOut = this.elapsed > this.timeoutMs;
    if (timedOut || x * Math.sign(this.mm) < CLOSE_MM) return { pose: { ...pose }, done: true, timedOut };
    const pid = (error: number, before: number | undefined) => P_XY * error + D_XY * (before === undefined ? 0 : (error - before) / dtMs) + S_XY * Math.sign(error);
    const powers = [pid(x, this.was?.[0]), pid(y, this.was?.[1]), P_ANGLE * round + S_ANGLE * Math.sign(round)], top = powers.reduce((sum, p) => sum + Math.abs(p), 0);
    this.was = [x, y];
    this.elapsed += dtMs;
    return { pose: this.motors.move(pose, perWheel(powers.map(p => p * VOLTS * Math.min(1, MAX_POWER / top))), dtMs / 1000), done: false, timedOut: false };
  }
}
