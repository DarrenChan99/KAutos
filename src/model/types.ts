export interface Pose { x: number; y: number; deg: number }
export interface NamedPose extends Pose { name: string }
import type { FieldParams } from "../field/field";
import type { Vec } from "../field/geom";
import type { RobotParams } from "../field/robot";

export interface Waypoint extends Pose { pose?: string }
export type After = { mode: "prev" } | { mode: "withPrev" } | { mode: "custom"; ids: string[] } | { mode: "none" };
interface Base { id: string; name: string; after: After; color?: string; note?: string; collapsed?: boolean }
export type Step =
  | Base & { kind: "drive"; params: { waypoints: Waypoint[]; follower: "adaptive" | "legacy" | "followPath"; timeoutMs?: number; finalRadiusMm: number; angleLockDeg: number; planStart?: Pose } }
  | Base & { kind: "shoot"; params: { target: "auto" | "A" | "B"; readyTimeoutMs?: number; shootTimeMs?: number; gateMs?: number } }
  | Base & { kind: "intake"; params: { side: "front" | "back" | "both"; stopAfter?: string; timeMs?: number } }
  | Base & { kind: "flower"; params: { flower: 1 | 2; intakeTimeMs: number; intakePose?: Pose; flowerSideOnly: boolean; planStart?: Pose; follower?: "followPath"; via?: Pose } }
  | Base & { kind: "pivot"; params: { side: "front" | "back"; pos: "up" | "down" } }
  | Base & { kind: "wait"; params: { ms: number } }
  | Base & { kind: "arm"; params: { pos: "UP" | "HOVER" | "DOWN"; waitBeforeMs?: number; waitAfterMs?: number } }
  | Base & { kind: "look"; params: { cell: "A" | "B"; timeoutMs?: number } }
  | Base & { kind: "section"; params: { description?: string }; children: Step[] }
  | Base & { kind: "pickByHive"; params: { cell: "A" | "B"; force?: "a" | "b" }; branches: { a: Step[]; b: Step[] } }   // a = whenUp, b = whenDown
  | Base & { kind: "pickBySide"; params: { force?: "a" | "b" }; branches: { a: Step[]; b: Step[] } };                // a = lowY, b = highY
export type StepKind = Step["kind"];
export type Branching = Extract<Step, { kind: "pickByHive" | "pickBySide" }>;
/** A flower without a `follower` drives there as FullFlowerAction does. `via`, only with one: the point it goes through on the way.
 *  `pollen`: loose balls placed by hand, such as the ones an ally leaves, beside the garden's.
 *  `unplaced`: a new auto whose `start` nobody has chosen yet. */
export interface Project { version: 1; id: string; name: string; alliance: "RED" | "BLUE"; start: Pose; unplaced?: true; park: Pose; pollen?: Vec[]; forceParkMsLeft: number; startDelayMs: number; field: FieldParams; robot: RobotParams; poses: NamedPose[]; steps: Step[]; tripColors?: Record<number, string>; updatedAt: number }
