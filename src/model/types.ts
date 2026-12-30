export interface Pose { x: number; y: number; deg: number }
export interface NamedPose extends Pose { name: string }
import type { FieldParams } from "../field/field";
import type { Vec } from "../field/geom";
import type { RobotParams } from "../field/robot";

/** How a drive gets to a point, as in the robot's Path. Only the followPath follower can do more than the default.
 *  `curve`: without one it is a straight line. `bends`: what a Bezier is pulled toward, or what a spline goes through, before the point itself.
 *  `heading`: without one it turns evenly to `deg`. "constant" faces `deg` all the way. "tangent" faces the way it drives, "reverse" the other way, and neither uses `deg`. */
export interface Waypoint extends Pose { pose?: string; curve?: "bezier" | "spline"; bends?: Vec[]; heading?: "constant" | "tangent" | "reverse" }
export type After = { mode: "prev" } | { mode: "withPrev" } | { mode: "custom"; ids: string[] } | { mode: "none" };
interface Base { id: string; name: string; after: After; color?: string; note?: string; collapsed?: boolean }
export type Step =
  | Base & { kind: "drive"; params: { waypoints: Waypoint[]; follower: "adaptive" | "legacy" | "followPath"; timeoutMs?: number; finalRadiusMm: number; angleLockDeg: number; planStart?: Pose; speed?: number; afterFeed?: boolean } }
  | Base & { kind: "shoot"; params: { target: "auto" | "A" | "B"; readyTimeoutMs?: number; shootTimeMs?: number; gateMs?: number; raise?: "front" | "back" | "both" } }
  | Base & { kind: "spinUp"; params: { cell: "A" | "B"; pose?: Pose } }
  | Base & { kind: "intake"; params: { side: "front" | "back" | "both"; stopAfter?: string; timeMs?: number } }
  | Base & { kind: "flower"; params: { flower: 1 | 2; intakeTimeMs: number; intakePose?: Pose; flowerSideOnly: boolean; planStart?: Pose; follower?: "followPath"; via?: Pose } }
  | Base & { kind: "pivot"; params: { side: "front" | "back"; pos: "up" | "down" } }
  | Base & { kind: "wait"; params: { ms: number } }
  | Base & { kind: "arm"; params: { pos: "UP" | "HOVER" | "DOWN"; waitBeforeMs?: number; waitAfterMs?: number } }
  | Base & { kind: "look"; params: { cell: "A" | "B"; timeoutMs?: number; whileParked?: boolean } }
  | Base & { kind: "section"; params: { description?: string }; children: Step[] }
  | Base & { kind: "pickByHive"; params: { cell: "A" | "B"; force?: "a" | "b"; aName?: string; bName?: string }; branches: { a: Step[]; b: Step[] } }   // a = whenUp, b = whenDown
  | Base & { kind: "pickBySide"; params: { force?: "a" | "b"; aName?: string; bName?: string }; branches: { a: Step[]; b: Step[] } };                // a = lowY, b = highY
/** `aName` and `bName` name the Java method of each side of a branch. See branchNames. */
export type StepKind = Step["kind"];
export type Branching = Extract<Step, { kind: "pickByHive" | "pickBySide" }>;
/** A drive's `speed`: how much of the usual speed, only with the followPath follower. With `afterFeed` it leaves the shots it waits for as their feed ends, and
 *  not once the stopper is closed. The sim has no closing time, so there it changes nothing.
 *  A shot's `raise`: the intakes it raises as it starts, without waiting for them.
 *  A spinUp gets the shooter ready for a shot from `pose`, or from where the next shot is in the sim. */
/** A look with `whileParked` that waits for a flower with a `follower` starts once the robot is parked in it, not when the pickup is over. See parkedIn. */
/** A flower without a `follower` drives there as FullFlowerAction does. `via`, only with one: the point it goes through on the way.
 *  `pollen`: loose balls placed by hand, such as the ones an ally leaves, beside the garden's.
 *  `unplaced`: a new auto whose `start` nobody has chosen yet. */
export interface Project { version: 1; id: string; name: string; alliance: "RED" | "BLUE"; start: Pose; unplaced?: true; park: Pose; pollen?: Vec[]; forceParkMsLeft: number; startDelayMs: number; field: FieldParams; robot: RobotParams; poses: NamedPose[]; steps: Step[]; tripColors?: Record<number, string>; updatedAt: number }
