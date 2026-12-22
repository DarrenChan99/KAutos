import type { FieldParams } from "../field/field";
import { toRad, type Vec } from "../field/geom";
import type { RobotParams } from "../field/robot";
import { walk } from "../model/project";
import type { Pose, Project } from "../model/types";

const NEAR_MM = 150; // a side this near a wall goes flat against it
/** Where ROBOT_START_POS is: this far along the wall, with this much room behind the robot. The far wall's spot copies it. Both are guesses at where a team starts. */
const SPOT_X = 787, SPOT_GAP = 20.8;

const tenth = (n: number) => Math.round(n * 10) / 10;

/** How far the robot reaches from its centre along x and y. */
export function reachOf(deg: number, { length, width }: RobotParams): Vec {
  const c = Math.abs(+Math.cos(toRad(deg)).toFixed(9)), s = Math.abs(+Math.sin(toRad(deg)).toFixed(9)); // exact at right angles
  return { x: (c * length + s * width) / 2, y: (s * length + c * width) / 2 };
}

/** The start nearest to `c` with the whole robot on the field and on our side of the midline. `snap`: flat against a wall it is near. */
export function placeStart(c: Vec, deg: number, field: FieldParams, robot: RobotParams, snap: boolean): Pose {
  const r = reachOf(deg, robot);
  const put = (v: number, lo: number, hi: number, wall: number) => {
    const n = Math.max(lo, Math.min(hi, tenth(v)));
    return !snap ? n : n - lo <= NEAR_MM ? lo : wall - n <= NEAR_MM ? wall : n;
  };
  const right = field.midlineX - r.x, bottom = field.size - r.y;
  return { x: put(c.x, r.x, right, Infinity), y: put(c.y, r.y, bottom, bottom), deg }; // the midline is no wall
}

export function startPresets(field: FieldParams, robot: RobotParams, deg: number): { label: string; pose: Pose }[] {
  const fromWall = reachOf(deg, robot).y + SPOT_GAP;
  const at = (y: number) => placeStart({ x: SPOT_X, y }, deg, field, robot, false);
  return [{ label: "Audience wall", pose: at(field.size - fromWall) }, { label: "Far wall", pose: at(fromWall) }];
}

/** Which of `CHECKLIST` are done. `checked`: every way the auto can go is worked out, so `problemCount` has them all. */
export function checklist(p: Project, s: { placed: boolean; played: boolean; checked: boolean; exported: boolean }, problemCount: number): [boolean, boolean, boolean, boolean, boolean] {
  let drawn = false;
  walk(p.steps, q => { drawn ||= q.kind === "drive" && q.params.waypoints.length > 0; });
  return [s.placed, p.steps.length > 0, drawn, s.played && s.checked && problemCount === 0, s.exported];
}
export const CHECKLIST = ["Place the robot", "Add a step", "Draw its path", "Play and fix problems", "Export Java"];
