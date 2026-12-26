import { toRad, wrapDeg, toDeg } from "../field/geom";
import type { RobotPose } from "./follower";

/*
 * The robot's FollowPathAction: Path, PurePursuitController, DriveFeedforward and HolonomicDrive of its `pursuit` package, line for line,
 * on a robot whose motors obey the model those are tuned with. tests/fixtures/followPath.json has what the Java itself does.
 */

/** DriveConstants, with the wheelbase and track width of PurePursuitConfig. Change them here when they change on the robot. */
const KS = 1.76, KV = 0.00434, KA = 0.001, LOOKAHEAD = 150, MAX_ACCEL = 4300, POSITION_TOLERANCE = 50, HEADING_TOLERANCE = toRad(5), MAX_SPEED = 2000;
const VELOCITY_KP = 0.008, POSITION_KP = 5, HEADING_KP = 5, SPEED_FRACTION = 0.8, VOLTS = 12, SPACING = 25;
const LEVER_ARM = (232.414 + 264.03) / 2;
const KS_FADES_BELOW = 50, SAME_POINT = 1;
/** Steps of the motor model in each tick. */
const SUBSTEPS = 20;

type P = RobotPose;
interface Speeds { vx: number; vy: number; omega: number }
/** `rate`: heading change per mm. `speed`: the fastest it may pass here and still brake for what follows. */
interface Point { pose: P; distance: number; rate: number; speed: number }

const dist = (a: P, b: P) => Math.hypot(b.x - a.x, b.y - a.y);
const wrap = (rad: number) => toRad(wrapDeg(toDeg(rad)));
const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));
const lerp = (a: P, b: P, t: number): P => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, theta: a.theta + wrap(b.theta - a.theta) * t });
const toRobot = (v: Speeds, theta: number): Speeds => {
  const cos = Math.cos(theta), sin = Math.sin(theta);
  return { vx: cos * v.vx + sin * v.vy, vy: -sin * v.vx + cos * v.vy, omega: v.omega };
};

const toWheels = ({ vx, vy, omega }: Speeds): number[] => { const turn = LEVER_ARM * omega; return [vx + vy + turn, vx - vy - turn, vx - vy + turn, vx + vy - turn]; };
const largest = (wheels: number[]) => Math.max(...wheels.map(Math.abs));
const maxSpeed = (direction: Speeds) => SPEED_FRACTION * (VOLTS - KS) / (KV * largest(toWheels(direction)));
const maxAccel = (direction: Speeds, speed: number) => {
  const wheel = largest(toWheels(direction));
  return Math.max(0, Math.min(MAX_ACCEL, (VOLTS - KS - KV * wheel * speed) / KA) / wheel);
};
/** kP times the error, but never faster than it can brake from. */
function approachSpeed(error: number, kP: number, maxDecel: number): number {
  const d = Math.abs(error), lost = maxDecel / kP;
  return Math.sign(error) * (d <= maxDecel / (kP * kP) ? kP * d : Math.sqrt(2 * maxDecel * d - lost * lost));
}

const stationary = (pose: P): Point[] => [{ pose, distance: 0, rate: 0, speed: 0 }];

/** Legs that start and end at rest. A new one starts where the path turns in place or reverses. */
function legsOf(points: P[]): Point[][] {
  const legs: Point[][] = [];
  let leg = [points[0]!];
  const close = () => { if (leg.length >= 2) legs.push(profile(sample(leg))); };
  for (let i = 1; i < points.length; i++) {
    const last = points[i - 1]!, next = points[i]!, inPlace = dist(last, next) < SAME_POINT, before = leg.at(-2);
    if (inPlace || (before && (last.x - before.x) * (next.x - last.x) + (last.y - before.y) * (next.y - last.y) < 0)) {
      close();
      leg = inPlace ? [] : [last];
      if (inPlace) legs.push(stationary(next));
    }
    leg.push(next);
  }
  close();
  return legs.length ? legs : [stationary(points[0]!)];
}

