import { DEFAULT_FIELD } from "../field/field";
import { DEFAULT_ROBOT } from "../field/robot";
import type { Project } from "./types";

/** What Settings edits: the robot, the field and the auto's own times. */
export type Settings = Pick<Project, "robot" | "field" | "forceParkMsLeft" | "startDelayMs">;
export const DEFAULT_SETTINGS: Settings = { robot: DEFAULT_ROBOT, field: DEFAULT_FIELD, forceParkMsLeft: 2700, startDelayMs: 0 };

/** The largest field there is a setting for. */
export const FIELD_MAX = 4000;

/** One row: a number, or two that belong together. `at` holds paths into the project. */
export interface Setting {
  label: string; at: [string] | [string, string]; unit: string; min: number; max: number | "size"; // "size": up to the far wall
  whole?: boolean;
  span?: boolean;  // the pair is from … to …, so the first can't pass the second
  guess?: boolean; // the default is a placeholder (spec §4, §5 and §16)
  note?: string;
  robot?: { timed: string; constant: string; file: string }; // a constant the robot goes by, which the export doesn't write
}

const xy = (label: string, path: string, guess = false): Setting => ({ label, at: [`field.${path}.x`, `field.${path}.y`], unit: "mm", min: 0, max: "size", guess });
const rect = (label: string, path: string): [Setting, Setting] => {
  const side = (k: "x" | "y"): Setting => ({ label: `${label}, ${k}`, at: [`field.${path}.${k}0`, `field.${path}.${k}1`], unit: "mm", min: 0, max: "size", span: true });
  return [side("x"), side("y")];
};
/** How far a leg leans, so its x, is an approximation; its y is the frame's. */
const leg = (label: string, path: string): Setting[] => { const [x, y] = rect(label, path); return [{ ...x, guess: true }, y]; };
const pursuit = (constant: string, timed: string) => ({ timed: `Timed at ${timed}`, constant, file: "PurePursuitConfig" });
const ms = (label: string, at: string, max: number, guess = false): Setting => ({ label, at: [at], unit: "ms", min: 0, max, guess });
const mm = (label: string, at: string, min: number, max: number, guess = false): Setting => ({ label, at: [at], unit: "mm", min, max, guess });

export const TOP_SPEED: Setting = { label: "Top speed", at: ["robot.vMax"], unit: "mm/s", min: 300, max: 3000, robot: pursuit("PATH_MAX_VELOCITY", "# mm/s") };

export const SETTINGS: { title: string; rows: Setting[] }[] = [
  { title: "Driving", rows: [
    TOP_SPEED,
    { label: "Acceleration", at: ["robot.aMax"], unit: "mm/s²", min: 500, max: 10000, robot: pursuit("MAX_ACCELERATION and MAX_DECELERATION", "# mm/s²") },
    { label: "Turning speed", at: ["robot.omegaMax"], unit: "rad/s", min: 1, max: 20, robot: pursuit("MAX_ANGULAR_VELOCITY", "# rad/s") },
    { ...mm("Lookahead", "robot.lookahead", 50, 500), robot: pursuit("LOOK_AHEAD_RADIUS_MM", "# mm lookahead") },
  ] },
  { title: "Shooting and intake", rows: [
    ms("Shooter ready in", "robot.shotGateMs", 1000, true), // a shot waits no longer than this unless the step says
    ms("Feed time", "robot.shotFeedMs", 5000),
    { label: "Balls the robot holds", at: ["robot.capacity"], unit: "", min: 1, max: 8, whole: true, robot: { timed: "Simulated with a capacity of #", constant: "CAPACITY", file: "BeamBreakConfig" } },
    { label: "Balls for Cell A's first tip", at: ["robot.firstTipThreshold"], unit: "", min: 1, max: 20, whole: true },
    { label: "Balls to tip a Cell", at: ["robot.tipThreshold"], unit: "", min: 1, max: 20, whole: true },
    ms("Camera look time", "robot.hiveLookMs", 5000, true),
    { ...ms("Camera look time, Cell down", "robot.hiveDownMs", 5000), robot: { timed: "Timed at # ms without tags for a Cell that is down", constant: "HIVE_NO_TAGS_MS", file: "AprilTagConfig" } },
    { ...mm("Camera can judge the HIVE from", "robot.hiveLookMaxMm", 200, 5000, true), robot: { timed: "Looks are checked against # mm", constant: "HIVE_NO_TAGS_MAX_DIST_MM", file: "AprilTagConfig" } },
    { ...ms("Intake pivot time", "robot.pivotMs", 5000), robot: { timed: "Timed at # ms for an intake pivot", constant: "PIVOT_MOVE_MS", file: "IntakeConfig" } },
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
    { ...mm("Height", "robot.height", 50, 1000, true), note: "Raised length and height: checked against the 457 mm start size. The height also decides if the robot fits under the HIVE" },
    mm("Intake from centre", "robot.mouthOffset", 0, 600),
    mm("Intake width", "robot.mouthWidth", 0, 1000, true),
    mm("Intake reach", "robot.captureReach", 0, 500, true),
  ] },
  { title: "Field measurements", rows: [
    mm("Field size", "field.size", 3000, FIELD_MAX),
    { ...mm("Midline, x", "field.midlineX", 0, 0), max: "size" },
    ...rect("HIVE", "hiveFrame"),
    ...leg("HIVE left leg", "hiveLegs.0"),
    ...leg("HIVE right leg", "hiveLegs.1"),
    { ...mm("Room under the HIVE", "field.hiveClearance", 0, 2000), note: "A robot this tall or taller can't go under the HIVE" },
    { ...xy("Cell A", "cellA"), robot: { timed: "Simulated with Cell A at #", constant: "TARGET_POINT_1", file: "ShooterConfig" } },
    { ...xy("Cell B", "cellB"), robot: { timed: "Simulated with Cell B at #", constant: "TARGET_POINT_2", file: "ShooterConfig" } },
    ...[0, 1, 2, 3].map(i => xy(`Flower ${i + 1}`, `flowers.${i}.p`, i > 1)),
    mm("Flower size", "field.flowerSize", 10, 500),
    ...[0, 1, 2, 3].map(i => xy(`Garden ball ${i + 1}`, `gardenBalls.${i}`)),
    ...rect("Loading zone", "loadingZone"),
    mm("Ball diameter", "field.ballDiameter", 10, 200),
  ] },
];

