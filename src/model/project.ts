import { DEFAULT_POSES } from "../field/field";
import type { Vec } from "../field/geom";
import { endWaits, findCycles, reach, resolveDeps } from "./deps";
import { DEFAULT_SETTINGS, settingsFrom } from "./settings";
import type { Branching, NamedPose, Project, Step, StepKind, Waypoint } from "./types";
import { TEMPLATE_CLASSES, TEMPLATE_CONSTANTS, TEMPLATE_IDENTIFIERS } from "../export/template";

const PALETTE = ["#C7B8FF", "#5FE0CF", "#FFC94D", "#FF8FC1", "#FFAD7A", "#E4EE7A", "#F59BFF", "#D3DAE6"];

const JAVA_KEYWORDS = "abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null var record yield".split(" ");
const SYSTEM = ["ROBOT_START_POS", "PARK_POSITION"];
const RESERVED = new Set([...JAVA_KEYWORDS, ...TEMPLATE_IDENTIFIERS]);

/** How long an intake runs when no step ends it. */
export const INTAKE_MS = 1500;
/** How long a look waits for the camera unless the step says. */
export const LOOK_TIMEOUT_MS = 2000;
/** What the inspector and an imported file allow. */
export const LIMITS = { ms: { min: 0, max: 30000 }, finalRadiusMm: { min: 5, max: 500 }, angleLockDeg: { min: 1, max: 180 }, speed: { min: 0.1, max: 1 } };

export type Hit = { step: Step; list: Step[]; parent: Step | null };
type Branch = "a" | "b" | null;

const clone = <T,>(v: T): T => structuredClone(v);
const stamp = (p: Project): Project => ({ ...p, updatedAt: Date.now() });

export function newProject(name = "NewAuto"): Project {
  const pose = (n: string) => { const { x, y, deg } = DEFAULT_POSES.find(q => q.name === n)!; return { x, y, deg }; };
  return {
    version: 1, id: crypto.randomUUID(), name, alliance: "RED",
    start: pose("ROBOT_START_POS"), park: pose("PARK_POSITION"),
    ...clone(DEFAULT_SETTINGS), poses: clone(DEFAULT_POSES),
    steps: [], updatedAt: Date.now(),
  };
}

export const isBranch = (s: Step): s is Branching => s.kind === "pickByHive" || s.kind === "pickBySide";

export const otherSide = (side: "a" | "b"): "a" | "b" => side === "a" ? "b" : "a";

/** A stored auto made fit for this version, with any default pose that is newer than it. */
export function repair(p: Project): Project {
  const q = { ...clone(p), ...settingsFrom(p) };
  q.poses.push(...clone(DEFAULT_POSES).filter(d => !q.poses.some(o => o.name === d.name)));
  endIntakes(q);
  return q;
}

export function walk(steps: Step[], fn: (s: Step, list: Step[], parent: Step | null) => void, parent: Step | null = null): void {
  for (const s of [...steps]) {
    fn(s, steps, parent);
    if (s.kind === "section") walk(s.children, fn, s);
    else if (isBranch(s)) { walk(s.branches.a, fn, s); walk(s.branches.b, fn, s); }
  }
}

export function findStep(p: Project, id: string): Hit | null {
  let hit: Hit | null = null;
  walk(p.steps, (step, list, parent) => { if (step.id === id) hit = { step, list, parent }; });
  return hit;
}

function allSteps(p: Project): Step[] {
  const out: Step[] = [];
  walk(p.steps, s => out.push(s));
  return out;
}

export function newStep(p: Project, kind: StepKind): Step {
  const all = allSteps(p);
  let n = 1;
  while (nameClash(all, { kind, name: `${kind}${n}` })) n++;
  const base = { id: crypto.randomUUID(), name: `${kind}${n}`, after: { mode: "prev" } as const };
  const color = PALETTE[all.filter(s => s.kind === "drive" || s.kind === "flower").length % PALETTE.length];
  const last = all.filter(s => s.kind === "drive").at(-1), follower = last?.params.follower ?? "adaptive"; // a new step drives like the last one
  switch (kind) {
    case "drive": return { ...base, kind, color, params: { waypoints: [], follower, finalRadiusMm: 50, angleLockDeg: 5 } };
    case "shoot": return { ...base, kind, params: { target: "auto" } };
    case "spinUp": return { ...base, kind, params: { cell: "A" } };
    case "intake": return { ...base, kind, params: { side: "back" } };
    case "flower": return { ...base, kind, color, params: { flower: 1, intakeTimeMs: 1000, flowerSideOnly: true, ...(follower === "followPath" && { follower }) } };
    case "pivot": return { ...base, kind, params: { side: "back", pos: "down" } };
    case "wait": return { ...base, kind, params: { ms: 500 } };
    case "arm": return { ...base, kind, params: { pos: "DOWN" } };
    case "look": return { ...base, kind, params: { cell: "A" } };
    case "section": return { ...base, kind, params: {}, children: [] };
    case "pickByHive": return { ...base, kind, params: { cell: "A" }, branches: { a: [], b: [] } };
    case "pickBySide": return { ...base, kind, params: {}, branches: { a: [], b: [] } };
  }
}