/** Straight runs joined by a rounded cut at each corner. */
function sample(points: P[]): P[] {
  const out: P[] = [], end = points.at(-1)!;
  const line = (a: P, b: P) => { const n = Math.ceil(dist(a, b) / SPACING); for (let k = 0; k < n; k++) out.push(lerp(a, b, k / n)); };
  let from = points[0]!;
  for (let i = 1; i < points.length - 1; i++) {
    const before = points[i - 1]!, corner = points[i]!, after = points[i + 1]!, cut = Math.min(LOOKAHEAD, dist(before, corner) / 2, dist(corner, after) / 2);
    const a = lerp(corner, before, cut / dist(corner, before)), b = lerp(corner, after, cut / dist(corner, after)), n = Math.ceil((dist(a, corner) + dist(corner, b)) / SPACING);
    line(from, a);
    for (let k = 0; k < n; k++) {
      const t = k / n, { theta } = t < 0.5 ? lerp(a, corner, 2 * t) : lerp(corner, b, 2 * t - 1);
      out.push({ ...lerp(lerp(a, corner, t), lerp(corner, b, t), t), theta });
    }
    from = b;
  }
  line(from, end);
  return [...out, end];
}

function profile(samples: P[]): Point[] {
  const n = samples.length, distance = [0], raw = new Array<number>(n).fill(0), out = samples.map(stationary).flat();
  for (let i = 1; i < n; i++) distance.push(distance[i - 1]! + dist(samples[i - 1]!, samples[i]!));
  for (let i = 1; i < n - 1; i++) {
    const [a, b, c] = [samples[i - 1]!, samples[i]!, samples[i + 1]!], sides = dist(a, b) * dist(b, c) * dist(c, a);
    raw[i] = sides < 1e-9 ? 0 : 2 * ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / sides;
  }
  out[n - 1]!.distance = distance[n - 1]!;
  for (let i = n - 2; i >= 0; i--) {
    const j = Math.max(i - 1, 0), a = samples[j]!, b = samples[i + 1]!, span = distance[i + 1]! - distance[j]!;
    const curvature = Math.abs(raw[j]! + raw[i]! + raw[i + 1]!) / 3, rate = wrap(b.theta - a.theta) / span;
    const direction = toRobot({ vx: (b.x - a.x) / span, vy: (b.y - a.y) / span, omega: rate }, samples[i]!.theta);
    const cap = Math.min(MAX_SPEED, maxSpeed(direction), approachSpeed(distance[n - 1]! - distance[i]!, POSITION_KP, MAX_ACCEL), curvature > 1e-9 ? Math.sqrt(MAX_ACCEL / curvature) : Infinity);
    const speed = Math.min(cap, Math.sqrt(out[i + 1]!.speed ** 2 + 2 * maxAccel(direction, 0) * (distance[i + 1]! - distance[i]!)));
    out[i] = { pose: samples[i]!, distance: distance[i]!, rate, speed };
  }
  return out;
}

const PURE_TURN: Speeds = { vx: 0, vy: 0, omega: 1 };

export class FollowPath {
  private legs: Point[][];
  private leg = 0;
  private index = 0;
  private speed = 0;
  private elapsed = 0;
  private rim = [0, 0, 0]; // how fast it goes forward, sideways and round, at the wheels

  constructor(start: RobotPose, waypoints: { x: number; y: number; deg: number }[], private timeoutMs: number) {
    const points = waypoints.map(w => ({ x: w.x, y: w.y, theta: toRad(w.deg) }));
    this.legs = legsOf(!points[0] || dist(start, points[0]) > POSITION_TOLERANCE ? [{ ...start }, ...points] : points);
  }

