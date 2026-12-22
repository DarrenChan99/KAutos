import { DEFAULT_FIELD, DEFAULT_POSES } from "../field/field";
import { wrapDeg } from "../field/geom";
import { freeName, newProject, newStep, repair, validatePoseName, validateProjectName, validateStepName, walk } from "../model/project";
import { DEFAULT_SETTINGS, FIELD_MAX, rangeOf, read, SETTINGS, write } from "../model/settings";
import type { After, NamedPose, Pose, Project, Step, StepKind, Waypoint } from "../model/types";
import { simulate } from "../sim/simulate";

const APP = "kautos", VERSION = 1;
export const MAX_BYTES = 1024 * 1024;
export const TOO_BIG = "This is over 1 MB, which is too big for an auto";
/** More than any real auto needs, and few enough to check at once. */
const MAX_STEPS = 300, MAX_POINTS = 500, MAX_POSES = 200, MAX_DEPTH = 10;

/** An auto as a file, for another computer. */
export const autoFile = (p: Project): { name: string; text: string } =>
  ({ name: `${p.name}.kautos.json`, text: JSON.stringify({ app: APP, version: VERSION, project: p }, null, 2) });

// ---- values. Whatever was written, a value read is one the app could have made itself, or else it is refused and never changed to fit.

class Refusal extends Error {}
/** Where a value is, for the reason, and what it is held to. */
interface At { step?: string; part?: string; size: number; poses: Set<string> }
function refuse(what: string, at?: At): never {
  throw new Refusal(`${at?.step ? `${at.step}: ` : ""}${what}${at?.part ? ` in ${at.part}` : ""}`);
}

type Obj = Record<string, unknown>;
function obj(v: unknown, key: string, at?: At): Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) refuse(`${key} must be an object`, at);
  return v as Obj;
}
function list(v: unknown, key: string, max: number, at?: At): unknown[] {
  if (!Array.isArray(v)) refuse(`${key} must be a list`, at);
  if (v.length > max) refuse(`${key} has more than ${max} entries`, at);
  return v;
}
function str(v: unknown, key: string, at?: At): string {
  if (typeof v !== "string") refuse(`${key} must be a text`, at);
  return v;
}
const anyOf = (all: string[]): string => new Intl.ListFormat("en-GB", { type: "disjunction" }).format(all);
/** Someone else's text, to show in a reason. */
const quoted = (v: unknown): string => { const s = JSON.stringify(v) ?? "nothing"; return s.length > 60 ? `${s.slice(0, 57)}…"` : s; };

/** `is`: what is allowed, for whoever writes a file. */
export interface Rule<T = unknown> { is: string; read(v: unknown, key: string, at: At): T }

/** `max` "size": up to the far wall. */
const num = (unit: string, min: number, max: number | "size"): Rule<number> => ({
  is: `${unit}, from ${min} to ${max === "size" ? DEFAULT_FIELD.size : max}`,
  read(v, key, at) {
    const top = max === "size" ? at.size : max;
    if (typeof v !== "number" || !Number.isFinite(v)) refuse(`${key} must be a number`, at);
    if (v < min || v > top) refuse(`${key} must be between ${min} and ${top}`, at);
    return v;
  },
});
const oneOf = <T extends string | number | boolean>(...all: T[]): Rule<T> => {
  const is = anyOf(all.map(v => JSON.stringify(v)));
  return { is, read(v, key, at) { if (!all.includes(v as T)) refuse(`${key} must be ${is}`, at); return v as T; } };
};
const text: Rule<string> = {
  is: "a text on one line",
  read: (v, key, at) => str(v, key, at).replace(/\p{Bidi_Control}/gu, "").replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim(),
};
const ref: Rule<string> = { is: "the name of a step in the same list", read: str };

