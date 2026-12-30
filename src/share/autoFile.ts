import { DEFAULT_FIELD, DEFAULT_POSES } from "../field/field";
import { wrapDeg, type Vec } from "../field/geom";
import { freeName, LIMITS, MAX_BENDS, MAX_POLLEN, newProject, newStep, repair, validatePoseName, validateProjectName, validateStepName, walk } from "../model/project";
import { DEFAULT_SETTINGS, FIELD_MAX, rangeOf, read, SETTINGS, write } from "../model/settings";
import type { After, NamedPose, Pose, Project, Step, StepKind, Waypoint } from "../model/types";
import { isShaped } from "../sim/pursuit";
import { simulate } from "../sim/simulate";
import { isJava, readJava, Refusal } from "./javaFile";

const APP = "kautos", VERSION = 1;
export const MAX_BYTES = 1024 * 1024;
export const TOO_BIG = "This is over 1 MB, which is too big for an auto";
/** More than any real auto needs, and few enough to check at once. */
const MAX_STEPS = 300, MAX_POINTS = 500, MAX_POSES = 200, MAX_DEPTH = 10;

/** An auto as a file, for another computer. */
export const autoFile = (p: Project): { name: string; text: string } =>
  ({ name: `${p.name}.kautos.json`, text: JSON.stringify({ app: APP, version: VERSION, project: p }, null, 2) });

// ---- values. Whatever was written, a value read is one the app could have made itself, or else it is refused and never changed to fit.

/** Where a value is, for the reason, and the poses a point can name. */
interface At { step?: string; part?: string; poses?: Set<string> }
function refuse(what: string, at?: At, more = ""): never {
  throw new Refusal(`${at?.step ? `${at.step}: ` : ""}${what}${at?.part ? ` in ${at.part}` : ""}${more}`);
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

const has = (o: Obj, key: string): boolean => Object.hasOwn(o, key);

/** How good a guess the key `b` is for what was written, best first: the same but for capitals, cut short, a letter or two off, with more after it, or no guess at all. */
function guess(a: string, b: string): number {
  [a, b] = [a.toLowerCase(), b.toLowerCase()];
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (short === long) return 0;
  if (short.length > 3 && long.startsWith(short)) return short === a ? 1 : 3;
  if (short.length < 4 || long.length - short.length > 2) return Infinity;
  let row = Array.from({ length: b.length + 1 }, (_, j) => j); // edits from what is read of `a` to the first j letters of `b`
  for (let i = 1; i <= a.length; i++) row = row.reduce<number[]>((next, up, j) => [...next, j === 0 ? i : Math.min(up + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))], []);
  return row[b.length]! <= (short.length < 6 ? 1 : 2) ? 2 : Infinity;
}
/** Refuses a key KAutos doesn't know: left out, it could mean another auto. `others`: keys KAutos has elsewhere, and what is wrong with them here. */
function known(o: Obj, keys: readonly string[], at?: At, ...others: [keys: readonly string[], wrong: string][]): void {
  const key = Object.keys(o).find(k => !keys.includes(k));
  if (key === undefined) return;
  const wrong = others.find(([ks]) => ks.includes(key))?.[1], best = Math.min(...keys.map(k => guess(key, k))), like = best < Infinity ? keys.filter(k => guess(key, k) === best) : [];
  if (wrong) refuse(`${quoted(key)} ${wrong}`, at);
  refuse(`${quoted(key)} isn't a KAutos setting`, at, like.length === 1 ? `. Did you mean ${quoted(like[0])}?` : "");
}
function required(o: Obj, key: string, at?: At): unknown {
  if (!has(o, key)) refuse(`${quoted(key)} is missing`, at);
  return o[key];
}

/** `is`: what is allowed, for whoever writes a file. */
export interface Rule<T = unknown> { is: string; read(v: unknown, key: string, at: At): T }

