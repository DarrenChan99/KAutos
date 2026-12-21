import { Vec, toRad, wrapDeg, toDeg } from "../field/geom";
import type { RobotParams } from "../field/robot";

export interface RobotPose { x: number; y: number; theta: number } // theta in radians

/** Real AdaptivePurePursuitAction only finishes below this speed (mm/s). */
const DONE_SPEED_MMPS = 150;

type Wp = { x: number; y: number; deg: number };
type Opts = { finalRadiusMm: number; angleLockDeg: number; timeoutMs: number; straight?: boolean };

/** Pure-pursuit holonomic follower: translates at the lookahead point, turns independently. */
export class DriveFollower {
  readonly trail: Vec[] = [];
  readonly plannedStart: RobotPose;
  private pts: Vec[];
  private cum: number[] = [0];
  private degs: number[];
  private L: number;
  private s = 0;
  private v = 0;
  private elapsed = 0;

  constructor(start: RobotPose, waypoints: Wp[], private r: RobotParams, private o: Opts) {
    this.plannedStart = { ...start };
    this.pts = [{ x: start.x, y: start.y }, ...waypoints];
    for (let i = 1; i < this.pts.length; i++) {
      const a = this.pts[i - 1]!, b = this.pts[i]!;
      this.cum.push(this.cum[i - 1]! + Math.hypot(b.x - a.x, b.y - a.y));
    }
    this.L = this.cum[this.cum.length - 1]!;
    const startDeg = toDeg(start.theta);
    this.degs = o.straight ? this.pts.map(() => startDeg) : [startDeg, ...waypoints.map(w => w.deg)];
  }

  private at(arc: number): Vec {
    const { pts, cum } = this;
    for (let i = 1; i < pts.length; i++) {
      if (arc <= cum[i]! || i === pts.length - 1) {
        const a = pts[i - 1]!, b = pts[i]!, l = cum[i]! - cum[i - 1]!;
        const t = l === 0 ? 1 : Math.min(1, Math.max(0, (arc - cum[i - 1]!) / l));
        return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
      }
    }
    return pts[0]!;
  }

  /** Advance s to the closest forward point within a short window; returns that projection. */
  private project(p: Vec): Vec {
    const { pts, cum } = this;
    let best = this.at(this.s), bestD = Math.hypot(p.x - best.x, p.y - best.y), bestS = this.s;
    for (let i = 1; i < pts.length; i++) {
      if (cum[i]! < this.s) continue;
      if (cum[i - 1]! > this.s + 2 * this.r.lookahead) break;
      const a = pts[i - 1]!, b = pts[i]!, dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      if (l2 === 0) continue;
      let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
      t = Math.min(1, Math.max(0, t));
      const arc = cum[i - 1]! + t * Math.sqrt(l2);
      if (arc < this.s) continue;
      const q = { x: a.x + t * dx, y: a.y + t * dy }, d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d < bestD) { best = q; bestD = d; bestS = arc; }
    }
    this.s = bestS;
    return best;
  }

  step(pose: RobotPose, dtMs: number): { pose: RobotPose; done: boolean; timedOut: boolean } {
    const dt = dtMs / 1000, { r, o } = this;
    this.elapsed += dtMs;
    // Finish check on the incoming pose and last commanded speed (as the Java action checks before updating).
    const finalPt = this.pts[this.pts.length - 1]!;
    const lockErr = Math.abs(wrapDeg(this.degs[this.degs.length - 1]! - toDeg(pose.theta)));
    if (Math.hypot(pose.x - finalPt.x, pose.y - finalPt.y) <= o.finalRadiusMm && this.v < DONE_SPEED_MMPS && lockErr <= o.angleLockDeg) {
      this.trail.push({ x: pose.x, y: pose.y });
      return { pose: { ...pose }, done: true, timedOut: false };
    }
    const proj = this.project(pose);
    const rem = this.L - this.s + Math.hypot(pose.x - proj.x, pose.y - proj.y);
    const tgt = this.at(Math.min(this.s + r.lookahead, this.L));
    this.v = Math.min(r.vMax, this.v + r.aMax * dt, Math.sqrt(2 * r.aMax * Math.max(rem - o.finalRadiusMm / 2, 0)));

    let x = pose.x, y = pose.y;
    const dx = tgt.x - x, dy = tgt.y - y, d = Math.hypot(dx, dy);
    if (d > 1e-9) {
      const m = Math.min(this.v * dt, d); // never past the target (so never past the final point)
      x += (dx / d) * m; y += (dy / d) * m;
    }

    // heading of the waypoint that ends the segment containing s
    let k = Math.min(1, this.degs.length - 1);
    while (k < this.degs.length - 1 && this.s >= this.cum[k]!) k++;
    const err = wrapDeg(this.degs[k]! - toDeg(pose.theta));
    const step = Math.min(Math.abs(toRad(err)), r.omegaMax * dt);
    const theta = pose.theta + Math.sign(err) * step;
    const next = { x, y, theta };
    this.trail.push({ x, y });

    const timedOut = this.elapsed >= o.timeoutMs;
    return { pose: next, done: timedOut, timedOut };
  }
}