const MM = num("mm", 0, "size"), DEG = num("degrees", -360, 360);
const pose: Rule<Pose> = {
  is: `\`{ "x", "y", "deg" }\`, with x and y in ${MM.is}, and deg in ${DEG.is}`,
  read(v, key, at) {
    const o = obj(v, key, at), here = { ...at, part: key }, deg = DEG.read(o.deg, "deg", here);
    return { x: MM.read(o.x, "x", here), y: MM.read(o.y, "y", here), deg: Math.abs(deg) > 180 ? wrapDeg(deg) : deg };
  },
};
const points: Rule<Waypoint[]> = {
  is: `a list, in driving order, of ${pose.is}`,
  read: (v, key, at) => list(v, key, MAX_POINTS, at).map((w, i) => {
    const part = `point ${i + 1}`, out: Waypoint = pose.read(w, part, at), tag = (w as Obj).pose;
    if (tag === undefined) return out;
    if (!at.poses.has(tag as string)) refuse(`there is no pose ${quoted(tag)}`, { ...at, part });
    return { ...out, pose: tag as string };
  }),
};
const MS = num("ms", 0, 30000), CELL = oneOf("A", "B"), SIDE = oneOf("a", "b"), FLAG = oneOf(true, false);

type Params<K extends StepKind> = Extract<Step, { kind: K }>["params"];
/** Every value each kind of step takes, with what the inspector allows. A shot's `gateMs` may pass its `readyTimeoutMs`: the inspector lets that one be lowered later. */
export const RULES: { [K in StepKind]: { [P in keyof Params<K>]-?: Rule<NonNullable<Params<K>[P]>> } } = {
  drive: { waypoints: points, follower: oneOf("adaptive", "legacy"), timeoutMs: MS, finalRadiusMm: num("mm", 5, 500), angleLockDeg: num("degrees", 1, 180), planStart: pose },
  shoot: { target: oneOf("auto", "A", "B"), readyTimeoutMs: MS, shootTimeMs: MS, gateMs: MS },
  intake: { side: oneOf("front", "back", "both"), stopAfter: ref, timeMs: MS },
  flower: { flower: oneOf(1, 2), intakeTimeMs: MS, intakePose: pose, flowerSideOnly: FLAG, planStart: pose },
  pivot: { side: oneOf("front", "back"), pos: oneOf("up", "down") },
  wait: { ms: MS },
  arm: { pos: oneOf("UP", "HOVER", "DOWN"), waitBeforeMs: MS, waitAfterMs: MS },
  look: { cell: CELL, timeoutMs: MS },
  section: { description: text },
  pickByHive: { cell: CELL, force: SIDE },
  pickBySide: { force: SIDE },
};
const KINDS = anyOf(Object.keys(RULES));

// ---- the parts of an auto

/** What is at a path, or undefined when the file leaves it out. */
function dig(root: Obj, path: string): unknown {
  const keys = path.split(".");
  return keys.reduce<unknown>((v, key, i) => {
    if (v === undefined) return undefined;
    if (typeof v !== "object" || v === null) refuse(`${keys.slice(0, i).join(".")} must be an object`);
    return (v as Obj)[key];
  }, root);
}

/** The robot, the field and the auto's times. As in the app, places are held to the largest field there is, not to this one. */
function readSettings(o: Obj): typeof DEFAULT_SETTINGS {
  let q = DEFAULT_SETTINGS;
  const rows = SETTINGS.flatMap(s => s.rows).flatMap(row => row.at.map((path, i) => ({ row, path, i, key: `${row.label} (${path})` })));
  for (const { row, path, key } of rows) {
    const v = dig(o, path);
    if (v === undefined) continue;
    if (typeof v !== "number" || !Number.isFinite(v)) refuse(`${key} must be a number`);
    if (row.whole && !Number.isInteger(v)) refuse(`${key} must be a whole number`);
    q = write(q, path, v);
  }
  for (const { row, path, i, key } of rows) { // once all are in: some limit each other
    const { min, max } = rangeOf(q, row, i, FIELD_MAX), n = read(q, path);
    if (n < min || n > max) refuse(`${key} must be between ${min} and ${max}`);
  }
  DEFAULT_FIELD.flowers.forEach((f, i) => { const id = dig(o, `field.flowers.${i}.id`); if (id !== undefined && id !== f.id) refuse("field.flowers must list flowers 1 to 4 in order"); });
  return q;
}

function readPoses(v: unknown): NamedPose[] {
  const names = new Set<string>(), at: At = { size: FIELD_MAX, poses: names };
  return list(v, "poses", MAX_POSES).map((q, i) => {
    const name = str(obj(q, `Pose ${i + 1}`).name, `The name of pose ${i + 1}`);
    const bad = DEFAULT_POSES.some(d => d.name === name) ? null : validatePoseName(name);
    if (bad) refuse(`The pose name ${quoted(name)} can't be used. ${bad}`);
    if (names.has(name)) refuse(`The pose ${quoted(name)} is there twice`);
    names.add(name);
    return { name, ...pose.read(q, `the pose ${name}`, at) };
  });
}

