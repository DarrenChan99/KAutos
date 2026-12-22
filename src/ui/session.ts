import { findStep, newProject, repair } from "../model/project";
import type { Project } from "../model/types";
import { simulate } from "../sim/simulate";
import { listAutos, loadAuto, loadDefaults, storedText, type Store } from "../store/library";

export type Sel = { kind: "none" } | { kind: "start" } | { kind: "step"; id: string } | { kind: "waypoint"; id: string; index: number };
export type Tool = "select" | "draw" | "pan";
export type ThemePref = "system" | "light" | "dark";
export const THEME_KEY = "kautos.v1.theme";
export const GRID_KEY = "kautos.v1.grid";

/** A new auto under the first free name of NewAuto, NewAuto2, …, with this browser's default settings. */
export function freshProject(st: Store, alliance: "RED" | "BLUE" = "RED"): Project {
  const taken = new Set(listAutos(st).map(a => a.name));
  let name = "NewAuto";
  for (let n = 2; taken.has(name); n++) name = `NewAuto${n}`;
  return { ...newProject(name), ...loadDefaults(st), alliance };
}

/** What couldn't be opened, and a copy of it: a file's name and its text. */
export interface OpenError { title: string; detail: string; file: string; text: string }

/** Never writes, though an old auto may come back repaired. A stored auto that can't be read or simulated stays stored, and comes back as a fresh project plus the error. */
export function openAuto(st: Store, id: string | null): { project: Project; error: OpenError | null } {
  const stored = id === null ? null : loadAuto(st, id);
  const failed = (): { project: Project; error: OpenError | null } => {
    const was = storedText(st, id);
    return { project: freshProject(st), error: was && {
      title: was.name === null ? "Couldn't read the saved autos" : `Couldn't open "${was.name}"`,
      detail: "Nothing was deleted. Download a copy to have it repaired", file: `${was.name ?? "saved-autos"}.json`, text: was.text,
    } };
  };
  if (!stored) return failed();
  try {
    const project = repair(stored);
    simulate(project);
    return { project, error: null };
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

export type KeyCmd = "play" | "back100" | "fwd100" | "undo" | "redo" | "export" | "addStep" | "deleteStep" | "deleteNode" | "drawUndoPoint" | "drawFinish" | "drawCancel";

const PLAIN: Record<string, KeyCmd> = { " ": "play", ArrowLeft: "back100", ArrowRight: "fwd100", a: "addStep" };
const DRAW: Record<string, KeyCmd> = { Backspace: "drawUndoPoint", Delete: "drawUndoPoint", Enter: "drawFinish", Escape: "drawCancel" };

/** The one map from global keys to commands. `typing` = focus is in a text field, `overlay` = an open menu or sheet owns the keys. */
export function keyAction(e: { key: string; meta: boolean; shift: boolean; typing: boolean }, ctx: { tool: Tool; sel: Sel; overlay: boolean }): KeyCmd | null {
  if (e.typing || ctx.overlay) return null;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (e.meta) {
    if (key === "z") return e.shift ? "redo" : "undo";
    return key === "e" && !e.shift ? "export" : null;
  }
  if (ctx.tool === "draw" && DRAW[key]) return DRAW[key];
  if (key === "Delete" || key === "Backspace") return ctx.sel.kind === "waypoint" ? "deleteNode" : ctx.sel.kind === "step" ? "deleteStep" : null;
  return PLAIN[key] ?? null;
}
