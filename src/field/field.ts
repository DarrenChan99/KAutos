import type { NamedPose } from "../model/types";
import type { Rect, Vec } from "./geom";

export interface FieldParams {
  size: number;
  midlineX: number;
  hiveFrame: Rect;
  hiveLegs: [Rect, Rect];
  hiveClearance: number;
  cellA: Vec;
  cellB: Vec;
  flowers: { id: 1 | 2 | 3 | 4; p: Vec; placeholder: boolean }[];
  flowerSize: number;
  gardenBalls: Vec[];
  loadingZone: Rect;
  ballDiameter: number;
}

const SIZE = 3606.8;
// Flowers 3/4 are 1/2 rotated 180° about the field centre.
const rot = (p: Vec): Vec => ({ x: SIZE - p.x, y: SIZE - p.y });

export const DEFAULT_FIELD: FieldParams = {
  size: SIZE,
  midlineX: 1803.4,
  hiveFrame: { x0: 1175.3, y0: 1308.7, x1: 2431.5, y1: 2298.1 },
  hiveLegs: [
    { x0: 1175.3, y0: 1308.7, x1: 1326.1, y1: 2298.1 },
    { x0: 2280.7, y0: 1308.7, x1: 2431.5, y1: 2298.1 },
  ],
  hiveClearance: 777,
  cellA: { x: 1456.92, y: 2114.93 },
  cellB: { x: 1456.92, y: 1504.55 },
  flowers: [
    { id: 1, p: { x: 1200.15, y: 30 }, placeholder: false },
    { id: 2, p: { x: 63.5, y: 2400.3 }, placeholder: false },
    { id: 3, p: rot({ x: 1200.15, y: 30 }), placeholder: true },
    { id: 4, p: rot({ x: 63.5, y: 2400.3 }), placeholder: true },
  ],
  flowerSize: 127,
  gardenBalls: [36, 107, 178, 249].map(x => ({ x, y: 3571.3 })),
  loadingZone: { x0: 0, y0: 601.1, x1: 279.4, y1: 1202.3 },
  ballDiameter: 71,
};

export const DEFAULT_POSES: NamedPose[] = [
  { name: "ROBOT_START_POS", x: 787, y: 3417.5, deg: 0 },
  { name: "GARDEN_APPROACH_POS", x: 600, y: 3401.89, deg: 0 }, // on to GARDEN_POS, the back intake sweeps along the balls
  { name: "GARDEN_POS", x: 259.12, y: 3401.89, deg: 0 },
  { name: "B_SHOOT_POS", x: 722.72, y: 321.89, deg: 90 },
  { name: "PARK_POSITION", x: 309.12, y: 1271.89, deg: 180 },
  { name: "CORNER_ZERO_POSITION", x: 212.72, y: 188, deg: 0 },
  { name: "FAR_CORNER_ZERO_POSITION", x: 3315, y: 193, deg: 0 },
  { name: "FAR_Y_CORNER_ZERO_POSITION", x: 212.72, y: 3417.5, deg: 0 },
];

/** Square flower footprint, centred on `p` (spec §4). */
export function flowerRect(f: { p: Vec }, size: number): Rect {
  const h = size / 2;
  return { x0: f.p.x - h, y0: f.p.y - h, x1: f.p.x + h, y1: f.p.y + h };
}