function readColors(v: unknown): Record<number, string> {
  return Object.fromEntries(Object.entries(obj(v, "tripColors")).filter(([n]) => /^[1-9]\d{0,2}$/.test(n)).map(([n, c]) => {
    if (typeof c !== "string" || !/^#[\da-f]{6}$/i.test(c)) refuse(`The colour of trip ${n} must be like #a1b2c3`);
    return [n, c];
  }));
}

const NO_STEPS: Project = { ...newProject(), steps: [] };
const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

/** Every step of an auto. The names of steps without one stay empty. */
function readSteps(v: unknown, at: At): Step[] {
  const ids = new Set<string>();
  let count = 0;
  /** `inside`: the step this list belongs to, in words. */
  const readList = (v: unknown, key: string, inside: string, depth: number, at: At): Step[] => {
    if (depth > MAX_DEPTH) refuse(`Steps are nested more than ${MAX_DEPTH} deep`);
    const given = list(v, key, Infinity, at).map((raw, i) => {
      if (++count > MAX_STEPS) refuse(`This has more than ${MAX_STEPS} steps`);
      const nth = `Step ${i + 1}${inside}`, o = obj(raw, nth), name = o.name === undefined ? "" : str(o.name, "name", { ...at, step: nth });
      const here: At = { ...at, step: name ? `Step ${quoted(name)}` : nth }, { kind } = o;
      if (typeof kind !== "string" || !Object.hasOwn(RULES, kind)) refuse(`${kind === undefined ? "it has no kind" : `there is no kind ${quoted(kind)}`}. Use ${KINDS}`, here);
      const step = { ...newStep(NO_STEPS, kind as StepKind), name }, params = o.params === undefined ? {} : obj(o.params, "params", here);
      for (const [key, rule] of Object.entries<Rule>(RULES[step.kind])) if (params[key] !== undefined) (step.params as Obj)[key] = rule.read(params[key], key, here);
      if (typeof o.id === "string" && UUID.test(o.id) && !ids.has(o.id)) step.id = o.id;
      ids.add(step.id);
      if (o.color !== undefined) { step.color = str(o.color, "color", here); if (!/^#[\da-f]{6}$/i.test(step.color)) refuse("color must be like #a1b2c3", here); }
      if (o.note !== undefined) step.note = text.read(o.note, "note", here);
      if (o.collapsed !== undefined) step.collapsed = FLAG.read(o.collapsed, "collapsed", here);
      const within = name ? ` in ${quoted(name)}` : ` in step ${i + 1}${inside}`;
      if (step.kind === "section" && o.children !== undefined) step.children = readList(o.children, "children", within, depth + 1, here);
      if ((step.kind === "pickByHive" || step.kind === "pickBySide") && o.branches !== undefined) {
        const sides = obj(o.branches, "branches", here);
        for (const k of ["a", "b"] as const) if (sides[k] !== undefined) step.branches[k] = readList(sides[k], `branches.${k}`, `${within}, side ${k}`, depth + 1, here);
      }
      return { step, id: o.id, after: o.after, here };
    });
    /** The id of the step beside `me` that a reference means, by its id in the file or by its name. */
    const find = (to: string, key: string, me: Step, here: At): string => {
      const hits = given.filter(g => g.id === to || (to && g.step.name === to));
      if (hits.length !== 1) refuse(`${key} names ${quoted(to)}, which ${hits.length ? "is two different steps" : "isn't a step in the same list"}`, here);
      if (hits[0]!.step === me) refuse(`${key} names the step itself`, here);
      return hits[0]!.step.id;
    };
    for (const { step, after, here } of given) {
      if (after !== undefined) step.after = readAfter(after, here, to => find(to, "after", step, here));
      if (step.kind === "intake" && step.params.stopAfter !== undefined) step.params.stopAfter = find(step.params.stopAfter, "stopAfter", step, here);
    }
    return given.map(g => g.step);
  };
  return readList(v, "steps", "", 1, at);
}

function readAfter(v: unknown, at: At, find: (ref: string) => string): After {
  const o = obj(v, "after", at), mode = oneOf("prev", "withPrev", "custom", "none").read(o.mode, "after.mode", at);
  return mode === "custom" ? { mode, ids: [...new Set(list(o.ids, "after.ids", Infinity, at).map(id => str(id, "after.ids", at)))].map(find) } : { mode };
}

// ---- the whole

/** The JSON in a text: all of it, or the one Markdown code block in it. */
function jsonIn(text: string): string {
  const blocks: string[][] = [];
  let fence = "";
  for (const line of text.split(/\r?\n/)) {
    const [, mark = ""] = /^\s*(`{3,}|~{3,})/.exec(line) ?? [];
    if (!fence) { if (mark) { fence = mark; blocks.push([]); } }
    else if (mark.startsWith(fence) && line.trim() === mark) fence = "";
    else blocks.at(-1)!.push(line);
  }
  if (blocks.length > 1) refuse(`There are ${blocks.length} code blocks. Paste only the one with the auto`);
  return blocks[0]?.join("\n") ?? text;
}

const message = (e: unknown): string => e instanceof Error ? e.message : String(e);

function readAuto(input: string, taken: string[]): Project {
  if (input.length > MAX_BYTES) refuse(TOO_BIG);
  const json = jsonIn(input.replace(/^\uFEFF/, "")).trim();
  if (!json) refuse("There is nothing to import");
  let root: unknown;
  try { root = JSON.parse(json); } catch (e) { refuse(`This isn't valid JSON: ${message(e)}`); }
  const file = root as Obj | null;
  if (typeof file !== "object" || file?.app !== APP) refuse("This isn't a KAutos auto");
  if (typeof file.version === "number" && file.version > VERSION) refuse("This file is from a newer KAutos. Reload this page and try again");
  if (file.version !== VERSION) refuse(`version must be ${VERSION}`);

  const o = obj(file.project, "project"), fresh = newProject(), name = o.name === undefined ? fresh.name : str(o.name, "name"), bad = validateProjectName(name);
  if (bad) refuse(`The name ${quoted(name)} can't be used. ${bad}`);
  const settings = readSettings(o), poses = o.poses === undefined ? fresh.poses : readPoses(o.poses);
  const at: At = { size: settings.field.size, poses: new Set([...DEFAULT_POSES, ...poses].map(q => q.name)) };
  const p: Project = {
    ...fresh, ...settings, name: freeName(new Set(taken), name), poses,
    ...(o.alliance !== undefined && { alliance: oneOf("RED", "BLUE").read(o.alliance, "alliance", at) }),
    ...(o.start !== undefined && { start: pose.read(o.start, "start", at) }),
    ...(o.park !== undefined && { park: pose.read(o.park, "park", at) }),
    ...(o.steps !== undefined && { steps: readSteps(o.steps, at) }),
    ...(o.tripColors !== undefined && { tripColors: readColors(o.tripColors) }),
  };
  walk(p.steps, s => { s.name ||= newStep(p, s.kind).name; });
  walk(p.steps, s => { const why = validateStepName(p, s.id, s.name); if (why) refuse(`Step ${quoted(s.name)}: ${why}`); });

  const q = repair(p), names = new Map<string, string>(), stops = new Map<string, string | undefined>();
  walk(q.steps, s => { names.set(s.id, s.name); if (s.kind === "intake") stops.set(s.id, s.params.stopAfter); });
  walk(p.steps, s => {
    if (s.kind === "intake" && s.params.stopAfter !== stops.get(s.id)) refuse(`Step ${quoted(s.name)}: it can't stop when ${quoted(names.get(s.params.stopAfter!))} ends, because the intake doesn't run until then`);
  });
  try { simulate(q); } catch (e) { refuse(`KAutos can't run this auto: ${message(e)}`); }
  return q;
}

/** An auto from a file or a pasted text, which nobody has checked. It is a new one: `taken` has the names it can't have. Never throws. */
export function parseAuto(text: string, taken: string[]): { ok: true; project: Project } | { ok: false; reason: string } {
  try { return { ok: true, project: readAuto(text, taken) }; }
  catch (e) { return { ok: false, reason: e instanceof Refusal ? e.message : `KAutos couldn't read this: ${message(e)}` }; }
}
