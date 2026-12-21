import type { Project } from "../model/types";
import { newProject, validateProjectName } from "../model/project";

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

/** Never throws. `bad` = the key held something unusable (kept untouched until a save). */
function read(st: Store): { map: Record<string, unknown>; bad: string | null } {
  let raw: string | null;
  try { raw = st.getItem(KEYS.autos); } catch { return { map: {}, bad: null }; }
  if (raw === null) return { map: {}, bad: null };
  try {
    const v: unknown = JSON.parse(raw);
    if (isObj(v)) return { map: v, bad: null };
  } catch { /* fall through */ }
  return { map: {}, bad: raw };
}

const projects = (st: Store): Project[] => Object.values(read(st).map).filter(isProject);

export function listAutos(st: Store): { id: string; name: string; updatedAt: number }[] {
  return projects(st).map(({ id, name, updatedAt }) => ({ id, name, updatedAt })).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function loadAuto(st: Store, id: string): Project | null {
  const p = read(st).map[id];
  return isProject(p) ? p : null;
}

export function saveAuto(st: Store, p: Project): { ok: true } | { ok: false; reason: string } {
  const bad = validateProjectName(p.name);
  if (bad) return { ok: false, reason: bad };
  const { map, bad: corrupt } = read(st);
  if (projects(st).some(q => q.name === p.name && q.id !== p.id)) return { ok: false, reason: `"${p.name}" is already used` };
  try {
    // keep the unreadable text recoverable before the first successful save replaces it
    if (corrupt !== null && st.getItem(KEYS.autos + ".corrupt") === null) st.setItem(KEYS.autos + ".corrupt", corrupt);
    st.setItem(KEYS.autos, JSON.stringify({ ...map, [p.id]: { ...p, updatedAt: Date.now() } }));
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: `Could not save: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export function deleteAuto(st: Store, id: string): void {
  const { map, bad } = read(st);
  if (bad !== null || !(id in map)) return;
  delete map[id];
  try { st.setItem(KEYS.autos, JSON.stringify(map)); } catch { /* storage failure: the app banner handles it */ }
}

export function duplicateAuto(st: Store, id: string): Project {
  const src = loadAuto(st, id);
  if (!src) throw new Error(`No auto ${id}`);
  const taken = new Set(projects(st).map(p => p.name));
  let name = `${src.name}Copy`;
  for (let n = 2; taken.has(name); n++) name = `${src.name}Copy${n}`;
  const copy: Project = { ...structuredClone(src), id: newProject().id, name };
  saveAuto(st, copy);
  return copy;
}

export function renameAuto(st: Store, id: string, name: string): string | null {
  const p = loadAuto(st, id);
  if (!p) return "Auto not found";
  const r = saveAuto(st, { ...p, name });
  return r.ok ? null : r.reason;
}

export function debounce<T extends unknown[]>(fn: (...a: T) => void, ms: number): (...a: T) => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