/** The step Add step makes for a place in a list: an intake runs beside the drive before it, or else for a fixed time. */
export function newStepAt(p: Project, owner: string | null, branch: Branch, index: number, kind: StepKind): Step {
  const s = newStep(p, kind);
  if (s.kind !== "intake") return s;
  const prev = listOf(p, owner, branch)?.[index - 1];
  return prev?.kind === "drive"
    ? { ...s, after: { mode: "withPrev" }, params: { ...s.params, stopAfter: prev.id } }
    : { ...s, params: { ...s.params, timeMs: INTAKE_MS } };
}

/** What Add step inserts, in order; the step asked for is last. A HIVE branch only knows what a look before it saw, so it brings one. */
export function newStepsAt(p: Project, owner: string | null, branch: Branch, index: number, kind: StepKind): Step[] {
  const s = newStepAt(p, owner, branch, index, kind);
  if (s.kind !== "pickByHive") return [s];
  const { cell } = s.params, prev = listOf(p, owner, branch)?.[index - 1];
  return prev?.kind === "look" && prev.params.cell === cell ? [s] : [newLook(p, cell), s];
}

const newLook = (p: Project, cell: "A" | "B"): Step => ({ ...newStep(p, "look"), kind: "look", params: { cell } });

/** What the two sides of a branch are called in the Java. */
export function branchNames(s: Pick<Branching, "kind" | "name"> & { params?: { aName?: string; bName?: string } }): { a: string; b: string } {
  const [a, b] = s.kind === "pickBySide" ? ["Low", "High"] : ["Up", "Down"];
  return { a: s.params?.aName ?? s.name + a, b: s.params?.bName ?? s.name + b };
}

type Named = Pick<Step, "kind" | "name"> & { params?: object };

/** Java identifiers the exporter may declare for a step besides its own name (each set var also names a build<Cap> method). An intake's counts even while nothing stops it. */
function generatedNames(s: Named): string[] {
  if (s.kind === "intake") return [`${s.name}Stop`];
  if (s.kind === "pickByHive" || s.kind === "pickBySide") return Object.values(branchNames(s as Branching));
  return [];
}

/** Why `s` can't have its name beside `others`. */
function nameClash(others: Step[], s: Named): string | null {
  const { name } = s;
  if (others.some(o => o.name === name)) return `"${name}" is already used`;
  // build<Cap(x)> is injective on lowerCamel x, so unique identifiers also mean unique builder methods.
  const maker = others.find(o => generatedNames(o).includes(name));
  if (maker) return `"${name}" is the generated name of step "${maker.name}"`;
  const names = new Set(others.flatMap(o => [o.name, ...generatedNames(o)]));
  const own = generatedNames(s), hit = own.find((g, i) => names.has(g) || RESERVED.has(g) || g === name || own.indexOf(g) !== i);
  return hit ? `"${name}" would generate "${hit}", which is already used` : null;
}

/** The name it has if that is free beside `others`, or else that name with the first number that makes it so. */
export function freeStepName(others: Step[], s: Named): string {
  const free = (name: string) => /^[a-z][A-Za-z0-9]*$/.test(name) && !RESERVED.has(name) && !nameClash(others, { ...s, name });
  if (free(s.name)) return s.name;
  const base = /^[a-z][A-Za-z0-9]*?(?=\d*$)/.exec(s.name)?.[0] ?? s.kind;
  for (let n = 2; ; n++) if (free(`${base}${n}`)) return `${base}${n}`;
}

