import type { RobotParams } from "../field/robot";
import { DEFAULT_SETTINGS } from "../model/project";
import type { Project } from "../model/types";

/** One row: a number, or two that belong together. `at` holds paths into the project. */
export interface Setting {
  label: string; at: [string] | [string, string]; unit: string; min: number; max: number | "size"; // "size": up to the far wall
  whole?: boolean;
  span?: boolean;  // the pair is from … to …, so the first can't pass the second
  guess?: boolean; // the default is a placeholder (spec §16)
}

const xy = (label: string, path: string, guess = false): Setting => ({ label, at: [`field.${path}.x`, `field.${path}.y`], unit: "mm", min: 0, max: "size", guess });
const rect = (label: string, path: string, guess = false): Setting[] => (["x", "y"] as const).map(k =>
  ({ label: `${label}, ${k}`, at: [`field.${path}.${k}0`, `field.${path}.${k}1`], unit: "mm", min: 0, max: "size", span: true, guess }));
const ms = (label: string, at: string, max: number, guess = false): Setting => ({ label, at: [at], unit: "ms", min: 0, max, guess });
const mm = (label: string, at: string, min: number, max: number, guess = false): Setting => ({ label, at: [at], unit: "mm", min, max, guess });

export const TOP_SPEED: Setting = { label: "Top speed", at: ["robot.vMax"], unit: "mm/s", min: 300, max: 3000 };

export const SETTINGS: { title: string; rows: Setting[] }[] = [
  { title: "Driving", rows: [
    TOP_SPEED,
    { label: "Acceleration", at: ["robot.aMax"], unit: "mm/s²", min: 500, max: 10000 },
    { label: "Turning speed", at: ["robot.omegaMax"], unit: "rad/s", min: 1, max: 20 },
    mm("Lookahead", "robot.lookahead", 50, 500),
  ] },
  { title: "Shooting and intake", rows: [
    ms("Shooter ready in", "robot.shotGateMs", 1000, true), // a shot waits no longer than this unless the step says
    ms("Feed time", "robot.shotFeedMs", 5000),
    { label: "Balls the robot holds", at: ["robot.capacity"], unit: "", min: 1, max: 8, whole: true },
    { label: "Balls to tip a Cell", at: ["robot.tipThreshold"], unit: "", min: 1, max: 20, whole: true },
    ms("Camera look time", "robot.hiveLookMs", 5000, true),
    mm("Camera can judge the HIVE from", "robot.hiveLookMaxMm", 200, 5000, true),
    ms("Intake pivot time", "robot.pivotMs", 5000, true),
    ms("Flower arm time", "robot.servoMs", 5000, true),
  ] },
  { title: "Auto", rows: [
    { ...ms("Force park with", "forceParkMsLeft", 30000), unit: "ms left" },
    ms("Start delay", "startDelayMs", 30000),
  ] },
  { title: "Robot size", rows: [
    mm("Length", "robot.length", 100, 1000),
    mm("Width", "robot.width", 100, 1000),
    mm("Length, intakes raised", "robot.stowedLength", 100, 1000, true),
    mm("Height", "robot.height", 50, 1000, true),
    mm("Intake from centre", "robot.mouthOffset", 0, 600),
    mm("Intake width", "robot.mouthWidth", 0, 1000, true),
    mm("Intake reach", "robot.captureReach", 0, 500, true),
  ] },
  { title: "Field measurements", rows: [
    mm("Field size", "field.size", 3000, 4000),
    { ...mm("Midline, x", "field.midlineX", 0, 0), max: "size" },
    ...rect("HIVE", "hiveFrame"),
    ...rect("HIVE left leg", "hiveLegs.0", true),
    ...rect("HIVE right leg", "hiveLegs.1", true),
    mm("Room under the HIVE", "field.hiveClearance", 0, 2000),
    xy("Cell A", "cellA"),
    xy("Cell B", "cellB"),
    ...[0, 1, 2, 3].map(i => xy(`Flower ${i + 1}`, `flowers.${i}.p`, i > 1)),
    mm("Flower size", "field.flowerSize", 10, 500),
    ...[0, 1, 2, 3].map(i => xy(`Garden ball ${i + 1}`, `gardenBalls.${i}`)),
    ...rect("Loading zone", "loadingZone"),
    mm("Ball diameter", "field.ballDiameter", 10, 200),
  ] },
];

type Tree = Record<string, unknown>;
const follow = (root: object, keys: string[]) => keys.reduce<unknown>((o, k) => (o as Tree)[k], root);

export const read = (from: object, path: string): number => follow(from, path.split(".")) as number;

export function write(p: Project, path: string, n: number): Project {
  const q = { ...p, robot: structuredClone(p.robot), field: structuredClone(p.field) }, keys = path.split("."), last = keys.pop()!;
  (follow(q, keys) as Tree)[last] = n;
  return q;
}

export function rangeOf(p: Project, s: Setting, i: number): { min: number; max: number } {
  const max = s.max === "size" ? p.field.size : s.max;
  if (!s.span) return { min: s.min, max };
  return i === 0 ? { min: s.min, max: read(p, s.at[1]!) } : { min: read(p, s.at[0]), max };
}

export const isChanged = (p: Project, s: Setting): boolean => s.at.some(path => read(p, path) !== read(DEFAULT_SETTINGS, path));
export const reset = (p: Project, rows: Setting[]): Project => rows.flatMap(r => r.at).reduce((q, path) => write(q, path, read(DEFAULT_SETTINGS, path)), p);

const CONSTANTS: [keyof RobotParams, string, string][] = [
  ["vMax", "mm/s", "PATH_MAX_VELOCITY"], ["aMax", "mm/s²", "MAX_ACCELERATION and MAX_DECELERATION"],
  ["omegaMax", "rad/s", "MAX_ANGULAR_VELOCITY"], ["lookahead", "mm lookahead", "LOOK_AHEAD_RADIUS_MM"],
];

/** What to change on the robot so it drives as timed here. These are the robot's shared numbers, so the export doesn't touch them. */
export const robotNotes = (robot: RobotParams): string[] => CONSTANTS.filter(([key]) => robot[key] !== DEFAULT_SETTINGS.robot[key]).map(([key, unit, name]) =>
  `Timed at ${robot[key]} ${unit}. The robot is set to ${DEFAULT_SETTINGS.robot[key]}: change ${name} in PurePursuitConfig to match.`);
