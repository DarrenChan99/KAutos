import type { Project } from "../model/types";
import { distPointSeg, obbCorners, obbOverlapsRect, toDeg, toRad } from "../field/geom";
import type { RobotPose } from "./follower";

export interface Ball { id: string; x: number; y: number; source: "garden"; taken: boolean }
export interface SimEvent { t: number; stepId: string; type: "shot" | "tip" | "collect" | "flower"; cell?: "A" | "B"; balls?: number; ballId?: string; wasted?: number }

export interface Mech { front: { down: boolean; running: boolean }; back: { down: boolean; running: boolean }; arm: "UP" | "HOVER" | "DOWN" }

const PRELOAD = 4;
const TIP_POINTS = 20, LEAVE_POINTS = 3, PARK_POINTS = 5, WALL_TOUCH_MM = 10;

export class World {
  pose: RobotPose;
  held = PRELOAD;
  balls: Ball[];
  flowerBalls: Record<1 | 2 | 3 | 4, number> = { 1: 4, 2: 4, 3: 4, 4: 4 };
  hive: { up: "A" | "B"; count: number; tips: number } = { up: "A", count: 0, tips: 0 };
  events: SimEvent[] = [];
  mech: Mech = { front: { down: false, running: false }, back: { down: false, running: false }, arm: "UP" };

  constructor(private p: Project) {
    this.pose = { x: p.start.x, y: p.start.y, theta: toRad(p.start.deg) };
    this.balls = p.field.gardenBalls.map((b, i) => ({ id: `garden${i + 1}`, x: b.x, y: b.y, source: "garden", taken: false }));
  }

  /** Every garden ball within captureReach of a running mouth segment, until capacity. */
  collect(t: number, stepId: string): void {
    const r = this.p.robot, { x, y, theta } = this.pose;
    const hx = Math.cos(theta), hy = Math.sin(theta), w = r.mouthWidth / 2;
    for (const side of ["front", "back"] as const) {
      if (!this.mech[side].running) continue;
      const k = side === "front" ? r.mouthOffset : -r.mouthOffset, cx = x + k * hx, cy = y + k * hy;
      const a = { x: cx + hy * w, y: cy - hx * w }, b = { x: cx - hy * w, y: cy + hx * w };
      for (const ball of this.balls) {
        if (this.held >= r.capacity) return;
        if (ball.taken || distPointSeg(ball, a, b) > r.captureReach) continue;
        ball.taken = true;
        this.held++;
        this.events.push({ t, stepId, type: "collect", ballId: ball.id });
      }
    }
  }

  /** All held balls go to `cell`; the HIVE tips at the threshold; balls into the down Cell are wasted. */
  shoot(t: number, stepId: string, cell: "A" | "B"): void {
    const n = this.held, h = this.hive;
    let wasted = 0, tips = 0;
    this.held = 0;
    for (let i = 0; i < n; i++) {
      if (cell !== h.up) { wasted++; continue; }
      if (++h.count >= this.p.robot.tipThreshold) {
        h.count = 0; h.tips++; tips++;
        h.up = h.up === "A" ? "B" : "A";
      }
    }
    this.events.push({ t, stepId, type: "shot", cell, balls: n, wasted });
    for (let i = 0; i < tips; i++) this.events.push({ t, stepId, type: "tip", cell });
  }

  takeFlower(t: number, stepId: string, flower: 1 | 2): void {
    const n = Math.min(this.p.robot.capacity - this.held, this.flowerBalls[flower]);
    this.flowerBalls[flower] -= n;
    this.held += n;
    this.events.push({ t, stepId, type: "flower", balls: n });
  }

  /** "auto": Cell A when the robot is on the audience half (y > size / 2), as SharedData.getTargetPoint(). */
  resolveTarget(target: "auto" | "A" | "B"): "A" | "B" {
    return target !== "auto" ? target : this.pose.y > this.p.field.size / 2 ? "A" : "B";
  }

  score(): { tips: number; leave: number; park: number; total: number } {
    const { robot, field } = this.p, s = field.size;
    const corners = obbCorners(this.pose.x, this.pose.y, toDeg(this.pose.theta), robot.length, robot.width);
    const touches = corners.some(c => Math.min(c.x, c.y, s - c.x, s - c.y) <= WALL_TOUCH_MM);
    const tips = this.hive.tips * TIP_POINTS;
    const leave = touches ? 0 : LEAVE_POINTS;
    const park = obbOverlapsRect(corners, field.loadingZone) ? PARK_POINTS : 0;
    return { tips, leave, park, total: tips + leave + park };
  }
}