export function validateStepName(p: Project, id: string, name: string): string | null {
  if (!/^[a-z][A-Za-z0-9]*$/.test(name)) return "Use lowerCamel letters and digits, starting with a lowercase letter";
  if (RESERVED.has(name)) return `"${name}" is reserved`;
  const all = allSteps(p), self = all.find(s => s.id === id);
  return nameClash(all.filter(s => s !== self), { kind: self?.kind ?? "wait", params: self?.params, name });
}

/** Why a side of a branch can't have this name. */
export function validateBranchName(p: Project, s: Branching, side: "a" | "b", name: string): string | null {
  if (!/^[a-z][A-Za-z0-9]*$/.test(name)) return "Use lowerCamel letters and digits, starting with a lowercase letter";
  const why = nameClash(allSteps(p).filter(o => o.id !== s.id), { ...s, params: { ...s.params, [`${side}Name`]: name } });
  return why && `"${name}" is already used or reserved`;
}

/** Every pose with a name. The start and park are the auto's own, whatever the saved list says. */
export const posesOf = (p: Project): NamedPose[] => [
  { name: "ROBOT_START_POS", ...p.start }, { name: "PARK_POSITION", ...p.park },
  ...p.poses.filter(q => !SYSTEM.includes(q.name)),
];

export function validatePoseName(name: string): string | null {
  if (!/^[A-Z][A-Z0-9_]*$/.test(name)) return "Use UPPER_SNAKE_CASE, starting with a letter";
  if (SYSTEM.includes(name)) return `"${name}" is a system pose`;
  if (TEMPLATE_CONSTANTS.includes(name)) return `"${name}" is reserved`;
  return null;
}

// ---- the shape of a drive's path
/** More than any real curve needs. */
export const MAX_BENDS = 8;
type Shape = Pick<Waypoint, "curve" | "bends" | "heading">;

/** A point put somewhere else, still reached the same way. */
export const moved = ({ curve, bends, heading }: Waypoint, to: Waypoint): Waypoint => ({ ...to, ...(curve && { curve, ...(bends && { bends }) }), ...(heading && { heading }) });

/** Changes how a drive gets to one of its points. Only the followPath follower can drive a curve or keep a heading, so that is what the drive then uses. */
export const shapePoint = (p: Project, id: string, i: number, change: Shape): Project => updateStep(p, id, s => {
  const was = s.kind === "drive" && s.params.waypoints[i];
  if (!was) return s;
  const { x, y, deg, pose, ...shape } = { ...was, ...change }, w = moved(shape as Waypoint, { x, y, deg, ...(pose !== undefined && { pose }) });
  if (w.bends) w.bends = w.bends.slice(0, MAX_BENDS);
  return { ...s, params: { ...s.params, waypoints: s.params.waypoints.with(i, w), ...((w.curve || w.heading) && { follower: "followPath" as const }) } };
});

// ---- pollen placed on the field by hand
export const MAX_POLLEN = 40;

const setPollen = ({ pollen: _, ...p }: Project, list: Vec[]): Project => stamp(list.length ? { ...p, pollen: list } : p);

/** To the mm, with the whole ball inside the walls. */
function inWalls({ field: { size, ballDiameter } }: Project, { x, y }: Vec): Vec {
  const r = ballDiameter / 2, hold = (v: number) => Math.min(size - r, Math.max(r, Math.round(v)));
  return { x: hold(x), y: hold(y) };
}
export const addPollen = (p: Project, at: Vec): Project => (p.pollen?.length ?? 0) >= MAX_POLLEN ? p : setPollen(p, [...(p.pollen ?? []), inWalls(p, at)]);
export const movePollen = (p: Project, i: number, to: Vec): Project => p.pollen?.[i] ? setPollen(p, p.pollen.with(i, inWalls(p, to))) : p;
export const removePollen = (p: Project, i: number): Project => p.pollen?.[i] ? setPollen(p, p.pollen.toSpliced(i, 1)) : p;
export const clearPollen = (p: Project): Project => p.pollen ? setPollen(p, []) : p;

/** Why a new position can't have this name in this auto. */
export const poseProblem = (p: Project, name: string): string | null =>
  validatePoseName(name) ?? (posesOf(p).some(q => q.name === name) ? `"${name}" is already used` : null);

export const isDefaultPose = (name: string): boolean => DEFAULT_POSES.some(q => q.name === name);

