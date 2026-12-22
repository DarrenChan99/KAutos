import type { Project } from "../model/types";
import { newProject, validateProjectName } from "../model/project";
import { settingsFrom, type Settings } from "../model/settings";

export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export const KEYS = { autos: "kautos.v1.autos", poses: "kautos.v1.poses", defaults: "kautos.v1.defaults", open: "kautos.v1.open", corrupt: "kautos.v1.corrupt", dismissed: "kautos.v1.dismissed" }; // corrupt: the keys of backups to tell about; dismissed: the ids of unreadable autos not to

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

/** Stored text that isn't an auto: one entry's, or with no name everything that was stored. */
export interface Unreadable { name: string | null; text: string; id?: string }

/** What is stored for an auto, as text. When nothing stored can be read, all of it. Null when there is nothing. */
export function storedText(st: Store, id: string | null): Unreadable | null {
  const { map, bad } = read(st), v = id === null ? undefined : map[id];
  if (bad !== null) return { name: null, text: bad };
  return v === undefined ? null : { id: id!, name: isObj(v) && typeof v.name === "string" ? v.name : "Untitled", text: JSON.stringify(v) };
}

function strings(st: Store, key: string): string[] {
  try { const v: unknown = JSON.parse(st.getItem(key) ?? "[]"); return Array.isArray(v) ? v.filter(x => typeof x === "string") : []; } catch { return []; }
}

/** The first thing stored that can't be read and wasn't dismissed. */
export function unreadable(st: Store): Unreadable | null {
  const { map, bad, failed } = read(st);
  if (failed) return null;
  if (bad !== null) return { name: null, text: bad };
  for (const key of strings(st, KEYS.corrupt)) { const text = st.getItem(key); if (text !== null) return { name: null, text }; }
  const dismissed = strings(st, KEYS.dismissed), id = Object.keys(map).find(k => !isProject(map[k]) && !dismissed.includes(k));
  return id === undefined ? null : storedText(st, id);
}

/** Stops telling about it. The data itself stays. */
export function dismiss(st: Store, { id, text }: Pick<Unreadable, "id" | "text">): void {
  try {
    if (id !== undefined) st.setItem(KEYS.dismissed, JSON.stringify([...new Set([...strings(st, KEYS.dismissed), id])]));
    else st.setItem(KEYS.corrupt, JSON.stringify(strings(st, KEYS.corrupt).filter(key => st.getItem(key) !== text)));
  } catch { /* it is told again next time */ }
}

/** Copies text that a save is about to replace to a key of its own, and lists that key. Returns what undoes both; throws with nothing changed. */
function backUp(st: Store, text: string): () => void {
  const listed = st.getItem(KEYS.corrupt);
  let n = Date.now();
  while (st.getItem(`${KEYS.autos}.corrupt.${n}`) !== null) n++;
  const key = `${KEYS.autos}.corrupt.${n}`;
  const undo = () => { if (listed === null) st.removeItem(KEYS.corrupt); else st.setItem(KEYS.corrupt, listed); st.removeItem(key); };
  st.setItem(key, text);
  try { st.setItem(KEYS.corrupt, JSON.stringify([...strings(st, KEYS.corrupt), key])); } catch (e) { undo(); throw e; }
  return undo;
}

/** `rename`: another name is what it takes. */
export function saveAuto(st: Store, p: Project): { ok: true } | { ok: false; reason: string; rename?: true } {
  const badName = validateProjectName(p.name);
  if (badName) return { ok: false, reason: badName, rename: true };
  const { map, bad, failed } = read(st);
  if (failed) return { ok: false, reason: UNREADABLE };
  if (projects(map).some(q => q.name === p.name && q.id !== p.id)) return { ok: false, reason: `"${p.name}" is already used`, rename: true };
  const old = map[p.id], lost = bad ?? (old === undefined || isProject(old) ? null : JSON.stringify(old)), was = st.getItem(KEYS.autos);
  let undo = () => {};
  if (lost !== null) {
    try { undo = backUp(st, lost); }
    catch (e) { return { ok: false, reason: `Couldn't back up the unreadable autos (${why(e).replace(/\.$/, "")})` }; }
  }
  try {
    st.setItem(KEYS.autos, JSON.stringify({ ...map, [p.id]: { ...p, updatedAt: Date.now() } }));
    return { ok: true };
  } catch (e) {
    try { if (st.getItem(KEYS.autos) === was) undo(); } catch { /* one backup too many */ } // each try would leave another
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