const ROWS = SETTINGS.flatMap(s => s.rows);

type Tree = Record<string, unknown>;
const follow = (root: object, keys: string[]) => keys.reduce<unknown>((o, k) => (o as Tree)[k], root);

export const read = (from: object, path: string): number => follow(from, path.split(".")) as number;

const copy = <T extends Settings>(p: T): T => ({ ...p, robot: structuredClone(p.robot), field: structuredClone(p.field) });
function put(into: Settings, path: string, n: number): void {
  const keys = path.split("."), last = keys.pop()!;
  (follow(into, keys) as Tree)[last] = n;
}

export function write<T extends Settings>(p: T, path: string, n: number): T {
  const q = copy(p);
  put(q, path, n);
  return q;
}

export function rangeOf(p: Settings, s: Setting, i: number, size = p.field.size): { min: number; max: number } {
  const max = s.max === "size" ? size : s.max;
  if (!s.span) return { min: s.min, max };
  return i === 0 ? { min: s.min, max: Math.min(max, read(p, s.at[1]!)) } : { min: read(p, s.at[0]), max };
}

/** `v` where it has the shape of `base`, else `base`. */
function fill<T>(base: T, v: unknown): T {
  if (typeof base === "number") return Number.isFinite(v) ? v as T : base;
  if (typeof base !== "object" || base === null) return typeof v === typeof base ? v as T : base;
  const from = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  const out = Object.entries(base).map(([k, b]) => [k, fill(b, from[k])] as const);
  return (Array.isArray(base) ? out.map(([, x]) => x) : Object.fromEntries(out)) as T;
}

/**
 * The settings in `v`, which came from storage: a missing or damaged number gets its default, and the rest are brought into range.
 * Places may lie outside a field that was made smaller, as they may while editing, so they are held only to the largest one.
 */
export function settingsFrom(v: unknown): Settings {
  const q = fill(DEFAULT_SETTINGS, v);
  for (const row of ROWS) row.at.forEach((path, i) => {
    const { min, max } = rangeOf(q, row, i, FIELD_MAX), n = Math.max(min, Math.min(max, read(q, path)));
    put(q, path, row.whole ? Math.round(n) : n);
  });
  return q;
}

export const isChanged = (p: Settings, s: Setting): boolean => s.at.some(path => read(p, path) !== read(DEFAULT_SETTINGS, path));
export const reset = <T extends Settings>(p: T, rows: Setting[]): T => rows.flatMap(r => r.at).reduce((q, path) => write(q, path, read(DEFAULT_SETTINGS, path)), p);

/** What to change on the robot so it does what is simulated here. These are numbers every OpMode shares, so the export doesn't touch them. */
export const robotNotes = (p: Settings, rows = ROWS): string[] => rows.flatMap(r => {
  if (!r.robot || !isChanged(p, r)) return [];
  const at = (from: Settings) => r.at.map(path => read(from, path)).join(", ");
  return [`${r.robot.timed.replace("#", at(p))}. The robot is set to ${at(DEFAULT_SETTINGS)}: change ${r.robot.constant} in ${r.robot.file} to match.`];
});
