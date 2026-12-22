import type { Project } from "../model/types";
import { newProject, validateProjectName } from "../model/project";
import { settingsFrom, type Settings } from "../model/settings";

export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export const KEYS = { autos: "kautos.v1.autos", poses: "kautos.v1.poses", defaults: "kautos.v1.defaults", open: "kautos.v1.open" };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isPose = (v: unknown) => isObj(v) && ["x", "y", "deg"].every(k => Number.isFinite(v[k]));

export function isProject(v: unknown): v is Project {
  return isObj(v) && v.version === 1
    && typeof v.id === "string" && typeof v.name === "string"
    && (v.alliance === "RED" || v.alliance === "BLUE")
    && isPose(v.start) && isPose(v.park)
    && Number.isFinite(v.forceParkMsLeft) && Number.isFinite(v.startDelayMs) && Number.isFinite(v.updatedAt)
    && isObj(v.field) && isObj(v.robot)
    && Array.isArray(v.poses) && Array.isArray(v.steps);
}

/** Never throws. `bad` = unparseable text (kept untouched until a save backs it up); `failed` = getItem threw, so nothing is known. */
function read(st: Store): { map: Record<string, unknown>; bad: string | null; failed: boolean } {
  let raw: string | null;
  try { raw = st.getItem(KEYS.autos); } catch { return { map: {}, bad: null, failed: true }; }
  if (raw === null) return { map: {}, bad: null, failed: false };
  try {
    const v: unknown = JSON.parse(raw);
    if (isObj(v)) return { map: v, bad: null, failed: false };
  } catch { /* fall through */ }
  return { map: {}, bad: raw, failed: false };
}

const UNREADABLE = "Could not read saved autos; nothing was written";
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const projects = (map: Record<string, unknown>): Project[] => Object.values(map).filter(isProject);

export function listAutos(st: Store): { id: string; name: string; updatedAt: number }[] {
  return projects(read(st).map).map(({ id, name, updatedAt }) => ({ id, name, updatedAt })).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function loadAuto(st: Store, id: string): Project | null {
  const p = read(st).map[id];
  return isProject(p) ? p : null;
}

/** What is stored for an auto, as text. When nothing stored can be read, all of it, with no name. Null when there is nothing. */
export function storedText(st: Store, id: string | null): { name: string | null; text: string } | null {
  const { map, bad } = read(st), v = id === null ? undefined : map[id];
  if (bad !== null) return { name: null, text: bad };
  return v === undefined ? null : { name: isObj(v) && typeof v.name === "string" ? v.name : "Untitled", text: JSON.stringify(v) };
}

export function saveAuto(st: Store, p: Project): { ok: true } | { ok: false; reason: string } {
  const badName = validateProjectName(p.name);
  if (badName) return { ok: false, reason: badName };
  const { map, bad, failed } = read(st);
  if (failed) return { ok: false, reason: UNREADABLE };
  if (projects(map).some(q => q.name === p.name && q.id !== p.id)) return { ok: false, reason: `"${p.name}" is already used` };
  if (bad !== null) {
    // keep the unreadable text recoverable before this save replaces it
    try { st.setItem(`${KEYS.autos}.corrupt.${Date.now()}`, bad); }
    catch (e) { return { ok: false, reason: `Saved autos are unreadable and could not be backed up (${why(e)}); nothing was written` }; }
  }
  try {
    st.setItem(KEYS.autos, JSON.stringify({ ...map, [p.id]: { ...p, updatedAt: Date.now() } }));
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: `Could not save: ${why(e)}` };
  }
}

/** null on success, otherwise the reason (same convention as renameAuto). */
export function deleteAuto(st: Store, id: string): string | null {
  const { map, bad, failed } = read(st);
  if (failed) return UNREADABLE;
  if (bad !== null) return "Saved autos are unreadable; nothing was deleted";
  if (!(id in map)) return "Auto not found";
  delete map[id];
  try { st.setItem(KEYS.autos, JSON.stringify(map)); return null; }
  catch (e) { return `Could not delete: ${why(e)}`; }
}

export function duplicateAuto(st: Store, id: string): { ok: true; project: Project } | { ok: false; reason: string } {
  const src = loadAuto(st, id);
  if (!src) return { ok: false, reason: "Auto not found" };
  const taken = new Set(projects(read(st).map).map(p => p.name));
  let name = `${src.name}Copy`;
  for (let n = 2; taken.has(name); n++) name = `${src.name}Copy${n}`;
  const copy: Project = { ...structuredClone(src), id: newProject().id, name };
  const r = saveAuto(st, copy);
  return r.ok ? { ok: true, project: copy } : r;
}

export function renameAuto(st: Store, id: string, name: string): string | null {
  const p = loadAuto(st, id);
  if (!p) return "Auto not found";
  const r = saveAuto(st, { ...p, name });
  return r.ok ? null : r.reason;
}

/** The settings new autos start with in this browser. */
export function loadDefaults(st: Store): Settings {
  try { return settingsFrom(JSON.parse(st.getItem(KEYS.defaults) ?? "null")); } catch { return settingsFrom(null); }
}

/** null on success, otherwise the reason. */
export function saveDefaults(st: Store, p: Project): string | null {
  try { st.setItem(KEYS.defaults, JSON.stringify(settingsFrom(p))); return null; }
  catch (e) { return `Could not save: ${why(e)}`; }
}

export function debounce<T extends unknown[]>(fn: (...a: T) => void, ms: number): ((...a: T) => void) & { flush(): void; cancel(): void } {
  let t: ReturnType<typeof setTimeout> | undefined, pending: T | null = null;
  const cancel = () => { clearTimeout(t); pending = null; };
  const flush = () => { const a = pending; cancel(); if (a) fn(...a); };
  return Object.assign((...a: T) => { clearTimeout(t); pending = a; t = setTimeout(flush, ms); }, { flush, cancel });
}