export const savePoseIn = (p: Project, { name, x, y, deg }: NamedPose): Project => stamp({ ...p, poses: [...p.poses, { name, x, y, deg }] });

/** The points on it stay where they are. The default ones stay too, as opening the auto would bring them back. */
export const removePose = (p: Project, name: string): Project => isDefaultPose(name) ? p : stamp({ ...p, poses: p.poses.filter(q => q.name !== name) });

/** An auto with the positions it doesn't have a pose of its own for. */
export const withPoses = (p: Project, poses: NamedPose[]): Project => ({ ...p, poses: [...p.poses, ...clone(poses).filter(d => !p.poses.some(o => o.name === d.name))] });

export function validateProjectName(name: string): string | null {
  if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) return "Use UpperCamelCase letters and digits";
  return TEMPLATE_CLASSES.includes(name) ? `"${name}" is a class the Java uses. Choose another name` : null;
}

/** The name, or the first free one of `base`2, `base`3, … */
export function freeName(taken: Set<string>, name: string, base = name): string {
  let out = name;
  for (let n = 2; taken.has(out); n++) out = `${base}${n}`;
  return out;
}

function listOf(p: Project, owner: string | null, branch: Branch): Step[] | null {
  if (owner === null) return p.steps;
  const o = findStep(p, owner)?.step;
  if (!o) return null;
  if (o.kind === "section") return o.children;
  if (isBranch(o)) return o.branches[branch ?? "a"];
  return null;
}

export function insertStep(p: Project, owner: string | null, branch: Branch, index: number, s: Step): Project {
  const q = clone(p);
  const list = listOf(q, owner, branch);
  if (!list) return p;
  list.splice(index, 0, clone(s));
  endIntakes(q);
  return stamp(q);
}

type Intake = Extract<Step, { kind: "intake" }>;

/** The step that ended this intake is gone or out of reach, so it ends by the clock. */
function endByTime(s: Intake): void {
  delete s.params.stopAfter;
  s.params.timeMs ??= INTAKE_MS;
}

/** What is over by the time `s` starts, so nothing here can stop it if it is an intake. */
export const overBefore = (list: Step[], s: Step): Set<string> => reach(endWaits(list), resolveDeps(list).get(s.id)!);

/** An intake must run and then end: with a sibling that ends after it starts and isn't waiting for it, or else by the clock. */
function endIntakes(p: Project): void {
  walk(p.steps, (s, list) => {
    if (s.kind !== "intake") return;
    const { stopAfter, timeMs } = s.params, deps = endWaits(list);
    if (stopAfter && overBefore(list, s).has(stopAfter)) return endByTime(s); // stopped before or as it starts, even with a time of its own
    if (timeMs !== undefined) return;
    const stuck = findCycles(list, deps);
    if (!stopAfter || !deps.has(stopAfter) || [...reach(deps, [stopAfter])].some(id => stuck.has(id))) endByTime(s);
  });
}

/** Would `next`, in place of the step with its id, wait for itself or make another step do so? */
export function addsLoop(list: Step[], next: Step): boolean {
  const loops = (s: Step) => { const l = list.map(o => o.id === s.id ? s : o); return findCycles(l, endWaits(l)).size; };
  const free: Step = { ...next, after: { mode: "none" }, ...(next.kind === "intake" && { params: { ...next.params, timeMs: 0 } }) } as Step;
  return loops(next) > loops(free);
}

/** Drop custom-dep ids and intake stopAfter that `bad` rejects, project-wide. */
function dropRefs(p: Project, bad: (id: string) => boolean, only?: string): void {
  walk(p.steps, s => {
    if (only && s.id !== only) return;
    if (s.after.mode === "custom") {
      const ids = s.after.ids.filter(x => !bad(x));
      s.after = ids.length ? { mode: "custom", ids } : { mode: "none" };
    }
    if (s.kind === "intake" && s.params.stopAfter && bad(s.params.stopAfter)) endByTime(s);
  });
}

/** Before `gone` leaves its list: what waited for it waits for what it waited for instead. Waiting for nothing, it would start with the auto. */
function bridge(list: Step[], gone: Step): void {
  const instead = resolveDeps(list).get(gone.id)!, next = list[list.indexOf(gone) + 1];
  if (next?.after.mode === "withPrev") next.after = clone(gone.after); // it starts when that one did, not with the step before it
  for (const s of list) {
    if (s === gone || s.after.mode !== "custom" || !s.after.ids.includes(gone.id)) continue;
    const ids = [...new Set(s.after.ids.flatMap(id => id === gone.id ? instead : [id]))].filter(id => id !== s.id && id !== gone.id);
    s.after = ids.length ? { mode: "custom", ids } : { mode: "none" };
  }
}