  step(pose: RobotPose, dtMs: number): { pose: RobotPose; done: boolean; timedOut: boolean } {
    const dt = dtMs / 1000, volts = this.control(pose, dt);
    this.elapsed += dtMs;
    if (!volts) return { pose: { ...pose }, done: true, timedOut: false };
    const timedOut = this.elapsed >= this.timeoutMs;
    return { pose: this.move(pose, volts, dt), done: timedOut, timedOut };
  }

  /** The volts for each wheel, or null once it is there. */
  private control(pose: P, dt: number): number[] | null {
    const points = this.legs[this.leg]!, end = points.at(-1)!;
    while (points[this.index + 1] && dist(pose, points[this.index + 1]!.pose) <= dist(pose, points[this.index]!.pose)) this.index++;
    const closest = points[this.index]!, ending = end.distance - closest.distance <= LOOKAHEAD;
    const target = ending ? end : points.find((p, i) => i >= this.index && p.distance >= closest.distance + LOOKAHEAD) ?? end, far = dist(pose, target.pose);
    const direction = far < 1e-6 ? { vx: 0, vy: 0, omega: 0 }
      : toRobot({ vx: (target.pose.x - pose.x) / far, vy: (target.pose.y - pose.y) / far, omega: ending ? 0 : closest.rate }, pose.theta);

    const limit = ending ? approachSpeed(far, POSITION_KP, MAX_ACCEL) : closest.speed;
    const next = Math.min(limit, this.speed + maxAccel(direction, this.speed) * dt), accel = clamp((next - this.speed) / dt, MAX_ACCEL);
    this.speed = next;
    const headingError = wrap((ending ? end : closest).pose.theta - pose.theta);
    const omega = clamp(next * direction.omega + approachSpeed(headingError, HEADING_KP, maxAccel(PURE_TURN, 0)), maxSpeed(PURE_TURN));

    const now: Speeds = { vx: this.rim[0]!, vy: this.rim[1]!, omega: this.rim[2]! / LEVER_ARM };
    if (ending && far < POSITION_TOLERANCE && Math.abs(headingError) < HEADING_TOLERANCE
      && Math.hypot(now.vx, now.vy) < POSITION_KP * POSITION_TOLERANCE && Math.abs(now.omega) < HEADING_KP * HEADING_TOLERANCE) {
      if (this.leg === this.legs.length - 1) return null;
      this.leg++;
      this.index = 0;
    }

    const want = { vx: direction.vx * next, vy: direction.vy * next, omega };
    const wheels = toWheels(want), push = toWheels({ vx: direction.vx * accel, vy: direction.vy * accel, omega: 0 });
    const off = toWheels({ vx: want.vx - now.vx, vy: want.vy - now.vy, omega: want.omega - now.omega });
    const volts = wheels.map((v, i) => KS * clamp(v / KS_FADES_BELOW, 1) + KV * v + KA * push[i]! + VELOCITY_KP * off[i]!), top = largest(volts);
    return top > VOLTS ? volts.map(v => v * VOLTS / top) : volts;
  }

  /** What the motors make of it. */
  private move(pose: P, [a, b, c, d]: number[], dt: number): P {
    const axes = [(a! + b! + c! + d!) / 4, (a! - b! - c! + d!) / 4, (a! - b! + c! - d!) / 4], { rim } = this, h = dt / SUBSTEPS;
    let { x, y, theta } = pose;
    for (let s = 0; s < SUBSTEPS; s++) {
      axes.forEach((volts, i) => {
        const was = rim[i]!, drag = was === 0 ? clamp(volts, KS) : KS * Math.sign(was), now = was + (volts - drag - KV * was) / KA * h;
        rim[i] = was * now < 0 && Math.abs(volts) <= KS ? 0 : now;
      });
      x += (Math.cos(theta) * rim[0]! - Math.sin(theta) * rim[1]!) * h;
      y += (Math.sin(theta) * rim[0]! + Math.cos(theta) * rim[1]!) * h;
      theta += rim[2]! / LEVER_ARM * h;
    }
    return { x, y, theta };
  }
}
