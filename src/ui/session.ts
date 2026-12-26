import { findStep, freeName, newProject, repair, withPoses } from "../model/project";
import type { Pose, Project } from "../model/types";
import { simulate } from "../sim/simulate";
import { isNewer } from "../share/autoFile";
import { isGone, listAutos, loadAuto, loadDefaults, loadPoses, storedText, unreadable, type Store, type Unreadable } from "../store/library";

export type Sel = { kind: "none" } | { kind: "start" } | { kind: "step"; id: string } | { kind: "waypoint"; id: string; index: number };
export type Tool = "select" | "draw" | "pan" | "pollen";
export const GRID_KEY = "kautos.v1.grid";

/** Chooses where the robot starts. */
export function putDown({ unplaced: _, ...p }: Project, start: Pose): Project { return { ...p, start }; }

/** A new auto under the first free name of NewAuto, NewAuto2, …, with this browser's default settings. */
export function freshProject(st: Store, alliance: "RED" | "BLUE" = "RED"): Project {
  return withPoses({ ...newProject(freeName(new Set(listAutos(st).map(a => a.name)), "NewAuto")), ...loadDefaults(st), alliance, unplaced: true }, loadPoses(st));
}

/** What couldn't be opened, and a copy of it: a file's name and its text. `id`: the stored auto, when it is only that one. */
export interface OpenError { title: string; detail: string; file: string; text: string; id?: string }

/** The file a copy is saved as. */
export const copyName = (u: Unreadable): string => `${u.name ?? "saved-autos"}.json`;

const openError = (was: Unreadable | null): OpenError | null => was && {
  ...(was.name !== null && isNewer(JSON.parse(was.text)) ? { title: `"${was.name}" is from a newer KAutos`, detail: "Reload this page to open it. Nothing was deleted" }
    : { title: was.name === null ? "Couldn't read the saved autos" : `Couldn't open "${was.name}"`, detail: "Nothing was deleted. Download a copy to have it repaired" }),
  file: copyName(was), text: was.text, ...(was.id !== undefined && { id: was.id }),
};

/** Never writes, though an old auto may come back repaired. A stored auto that can't be read or simulated stays stored, and a fresh project comes back in its place (`opened` is false; `missing`: nothing is stored under that id).
 *  `base`: the text it is stored as, or null for a fresh one.
 *  `error` is about that auto, or else about anything stored that can't be read. */
export function openAuto(st: Store, id: string | null): { project: Project; base: string | null; opened: boolean; missing: boolean; error: OpenError | null } {
  const stored = id === null ? null : loadAuto(st, id);
  const failed = () => {
    const was = storedText(st, id);
    return { project: freshProject(st), base: null, opened: false, missing: id !== null && isGone(st, id), error: openError(was ?? unreadable(st)) };
  };
  if (!stored) return failed();
  try {
    const project = withPoses(repair(stored), loadPoses(st));
    simulate(project);
    return { project, base: JSON.stringify(stored), opened: true, missing: false, error: openError(unreadable(st)) };
  } catch { return failed(); }
}

/** Nothing to undo between these two. */
export const sameAuto = (a: Project, b: Project): boolean => a === b || JSON.stringify({ ...a, updatedAt: 0 }) === JSON.stringify({ ...b, updatedAt: 0 });

/** Undo and delete can remove what was selected. */
export function validSel(p: Project, sel: Sel): Sel {
  if (sel.kind !== "step" && sel.kind !== "waypoint") return sel;
  const step = findStep(p, sel.id)?.step;
  if (!step) return { kind: "none" };
  if (sel.kind === "waypoint" && !(step.kind === "drive" && sel.index < step.params.waypoints.length)) return { kind: "step", id: sel.id };
  return sel;
}

export type KeyCmd = "play" | "back100" | "fwd100" | "undo" | "redo" | "export" | "addStep" | "duplicate" | "moveUp" | "moveDown" | "deleteStep" | "deleteNode" | "drawUndoPoint" | "drawFinish" | "drawCancel" | "deselect" | "turnStart";

const PLAIN: Record<string, KeyCmd> = { " ": "play", ArrowLeft: "back100", ArrowRight: "fwd100", a: "addStep" };
const MOVE: Record<string, KeyCmd> = { ArrowUp: "moveUp", ArrowDown: "moveDown" };
const DRAW: Record<string, KeyCmd> = { Backspace: "drawUndoPoint", Delete: "drawUndoPoint", Enter: "drawFinish", Escape: "drawCancel" };

/** The one map from global keys to commands. `typing` = focus is in a text field, `overlay` = an open menu or sheet owns the keys, `placing` = a new auto's robot isn't on the field yet. */
export function keyAction(e: { key: string; meta: boolean; shift: boolean; alt?: boolean; typing: boolean }, ctx: { tool: Tool; sel: Sel; overlay: boolean; placing: boolean }): KeyCmd | null {
  if (e.typing || ctx.overlay) return null;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const onStep = ctx.sel.kind === "step" && ctx.tool !== "draw";
  if (e.meta) {
    if (key === "z" && !e.alt) return e.shift ? "redo" : "undo";
    if (key === "d" && !e.shift && !e.alt) return onStep ? "duplicate" : null;
    return key === "e" && !e.shift ? "export" : null;
  }
  if (e.alt) return (!ctx.placing && onStep && MOVE[key]) || null;
  if (ctx.placing) return key === "r" ? "turnStart" : null;
  if (ctx.tool === "draw" && DRAW[key]) return DRAW[key];
  if (ctx.tool === "pollen" && key === "Escape") return "drawFinish";
  if (key === "Delete" || key === "Backspace") return ctx.tool === "pollen" ? null : ctx.sel.kind === "waypoint" ? "deleteNode" : ctx.sel.kind === "step" ? "deleteStep" : null;
  if (key === "Escape") return ctx.sel.kind === "none" ? null : "deselect";
  return PLAIN[key] ?? null;
}
