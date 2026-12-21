import type { NamedPose, Pose } from "../model/types";
import { wrapDeg } from "../field/geom";

/** At most 2 decimals, trailing zeros stripped, -0 prints 0. Rounds half away from zero on the decimal digits. */
export function num(n: number): string {
  const a = Math.abs(n);
  if (a < 0.005) return "0";
  const r = Number(Math.round(Number(`${a}e2`)) + "e-2"); // "1.005e2" is exactly 100.5, unlike 1.005 * 100
  return String(n < 0 ? -r : r);
}

/** Within 1 mm and 0.1°. */
export const samePose = (a: Pose, b: Pose): boolean => Math.hypot(a.x - b.x, a.y - b.y) <= 1 && Math.abs(wrapDeg(a.deg - b.deg)) <= 0.1;

/** The name of the pose within 1 mm and 0.1°, else a literal Position (theta in radians). */
export function posExpr(p: Pose, poses: NamedPose[]): string {
  const hit = poses.find(q => samePose(q, p));
  return hit ? hit.name : `new Position(${num(p.x)}, ${num(p.y)}, Math.toRadians(${num(p.deg)}))`;
}

export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
