import type { Project } from "../model/types";
import { validateProjectName } from "../model/project";
import { settingsFrom, type Settings } from "../model/settings";

export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export const KEYS = { autos: "kautos.v1.autos", poses: "kautos.v1.poses", defaults: "kautos.v1.defaults", open: "kautos.v1.open", corrupt: "kautos.v1.corrupt", dismissed: "kautos.v1.dismissed", last: "kautos.v1.last" }; // corrupt: the keys of backups to tell about; dismissed: the ids of unreadable autos not to; last: the last change, see `change`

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

type Autos = Record<string, unknown>;
interface Read { map: Autos; raw: string | null; bad: string | null; failed: boolean }

/** Never throws. `bad` = unparseable text (kept untouched until a save backs it up); `failed` = getItem threw, so nothing is known. */
function read(st: Store): Read {
  let raw: string | null;
  try { raw = st.getItem(KEYS.autos); } catch { return { map: {}, raw: null, bad: null, failed: true }; }
  if (raw === null) return { map: {}, raw, bad: null, failed: false };
  try {
    const v: unknown = JSON.parse(raw);
    if (isObj(v)) return { map: v, raw, bad: null, failed: false };
  } catch { /* fall through */ }
  return { map: {}, raw, bad: raw, failed: false };
}

const UNREADABLE = "Could not read saved autos; nothing was written";
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const projects = (map: Autos): Project[] => Object.values(map).filter(isProject);

