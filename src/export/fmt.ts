import type { NamedPose, Pose } from "../model/types";
import { wrapDeg } from "../field/geom";

/** At most 2 decimals, trailing zeros stripped, -0 prints 0. Rounds half away from zero on the decimal digits. */
export function num(n: number): string {
  const a = Math.abs(n);
  if (a < 0.005) return "0";
  const r = Number(Math.round(Number(`${a}e2`)) + "e-2"); // "1.005e2" is exactly 100.5, unlike 1.005 * 100
  return String(n < 0 ? -r : r);
}

/** The name of the pose within 1 mm and 0.1°, else a literal Position (theta in radians). */
export function posExpr(p: Pose, poses: NamedPose[]): string {
  const hit = poses.find(q => Math.hypot(q.x - p.x, q.y - p.y) <= 1 && Math.abs(wrapDeg(q.deg - p.deg)) <= 0.1);
  return hit ? hit.name : `new Position(${num(p.x)}, ${num(p.y)}, Math.toRadians(${num(p.deg)}))`;
}

export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
