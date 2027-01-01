import type { Project } from "../model/types";
import { distPointSeg, obbCorners, obbOverlapsRect, toDeg, toRad, type Vec } from "../field/geom";
import type { RobotPose } from "./follower";
import { Motors } from "./pursuit";

export interface Ball { id: string; x: number; y: number; source: "garden" | "pollen"; taken: boolean }
export interface SimEvent { t: number; stepId: string; type: "shot" | "tip" | "collect" | "flower" | "look"; cell?: "A" | "B"; balls?: number; ballId?: string; wasted?: number; missed?: number; up?: "A" | "B"; far?: true; misread?: true } // up: what a look saw, absent when the camera saw nothing; far: from too far away to trust it
/** One ball in the air. `ball` counts from 0 within its step; `from` is where the robot was. */
export interface Launch { stepId: string; ball: number; leaveT: number; landT: number; cell: "A" | "B"; from: Vec; result: "in" | "miss" | "wasted" }

export interface Mech { front: { down: boolean; running: boolean }; back: { down: boolean; running: boolean; partly?: boolean }; arm: "UP" | "HOVER" | "DOWN" } // partly: a flower raised it a little and the robot still takes it as down, so lowering it does nothing until it has been raised

const PRELOAD = 4;
export const TIP_POINTS = 20;
const LEAVE_POINTS = 3, PARK_POINTS = 5, WALL_TOUCH_MM = 10;

export const other = (cell: "A" | "B"): "A" | "B" => cell === "A" ? "B" : "A";

export class World {
  pose: RobotPose;
  readonly motors = new Motors();
  driven = false;                      // a drive moved the robot this tick
  clamp?: () => void;                  // keeps the robot out of the Flower it was last pushed into
  held: number;
  balls: Ball[];
  flowerBalls: Record<1 | 2 | 3 | 4, number> = { 1: 4, 2: 4, 3: 4, 4: 4 };
  /** `need`: how many balls tip the up Cell. */
  hive: { up: "A" | "B"; count: number; need: number; tips: number };
  /** The robot's own answer for the up Cell. The exported OpMode starts by assuming A; only a look changes it here. `look`: the one that did. */
  known: { up: "A" | "B"; why: "reading" | "oldReading" | "noReading"; look?: string } = { up: "A", why: "noReading" };
  events: SimEvent[] = [];
  launches: Launch[] = [];
  private flying: Launch[] = [];
  private firing = new Map<string, "A" | "B">(); // shoot steps that have fired and have no totals yet
  private claimed = 0;                 // held balls a running shot will fire
  mech: Mech = { front: { down: false, running: false }, back: { down: false, running: false }, arm: "UP" };

  constructor(private p: Project) {
    this.hive = { up: "A", count: 0, need: p.robot.firstTipThreshold, tips: 0 };
    this.held = Math.min(PRELOAD, p.robot.capacity);
    this.pose = { x: p.start.x, y: p.start.y, theta: toRad(p.start.deg) };
    const loose = (source: Ball["source"], at: Vec[]) => at.map(({ x, y }, i): Ball => ({ id: `${source}${i + 1}`, x, y, source, taken: false }));
    this.balls = [...loose("garden", p.field.gardenBalls), ...loose("pollen", p.pollen ?? [])];
  }

  /** Moves the robot on by its own speed, unless a drive has moved it this tick. The walls stop it. */
  coast(dtMs: number): void {
    if (!this.driven && this.motors.moving) {
      const was = this.pose, next = this.motors.coast(was, dtMs / 1000), now = this.outside(next);
      if (now > 0 && now > this.outside(was)) this.motors.stop();
      else { this.pose = next; this.hold(); }
    }
    this.driven = false;
  }

  /** Puts the robot back out of what it is pushed against, which also stops it. */
  hold(): void {
    const { x, y } = this.pose;
    this.clamp?.();
    if (this.pose.x !== x || this.pose.y !== y) this.motors.stop();
  }

  /** How far the footprint at a pose reaches past the walls. */
  private outside({ x, y, theta }: RobotPose): number {
    const { robot, field: { size } } = this.p;
    return Math.max(...obbCorners(x, y, toDeg(theta), robot.length, robot.width).map(c => Math.max(-c.x, -c.y, c.x - size, c.y - size)));
  }

  /** Every loose ball within captureReach of a running mouth segment, until capacity. */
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

  /** The balls a shot starting to feed will fire: all that are held and not already another shot's. */
  claim(): number {
    const n = this.held - this.claimed;
    this.claimed = this.held;
    return n;
  }

  launch(l: Omit<Launch, "from" | "result">, miss: boolean): void {
    const ball: Launch = { ...l, from: { x: this.pose.x, y: this.pose.y }, result: miss ? "miss" : "in" };
    this.launches.push(ball);
    this.flying.push(ball);
    this.firing.set(l.stepId, l.cell);
  }

  /** Balls due by `t` leave `held` and count. The HIVE tips at the threshold; balls into the down Cell are wasted. */
  land(t: number): void {
    const h = this.hive;
    this.flying = this.flying.filter(l => {
      if (l.landT > t) return true;
      this.held--;
      this.claimed--;
      if (l.result === "miss") return false;
      if (l.cell !== h.up) l.result = "wasted";
      else if (++h.count >= h.need) {
        h.count = 0; h.need = this.p.robot.tipThreshold; h.tips++;
        h.up = other(h.up);
        this.events.push({ t, stepId: l.stepId, type: "tip", cell: l.cell });
      }
      return false;
    });
  }

  /** The step's totals, once its last ball has landed. */
  endShot(t: number, stepId: string, cell: "A" | "B"): void {
    const mine = this.launches.filter(l => l.stepId === stepId), count = (r: Launch["result"]) => mine.filter(l => l.result === r).length;
    this.firing.delete(stepId);
    this.events.push({ t, stepId, type: "shot", cell, balls: mine.length, wasted: count("wasted"), missed: count("miss") });
  }

  /** Totals for shots cut by force park, each once its last ball is down, or at the end of the run (`last`). */
  endCutShots(t: number, last: boolean): void {
    for (const [id, cell] of [...this.firing]) if (last || !this.flying.some(l => l.stepId === id)) this.endShot(t, id, cell);
  }

  /** The robot takes a frame without the Cell's tag as "the other Cell is up", at any range: `misread` is that happening to a far Cell that is up. */
  look(t: number, stepId: string, cell: "A" | "B", o: { sees: boolean; misread: boolean }): void {
    const { cellA, cellB } = this.p.field, to = cell === "A" ? cellA : cellB;
    const far = Math.hypot(to.x - this.pose.x, to.y - this.pose.y) > this.p.robot.hiveLookMaxMm, misread = o.misread && far && this.hive.up === cell;
    const up = misread ? other(cell) : this.hive.up;
    if (o.sees) this.known = { up, why: "reading", look: stepId };
    else if (this.known.why === "reading") this.known.why = "oldReading";
    this.events.push({ t, stepId, type: "look", cell, ...(o.sees && { up, ...(far && { far }), ...(misread && { misread }) }) });
  }

  /** Another robot turned the HIVE. */
  turn(up: "A" | "B"): void {
    if (this.hive.up !== up) this.hive = { ...this.hive, up, count: 0, need: this.p.robot.tipThreshold };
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