export type Listed = Pick<Project, "id" | "name" | "alliance" | "updatedAt">;
export function listAutos(st: Store): Listed[] {
  return projects(read(st).map).map(({ id, name, alliance, updatedAt }) => ({ id, name, alliance, updatedAt })).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function loadAuto(st: Store, id: string): Project | null {
  const p = read(st).map[id];
  return isProject(p) ? p : null;
}

/** Stored text that isn't an auto: one entry's, or with no name everything that was stored. */
export interface Unreadable { name: string | null; text: string; id?: string }

const entryOf = (map: Autos, id: string): Unreadable => { const v = map[id]; return { id, name: isObj(v) && typeof v.name === "string" ? v.name : "Untitled", text: JSON.stringify(v) }; };

/** What is stored for an auto, as text. When nothing stored can be read, all of it. Null when there is nothing. */
export function storedText(st: Store, id: string | null): Unreadable | null {
  const { map, bad } = read(st);
  if (bad !== null) return { name: null, text: bad };
  return id === null || map[id] === undefined ? null : entryOf(map, id);
}

/** Is it certain that nothing is stored under this id? Not while storage can't be read. */
export function isGone(st: Store, id: string): boolean {
  const { map, bad, failed } = read(st);
  return !failed && bad === null && map[id] === undefined;
}

function strings(st: Store, key: string): string[] {
  try { const v: unknown = JSON.parse(st.getItem(key) ?? "[]"); return Array.isArray(v) ? v.filter(x => typeof x === "string") : []; } catch { return []; }
}

/** Everything stored that can't be read. A backup that was dismissed is left out. */
export function unreadables(st: Store): Unreadable[] {
  const { map, bad, failed } = read(st);
  if (failed) return [];
  const backups = strings(st, KEYS.corrupt).flatMap(key => st.getItem(key) ?? []);
  return [...(bad === null ? [] : [bad]), ...backups].map((text): Unreadable => ({ name: null, text })).concat(Object.keys(map).filter(k => !isProject(map[k])).map(k => entryOf(map, k)));
}

/** The first thing stored that can't be read and wasn't dismissed. */
export function unreadable(st: Store): Unreadable | null {
  const dismissed = strings(st, KEYS.dismissed);
  return unreadables(st).find(u => u.id === undefined || !dismissed.includes(u.id)) ?? null;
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

/** Why nothing was changed. `rename`: another name is what it takes. */
export interface Refused { ok: false; reason: string; rename?: true }
/** What an id holds from now on: nothing when `entry` is undefined. */
interface Change { id: string; entry: unknown }

const textOf = (v: unknown): string | null => v === undefined ? null : JSON.stringify(v);
const using = (map: Autos, { id, entry }: Change): string => JSON.stringify({ ...map, [id]: entry });
const holds = (map: Autos, { id, entry }: Change): boolean => textOf(map[id]) === textOf(entry);

function lastChange(st: Store): Change & { by: string } | null {
  try { const v: unknown = JSON.parse(st.getItem(KEYS.last) ?? "null"); return isObj(v) && typeof v.id === "string" && typeof v.by === "string" ? { by: v.by, id: v.id, entry: v.entry } : null; } catch { return null; }
}

/**
 * Makes one change to the stored autos; `plan` works it out from what is stored now, and may be asked again.
 * localStorage has no lock: another tab can save after this one read the autos, and be written over. So each tab first notes its change under KEYS.last,
 * and one that finds another's note there after writing puts that change back and starts over.
 * ponytail: the note holds one change, so of two that another tab makes within the same few microseconds the first is lost. A key per auto would cure that.
 */
function change(st: Store, verb: "save" | "delete", plan: (now: Read) => Change | Refused): { ok: true } & Change | Refused {
  const by = crypto.randomUUID();
  for (;;) {
    const now = read(st);
    if (now.failed) return { ok: false, reason: UNREADABLE };
    const next = plan(now);
    if ("ok" in next) return next;
    const old = now.map[next.id], lost = now.bad ?? (old === undefined || isProject(old) ? null : JSON.stringify(old));
    let unBackUp = () => {};
    if (lost !== null) {
      try { unBackUp = backUp(st, lost); }
      catch (e) { return { ok: false, reason: `Couldn't back up the unreadable autos (${why(e).replace(/\.$/, "")})` }; }
    }
    const undo = () => { unBackUp(); st.removeItem(KEYS.last); }; // each try would leave another backup
    try {
      try { st.setItem(KEYS.last, JSON.stringify({ by, ...next })); }
      catch (e) { if (next.entry !== undefined) throw e; st.removeItem(KEYS.last); } // deleting makes room, so it must work without any
      if (st.getItem(KEYS.autos) !== now.raw) { undo(); continue; }
      st.setItem(KEYS.autos, using(now.map, next));
      const last = lastChange(st);
      if (last?.by === by) return { ok: true, ...next };
      const { map } = read(st);
      if (last && !holds(map, last)) st.setItem(KEYS.autos, using(now.map, last));
      else if (holds(map, next)) return { ok: true, ...next };
    } catch (e) {
      try { if (st.getItem(KEYS.autos) === now.raw) undo(); } catch { /* one backup too many */ }
      return { ok: false, reason: `Could not ${verb}: ${why(e)}` };
    }
  }
}

const free = (map: Autos, name: string): string => {
  const taken = new Set(projects(map).map(p => p.name));
  let out = name;
  for (let n = 2; taken.has(out); n++) out = `${name}${n}`;
  return out;
};
const refusedName = (map: Autos, id: string, name: string): string | null =>
  validateProjectName(name) ?? (projects(map).some(q => q.name === name && q.id !== id) ? `"${name}" is already used` : null);
/** The auto beside the one that has its id, as one of its own. */
const beside = (map: Autos, p: Project): Project => ({ ...p, id: crypto.randomUUID(), name: free(map, p.name) });
const stamped = (p: Project): Change => ({ id: p.id, entry: { ...p, updatedAt: Date.now() } });

export type Stored = { ok: true; project: Project; text: string } | Refused;
const stored = (r: { ok: true } & Change | Refused): Stored => r.ok ? { ok: true, project: r.entry as Project, text: textOf(r.entry)! } : r;

/** Why an auto can't be called this, or null. */
export const nameProblem = (st: Store, id: string, name: string): string | null => refusedName(read(st).map, id, name);

/**
 * Stores an auto, and returns it as it is stored. `was`: the text it was opened from or last saved as, or null if it never was. When another tab has changed or
 * deleted it since, that stands, and this one is stored beside it with an id of its own and a free name.
 */
export function saveAuto(st: Store, p: Project, was?: string | null): Stored {
  return stored(change(st, "save", ({ map, bad }) => {
    if (was !== undefined && bad === null && textOf(map[p.id]) !== was && !validateProjectName(p.name)) return stamped(beside(map, p));
    const reason = refusedName(map, p.id, p.name);
    return reason ? { ok: false, reason, rename: true } : stamped(p);
  }));
}

/** Returns what was deleted, for `restoreAuto`. What can't be read is never deleted. */
export function deleteAuto(st: Store, id: string): { ok: true; auto: Project } | Refused {
  let auto: unknown;
  const r = change(st, "delete", ({ map, bad }) => {
    if (bad !== null) return { ok: false, reason: "Saved autos are unreadable; nothing was deleted" };
    auto = map[id];
    return isProject(auto) ? { id, entry: undefined } : { ok: false, reason: "Auto not found" };
  });
  return r.ok ? { ok: true, auto: auto as Project } : r;
}

/** Puts a deleted auto back just as it was, or under a free name when its own is taken. If its id is back already with something else in it, both stay. */
export const restoreAuto = (st: Store, p: Project): Stored => stored(change(st, "save", ({ map }) => {
  if (map[p.id] !== undefined && !holds(map, { id: p.id, entry: p })) return stamped(beside(map, p));
  const { [p.id]: _, ...others } = map;
  return { id: p.id, entry: { ...p, name: free(others, p.name) } };
}));

export const duplicateAuto = (st: Store, id: string): Stored => stored(change(st, "save", ({ map }) => {
  const p = map[id];
  return isProject(p) ? stamped({ ...beside(map, p), name: free(map, `${p.name}Copy`) }) : { ok: false, reason: "Auto not found" };
}));

/** null on success, otherwise the reason. */
export function renameAuto(st: Store, id: string, name: string): string | null {
  const r = change(st, "save", ({ map }) => {
    const p = map[id], reason = isProject(p) ? refusedName(map, id, name) : "Auto not found";
    return reason ? { ok: false, reason } : stamped({ ...p as Project, name });
  });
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