export function removeStep(p: Project, id: string): Project {
  const q = clone(p);
  const hit = findStep(q, id);
  if (!hit) return p;
  const gone = new Set<string>();
  walk([hit.step], s => gone.add(s.id));
  bridge(hit.list, hit.step);
  hit.list.splice(hit.list.indexOf(hit.step), 1);
  dropRefs(q, s => gone.has(s));
  endIntakes(q);
  return stamp(q);
}

export function updateStep(p: Project, id: string, patch: (s: Step) => Step): Project {
  const q = clone(p);
  const hit = findStep(q, id);
  if (!hit) return p;
  hit.list[hit.list.indexOf(hit.step)] = patch(hit.step);
  endIntakes(q);
  return stamp(q);
}

/** A look just before a HIVE branch, at its Cell. It starts when the branch would have, and the branch waits for it. */
export function addLook(p: Project, pickId: string): Project {
  const q = clone(p), hit = findStep(q, pickId);
  if (hit?.step.kind !== "pickByHive") return p;
  const { step, list } = hit;
  list.splice(list.indexOf(step), 0, { ...newLook(p, step.params.cell), after: step.after });
  step.after = { mode: "prev" };
  return stamp(q);
}

/** Edits a drive's points. */
export const setPoints = (p: Project, id: string, fn: (was: Waypoint[]) => Waypoint[]): Project =>
  updateStep(p, id, s => s.kind === "drive" ? { ...s, params: { ...s.params, waypoints: fn(s.params.waypoints) } } : s);

/** `index` is the position in the destination list after the step is lifted out. */
export function moveStep(p: Project, id: string, owner: string | null, branch: Branch, index: number): Project {
  const hit = findStep(p, id);
  if (!hit) return p;
  if (owner !== null) { // can't drop a step inside itself
    let inside = owner === id;
    walk([hit.step], s => { if (s.id === owner) inside = true; });
    if (inside) return p;
  }
  const q = clone(p);
  const h = findStep(q, id)!;
  const dest = listOf(q, owner, branch);
  if (!dest) return p;
  if (dest !== h.list) bridge(h.list, h.step);
  h.list.splice(h.list.indexOf(h.step), 1);
  dest.splice(index, 0, h.step);
  if (dest !== h.list) {
    const sib = new Set(dest.map(x => x.id));
    dropRefs(q, x => x === id, undefined); // (c) others referencing the moved step
    dropRefs(q, x => !sib.has(x), id);     // (a),(b) its own refs must be new siblings
  }
  endIntakes(q);
  return stamp(q);
}

/** One place up or down in its own list. Returns `p` itself at the end of it. */
export function nudgeStep(p: Project, id: string, by: -1 | 1): Project {
  const hit = findStep(p, id);
  if (!hit) return p;
  const to = hit.list.indexOf(hit.step) + by, { parent } = hit;
  if (to < 0 || to >= hit.list.length) return p;
  return moveStep(p, id, parent?.id ?? null, parent && isBranch(parent) ? (parent.branches.a === hit.list ? "a" : "b") : null, to);
}

/** A copy right after a step, with everything in it, and the copy's id. Null when the step is gone. */
export function duplicateStep(p: Project, id: string): { project: Project; id: string } | null {
  const q = clone(p), hit = findStep(q, id);
  if (!hit) return null;
  const copy: Step = { ...clone(hit.step), after: { mode: "prev" } }, ids = new Map<string, string>(), others = allSteps(q);
  walk([copy], s => {
    ids.set(s.id, s.id = crypto.randomUUID());
    s.name = freeStepName(others, s);
    others.push(s);
  });
  const to = (was: string) => ids.get(was) ?? was;
  walk([copy], s => {
    if (s.after.mode === "custom") s.after.ids = s.after.ids.map(to);
    if (s.kind === "intake" && s.params.stopAfter) s.params.stopAfter = to(s.params.stopAfter);
  });
  hit.list.splice(hit.list.indexOf(hit.step) + 1, 0, copy);
  endIntakes(q);
  return { project: stamp(q), id: copy.id };
}