const num = (unit: string, { min, max }: { min: number; max: number }): Rule<number> => ({
  is: `${unit}, from ${min} to ${max}`,
  read(v, key, at) {
    if (typeof v !== "number" || !Number.isFinite(v)) refuse(`${key} must be a number`, at);
    if (v < min || v > max) refuse(`${key} must be between ${min} and ${max}`, at);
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
const method: Rule<string> = {
  is: "the name of a Java method, in lowerCamelCase with only letters and digits",
  read(v, key, at) { const s = str(v, key, at); if (!/^[a-z][A-Za-z0-9]*$/.test(s)) refuse(`${key} must be in lowerCamelCase with only letters and digits`, at); return s; },
};
const ref: Rule<string> = { is: "the name of a step in the same list", read: str };

/** Places are held to the largest field there is, not to this one: the editor lets a field shrink under them. */
const MM = num("mm", { min: 0, max: FIELD_MAX }), DEG = num("degrees", { min: -360, max: 360 });
const pose: Rule<Pose> = {
  is: `\`{ "x", "y", "deg" }\`, with x and y in ${MM.is}, and deg in ${DEG.is}`,
  read: (v, key, at) => readPose(v, key, at),
};
/** `more`: keys beside x, y and deg. */
function readPose(v: unknown, key: string, at: At, ...more: string[]): Pose {
  const o = obj(v, key, at), here = { ...at, part: key };
  known(o, ["x", "y", "deg", ...more], here);
  const deg = DEG.read(o.deg, "deg", here);
  return { x: MM.read(o.x, "x", here), y: MM.read(o.y, "y", here), deg: Math.abs(deg) > 180 ? wrapDeg(deg) : deg };
}
const CURVE = oneOf("bezier", "spline"), TURNS = oneOf("constant", "tangent", "reverse");
const points: Rule<Waypoint[]> = {
  is: `a list, in driving order, of ${pose.is}. With the follower "followPath" a point can also have "curve", ${CURVE.is}, with "bends", a list of at most ${MAX_BENDS} \`{ "x", "y" }\`, and "heading", ${TURNS.is}`,
  read: (v, key, at) => list(v, key, MAX_POINTS, at).map((w, i) => {
    const part = `point ${i + 1}`, out: Waypoint = readPose(w, part, at, "pose", "curve", "bends", "heading"), { pose: tag, curve, bends, heading } = w as Obj, here = { ...at, part };
    if (curve !== undefined) out.curve = CURVE.read(curve, "curve", here);
    if (heading !== undefined) out.heading = TURNS.read(heading, "heading", here);
    if (bends !== undefined) {
      if (!out.curve) refuse("bends need a curve", here);
      out.bends = readVecs(bends, "bends", MAX_BENDS, `bend %d of ${part}`, at);
    }
    if (tag === undefined) return out;
    if (!at.poses!.has(tag as string)) refuse(`there is no pose ${quoted(tag)}`, here);
    return { ...out, pose: tag as string };
  }),
};
const MS = num("ms", LIMITS.ms), CELL = oneOf("A", "B"), SIDE = oneOf("a", "b"), FLAG = oneOf(true, false);

type Params<K extends StepKind> = Extract<Step, { kind: K }>["params"];
/** Every value each kind of step takes, with what the inspector allows. A shot's `gateMs` may pass its `readyTimeoutMs`: the inspector lets that one be lowered later. */
export const RULES: { [K in StepKind]: { [P in keyof Params<K>]-?: Rule<NonNullable<Params<K>[P]>> } } = {
  drive: { waypoints: points, follower: oneOf("adaptive", "legacy", "followPath"), timeoutMs: MS, finalRadiusMm: num("mm", LIMITS.finalRadiusMm), angleLockDeg: num("degrees", LIMITS.angleLockDeg), planStart: pose, speed: num("of the usual speed", LIMITS.speed), afterFeed: FLAG },
  shoot: { target: oneOf("auto", "A", "B"), readyTimeoutMs: MS, shootTimeMs: MS, gateMs: MS, raise: oneOf("front", "back", "both") },
  spinUp: { cell: CELL, pose },
  intake: { side: oneOf("front", "back", "both"), stopAfter: ref, timeMs: MS },
  flower: { flower: oneOf(1, 2), intakeTimeMs: MS, intakePose: pose, flowerSideOnly: FLAG, planStart: pose, follower: oneOf("followPath"), via: pose },
  pivot: { side: oneOf("front", "back"), pos: oneOf("up", "down") },
  wait: { ms: MS },
  arm: { pos: oneOf("UP", "HOVER", "DOWN"), waitBeforeMs: MS, waitAfterMs: MS },
  look: { cell: CELL, timeoutMs: MS, whileParked: FLAG },
  section: { description: text },
  pickByHive: { cell: CELL, force: SIDE, aName: method, bName: method },
  pickBySide: { force: SIDE, aName: method, bName: method },
};
/** What a step can't do without. A step list can't either. */
export const REQUIRED: Partial<Record<StepKind, string>> = { drive: "waypoints", wait: "ms" };
/** Choices that a file may leave out, but whoever wrote it should hear what they became. */
const CHOICES = ["target", "side", "cell", "pos"];
/** A choice left out, and the step it is for. */
interface Left { step: Step; key: string }
const KINDS = anyOf(Object.keys(RULES));
// Records, so that a key added to the type can't be forgotten here.
const PROJECT_KEYS = Object.keys({ version: 1, id: 1, name: 1, alliance: 1, start: 1, unplaced: 1, park: 1, pollen: 1, forceParkMsLeft: 1, startDelayMs: 1, field: 1, robot: 1, poses: 1, steps: 1, tripColors: 1, updatedAt: 1 } satisfies Record<keyof Project, 1>);
const STEP_KEYS = Object.keys({ id: 1, name: 1, kind: 1, after: 1, params: 1, color: 1, note: 1, collapsed: 1 } satisfies Record<keyof Step, 1>);
const OTHER_KIND: [string[], string] = [[...Object.values(RULES).flatMap(r => Object.keys(r)), "children", "branches"], "isn't a setting of this kind of step"];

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

/** Has `v` only keys that `base` has, all the way down? */
function sameShape(v: unknown, base: unknown, path: string): void {
  if (v === undefined || typeof base !== "object" || base === null) return;
  if (Array.isArray(base)) list(v, path, base.length).forEach((x, i) => sameShape(x, base[i], `${path}.${i}`));
  else {
    const o = obj(v, path);
    known(o, Object.keys(base), { part: path });
    for (const [k, b] of Object.entries(base)) sameShape(o[k], b, `${path}.${k}`);
  }
}

/** The robot, the field and the auto's times. */
function readSettings(o: Obj): typeof DEFAULT_SETTINGS {
  sameShape(o.robot, DEFAULT_SETTINGS.robot, "robot");
  sameShape(o.field, DEFAULT_SETTINGS.field, "field");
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
  const names = new Set<string>();
  return list(v, "poses", MAX_POSES).map((q, i) => {
    const name = str(obj(q, `Pose ${i + 1}`).name, `The name of pose ${i + 1}`);
    const bad = DEFAULT_POSES.some(d => d.name === name) ? null : validatePoseName(name);
    if (bad) refuse(`The pose name ${quoted(name)} can't be used. ${bad}`);
    if (names.has(name)) refuse(`The pose ${quoted(name)} is there twice`);
    names.add(name);
    return { name, ...readPose(q, `the pose ${name}`, {}, "name") };
  });
}

export const POLLEN = `a list of \`{ "x", "y" }\`, with x and y in ${MM.is}, and ${MAX_POLLEN} at most`;
const readPollen = (v: unknown): Vec[] => readVecs(v, "pollen", MAX_POLLEN, "pollen %d", {});
/** Places without a heading. `each`: what one is called, with its number for %d. */
function readVecs(v: unknown, key: string, max: number, each: string, at: At): Vec[] {
  return list(v, key, max, at).map((b, i) => {
    const part = each.replace("%d", String(i + 1)), o = obj(b, part, at), here = { ...at, part };
    known(o, ["x", "y"], here);
    return { x: MM.read(o.x, "x", here), y: MM.read(o.y, "y", here) };
  });
}

function readColors(v: unknown): Record<number, string> {
  return Object.fromEntries(Object.entries(obj(v, "tripColors")).map(([n, c]) => {
    if (!/^[1-9]\d{0,2}$/.test(n)) refuse(`${quoted(n)} isn't a KAutos setting in tripColors`);
    if (typeof c !== "string" || !/^#[\da-f]{6}$/i.test(c)) refuse(`The colour of trip ${n} must be like #a1b2c3`);
    return [n, c];
  }));
}

const NO_STEPS: Project = { ...newProject(), steps: [] };
const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

/** Every step of an auto. The names of steps without one stay empty. `left` gets the choices left out. */
function readSteps(v: unknown, at: At, left: Left[]): Step[] {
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
      const step = { ...newStep(NO_STEPS, kind as StepKind), name }, params = o.params === undefined ? {} : obj(o.params, "params", here), values = Object.keys(RULES[step.kind]);
      const holds = step.kind === "section" ? "children" : step.kind === "pickByHive" || step.kind === "pickBySide" ? "branches" : null, keys = holds ? [...STEP_KEYS, holds] : STEP_KEYS;
      known(o, keys, here, [values, 'belongs inside "params"'], OTHER_KIND);
      known(params, values, here, [keys, 'belongs beside "params"'], OTHER_KIND);
      const needs = REQUIRED[step.kind];
      if (needs) required(params, needs, here);
      for (const [key, rule] of Object.entries<Rule>(RULES[step.kind])) {
        if (params[key] !== undefined) (step.params as Obj)[key] = rule.read(params[key], key, here);
        else if (CHOICES.includes(key)) left.push({ step, key });
      }
      if (step.kind === "drive" && step.params.follower !== "followPath" && step.params.waypoints.some(isShaped)) refuse('only the follower "followPath" can drive a curve or a heading of its own', here);
      if (o.id !== undefined && UUID.test(str(o.id, "id", here)) && !ids.has(o.id as string)) step.id = o.id as string;
      ids.add(step.id);
      if (o.color !== undefined) { step.color = str(o.color, "color", here); if (!/^#[\da-f]{6}$/i.test(step.color)) refuse("color must be like #a1b2c3", here); }
      if (o.note !== undefined) step.note = text.read(o.note, "note", here);
      if (o.collapsed !== undefined) step.collapsed = FLAG.read(o.collapsed, "collapsed", here);
      const within = name ? ` in ${quoted(name)}` : ` in step ${i + 1}${inside}`;
      if (step.kind === "section") step.children = readList(required(o, "children", here), "children", within, depth + 1, here);
      if (step.kind === "pickByHive" || step.kind === "pickBySide") {
        const sides = obj(required(o, "branches", here), "branches", here), part = { ...here, part: "branches" };
        known(sides, ["a", "b"], part);
        for (const k of ["a", "b"] as const) step.branches[k] = readList(required(sides, k, part), `branches.${k}`, `${within}, side ${k}`, depth + 1, here);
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
  known(o, ["mode", "ids"], { ...at, part: "after" });
  if (mode !== "custom" && has(o, "ids")) refuse('after.ids is only for the mode "custom"', at);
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

/** JSON.parse keeps the last of two equal keys without a word. `json` is valid, so a text with a colon after it is a key. */
function noRepeats(json: string): void {
  const open: Set<string>[] = [];
  for (const [mark, key] of json.matchAll(/("[^"\\]*(?:\\.[^"\\]*)*")(?=\s*:)|"[^"\\]*(?:\\.[^"\\]*)*"|[{}]/g)) {
    if (mark === "{") open.push(new Set());
    else if (mark === "}") open.pop();
    else if (key) {
      const name = JSON.parse(key) as string, keys = open.at(-1)!;
      if (keys.has(name)) refuse(`The key ${quoted(name)} is written twice in the same place`);
      keys.add(name);
    }
  }
}

/** Made by a version of KAutos that came after this one? */
export const isNewer = (v: unknown): boolean => typeof v === "object" && v !== null && "version" in v && typeof v.version === "number" && v.version > VERSION;

const message = (e: unknown): string => e instanceof Error ? e.message : String(e);

const names = (all: string[]): string => new Intl.ListFormat("en-GB").format(all);

/** What whoever wrote the file may not expect of the auto. */
function noteOn({ park, poses, alliance }: Project, given: Obj, left: Left[]): string | undefined {
  const chosen = new Map<string, string[]>(); // each choice, with the steps it was made for
  for (const { step, key } of left) { const what = `${key} ${(step.params as Obj)[key]}`; chosen.set(what, [...(chosen.get(what) ?? []), step.name]); }
  const choices = [...(given.alliance === undefined ? [`alliance ${alliance === "RED" ? "Red" : "Blue"}`] : []),
    ...[...chosen].map(([what, of]) => `${what} (${names(of.length > 3 ? [...of.slice(0, 2), `${of.length - 2} more`] : of)})`)];
  // A named pose is shared by being the same in every auto; the start and the park are the auto's own.
  const moved = poses.filter(q => !["ROBOT_START_POS", "PARK_POSITION"].includes(q.name) && DEFAULT_POSES.some(d => d.name === q.name && (d.x !== q.x || d.y !== q.y || d.deg !== q.deg))).map(q => q.name);
  return [
    given.park === undefined && `The file has no park position, so this auto has the usual one: x ${park.x}, y ${park.y}, heading ${park.deg}.`,
    moved.length > 0 && `${names(moved)} ${moved.length > 1 ? "aren't where they are" : "isn't where it is"} on this computer. This auto keeps the numbers from the file.`,
    choices.length > 0 && `The file leaves out some choices, so check them: ${names(choices)}.`,
  ].filter(Boolean).join(" ") || undefined;
}

const FROM_JAVA = "Java has no colours, notes, placed pollen or simulator settings, so this auto has the usual ones.";

function readAuto(input: string, taken: string[]): { project: Project; note?: string } {
  if (input.length > MAX_BYTES) refuse(TOO_BIG);
  const json = jsonIn(input.replace(/^\uFEFF/, "")).trimEnd();
  if (!json.trim()) refuse("There is nothing to import");
  if (isJava(json)) {
    const { file, lineOf } = readJava(json);
    try {
      const { project, note } = readRoot(file, taken);
      return { project, note: [FROM_JAVA, note].filter(Boolean).join(" ") };
    } catch (e) {
      const step = e instanceof Refusal && /^Step "([^"]*)"/.exec(e.message)?.[1], line = step ? lineOf(step) : undefined;
      if (line) throw new Refusal(`Line ${line}: ${message(e)}`);
      throw e;
    }
  }
  let root: unknown;
  try { root = JSON.parse(json); } catch (e) { refuse(`This isn't valid JSON: ${message(e)}`); }
  if (typeof root === "object" && root !== null && (root as Obj).app === APP && !isNewer(root) && !isNewer((root as Obj).project)) noRepeats(json);
  return readRoot(root, taken);
}

function readRoot(root: unknown, taken: string[]): { project: Project; note?: string } {
  const file = root as Obj | null;
  if (typeof file !== "object" || file?.app !== APP) refuse("This isn't a KAutos auto");
  if (isNewer(file) || isNewer(file.project)) refuse("This file is from a newer KAutos. Reload this page and try again");
  if (file.version !== VERSION) refuse(`version must be ${VERSION}`);

  known(file, ["app", "version", "project"], undefined, [PROJECT_KEYS, 'belongs inside "project"']);
  const o = obj(file.project, "project"), fresh = newProject(), name = o.name === undefined ? fresh.name : str(o.name, "name"), bad = validateProjectName(name);
  if (bad) refuse(`The name ${quoted(name)} can't be used. ${bad}`);
  known(o, PROJECT_KEYS, undefined, [Object.keys(DEFAULT_SETTINGS.robot), 'belongs inside "robot"'], [Object.keys(DEFAULT_FIELD), 'belongs inside "field"']);
  if (o.version !== undefined && o.version !== VERSION) refuse(`version must be ${VERSION} in project`);
  const settings = readSettings(o), poses = o.poses === undefined ? fresh.poses : readPoses(o.poses);
  const left: Left[] = [], at: At = { poses: new Set([...DEFAULT_POSES, ...poses].map(q => q.name)) };
  const p: Project = {
    ...fresh, ...settings, name: freeName(new Set(taken), name), poses,
    ...(o.alliance !== undefined && { alliance: oneOf("RED", "BLUE").read(o.alliance, "alliance", at) }),
    start: pose.read(required(o, "start"), "start", at),
    ...(o.unplaced !== undefined && { unplaced: oneOf<true>(true).read(o.unplaced, "unplaced", at) }),
    ...(o.park !== undefined && { park: pose.read(o.park, "park", at) }),
    ...(Array.isArray(o.pollen) && o.pollen.length === 0 ? {} : o.pollen !== undefined && { pollen: readPollen(o.pollen) }),
    steps: readSteps(required(o, "steps"), at, left),
    ...(o.tripColors !== undefined && { tripColors: readColors(o.tripColors) }),
  };
  if (p.unplaced && p.steps.length) refuse('This auto has steps, but its robot isn\'t placed yet. Leave out "unplaced" if start is right');
  walk(p.steps, s => { s.name ||= newStep(p, s.kind).name; });
  walk(p.steps, s => { const why = validateStepName(p, s.id, s.name); if (why) refuse(`Step ${quoted(s.name)}: ${why}`); });

  const q = repair(p), names = new Map<string, string>(), stops = new Map<string, string | undefined>();
  walk(q.steps, s => { names.set(s.id, s.name); if (s.kind === "intake") stops.set(s.id, s.params.stopAfter); });
  walk(p.steps, s => {
    if (s.kind === "intake" && s.params.stopAfter !== stops.get(s.id)) refuse(`Step ${quoted(s.name)}: it can't stop when ${quoted(names.get(s.params.stopAfter!))} ends, because the intake doesn't run until then`);
  });
  try { simulate(q); } catch (e) { refuse(`KAutos can't run this auto: ${message(e)}`); }
  return { project: q, note: noteOn(q, o, left) };
}

/** An auto from a file or a pasted text, which nobody has checked. It is a new one: `taken` has the names it can't have. `note`: what to tell about it. Never throws. */
export function parseAuto(text: string, taken: string[]): { ok: true; project: Project; note?: string } | { ok: false; reason: string } {
  try { return { ok: true, ...readAuto(text, taken) }; }
  catch (e) { return { ok: false, reason: e instanceof Refusal ? e.message : `KAutos couldn't read this: ${message(e)}` }; }
}
