import { createContext, useCallback, useContext, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { History } from "../model/history";
import { findStep, insertStep, newStepsAt } from "../model/project";
import type { Project, StepKind } from "../model/types";
import type { SimOptions } from "../sim/build";
import { simulate } from "../sim/simulate";
import { debounce, KEYS, saveAuto, type Store } from "../store/library";
import { freshProject, openAuto, sameAuto, THEME_KEY, validSel, type Sel, type ThemePref, type Tool } from "./session";
import { endT, stopT } from "./blocks";
import { insertTarget, insertTime, shownSide, startOf, type Spot } from "./tree";
import type { ToastMsg } from "./ui";

/** Looks localStorage up on every call: with storage blocked, merely naming it throws, and library.ts handles a throwing store. */
export const store: Store = {
  getItem: k => localStorage.getItem(k),
  setItem: (k, v) => localStorage.setItem(k, v),
  removeItem: k => localStorage.removeItem(k),
};

/** For small preferences, where blocked or full storage only means "not remembered". */
export const recall = (key: string): string | null => { try { return store.getItem(key); } catch { return null; } };
export const remember = (key: string, value: string): void => { try { store.setItem(key, value); } catch { /* not remembered */ } };

const readTheme = (): ThemePref => { const v = recall(THEME_KEY); return v === "light" || v === "dark" ? v : "system"; };

/** What the app opens with. The optional parts come from dev fixture URLs. */
export interface Boot { project: Project; error: string | null; sel?: Sel; t?: number; adding?: boolean; tool?: Tool; settings?: boolean; theme?: ThemePref; test?: SimOptions }

/** What Add step is open for: the gap that was pressed, or wherever the selection says. */
export type Adding = "selection" | Spot & { gap: string };

export const END_MS = 30000;
export const TICK_MS = 20;

function useSessionState(boot: Boot) {
  const [hist, setHist] = useState(() => new History(boot.project));
  const [project, setProject] = useState(boot.project);
  const shown = useRef(project); // same as `project`, but current between renders
  const [rawSel, setSel] = useState<Sel>(boot.sel ?? { kind: "none" });
  const [t, setTime] = useState(boot.t ?? 0);
  const [playing, setPlaying] = useState(false);
  const [tool, setToolOnly] = useState<Tool>(boot.tool ?? "select");
  const [adding, setAddingOnly] = useState<Adding | null>(boot.adding ? "selection" : null);
  const [settings, setSettingsOnly] = useState(boot.settings ?? false); // shown in place of the inspector
  const [startConfirmed, setStartConfirmed] = useState(false);
  const [toast, showToast] = useState<ToastMsg | null>(boot.error === null ? null : { text: boot.error });

  const sel = useMemo(() => validSel(project, rawSel), [project, rawSel]);
  const selId = sel.kind === "step" || sel.kind === "waypoint" ? sel.id : null;
  const onDrive = selId !== null && findStep(project, selId)?.step.kind === "drive";
  if (tool === "draw" && !onDrive) setToolOnly("select"); // drawing belongs to the selected drive

  // ---- storage
  const [save, setSave] = useState<"saved" | "saving" | { error: string }>("saved");
  const [libraryVersion, setLibraryVersion] = useState(0);
  const failed = useRef(false);
  const [autosave] = useState(() => debounce((p: Project) => {
    const r = saveAuto(store, p);
    failed.current = !r.ok;
    if (r.ok) remember(KEYS.open, p.id);
    setSave(r.ok ? "saved" : { error: r.reason });
    setLibraryVersion(v => v + 1);
  }, 500));
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") autosave.flush(); };
    addEventListener("pagehide", autosave.flush);
    document.addEventListener("visibilitychange", onHide);
    return () => { removeEventListener("pagehide", autosave.flush); document.removeEventListener("visibilitychange", onHide); };
  }, [autosave]);

  // ---- project
  const show = (p: Project) => { shown.current = p; setProject(p); };
  const edit = (p: Project) => {
    show(p); setSave("saving"); autosave(p);
    showToast(was => was?.onUndo ? null : was); // its Undo would now undo something else
  };
  /** "live" shows an uncommitted project (a drag, a path being drawn). "push" first commits that as one entry, then its own change as another; what changes nothing adds none. */
  const apply = (fn: (p: Project) => Project, mode: "push" | "live" = "push") => {
    if (mode === "push" && shown.current !== hist.current) {
      if (sameAuto(shown.current, hist.current)) edit(hist.current); else hist.push(shown.current);
    }
    const next = fn(shown.current);
    if (next === shown.current || (mode === "push" && sameAuto(next, hist.current))) return;
    if (mode === "push") hist.push(next);
    edit(next);
  };
  const commit = () => apply(p => p);

  // ---- drawing. Whatever ends it keeps the path as one entry to undo; only Esc throws it away.
  const endDraw = () => { commit(); setToolOnly(was => was === "draw" ? "select" : was); };
  /** Throws away an unfinished drag or drawing. */
  const discard = () => {
    setToolOnly(was => was === "draw" ? "select" : was);
    const lost = shown.current;
    if (sameAuto(lost, hist.current)) return commit();
    edit(hist.current);
    if (tool === "draw") showToast({ text: "Drawing discarded", onUndo: () => apply(() => lost) });
  };
  const select = useCallback((next: Sel) => { endDraw(); setSel(next); setSettingsOnly(false); }, [hist]); // stable while playing
  const setSettings = (open: boolean) => { endDraw(); setSettingsOnly(open); };
  const setAdding = (at: Adding | null) => { if (at !== null) endDraw(); setAddingOnly(at); };

  const step = (dir: "undo" | "redo") => {
    endDraw(); // also an unfinished drag, so undo returns to where it began
    const next = hist[dir]();
    if (next !== shown.current) edit(next);
  };

  const replace = (p: Project) => {
    remember(KEYS.open, p.id);
    show(p); setHist(new History(p)); setSel({ kind: "none" }); setSettingsOnly(false); setTime(0); setPlaying(false); setToolOnly("select"); setAdding(null); showToast(null); setStartConfirmed(false);
  };
  /** Leaving a project drops it from memory, so its edits must be stored first. */
  const settled = () => {
    if (failed.current) autosave(shown.current);
    autosave.flush();
    if (failed.current) showToast({ text: `"${shown.current.name}" isn't saved, so it stays open` });
    return !failed.current;
  };
  const openId = (id: string) => {
    if (!settled()) return;
    const { project: next, error } = openAuto(store, id);
    if (error === null) replace(next); else showToast({ text: error });
  };
  const newAuto = () => { if (settled()) replace(freshProject(store)); };

  const simmed = useDeferredValue(project);
  const sim = useMemo(() => simulate(simmed, boot.test), [simmed, boot.test]);

  // A step just added has a start only once the sim has run with it.
  const awaited = useRef<string | null>(null);
  useEffect(() => {
    const id = awaited.current;
    if (id === null || !findStep(simmed, id)) return;
    awaited.current = null;
    const start = startOf(sim, id);
    if (start !== null) setTime(start);
  }, [simmed, sim]);

  const addTarget = useMemo(() => insertTarget(project, sel, s => shownSide(s, sim)), [project, sel, sim]);
  const addAt = adding === "selection" ? addTarget : adding;
  const ghostAt = addAt && insertTime(project, sim, addAt); // when a step added there would start

  const draw = () => { setToolOnly("draw"); setPlaying(false); };
  /** Adds a step and selects it. A drive starts being drawn. */
  const addStep = (kind: StepKind, at: Spot) => {
    const added = newStepsAt(shown.current, at.owner, at.branch, at.index, kind), { id } = added.at(-1)!;
    apply(p => added.reduce((q, s, i) => insertStep(q, at.owner, at.branch, at.index + i, s), p));
    select({ kind: "step", id });
    awaited.current = id;
    if (kind === "drive") draw();
    setAdding(null);
  };
  /** Draw goes on with the selected drive, or adds one. */
  const setTool = (next: Tool) => {
    if (next !== "draw") { endDraw(); setToolOnly(next); }
    else if (!onDrive) addStep("drive", addTarget);
    else if (tool !== "draw") { select({ kind: "step", id: selId! }); draw(); }
  };

  /** Playing again from the end starts over. An empty auto has nothing to play. Pausing lands on a sim tick. */
  const togglePlay = () => {
    endDraw();
    if (playing) setTime(Math.round(t / TICK_MS) * TICK_MS);
    else if (t >= stopT(sim)) setTime(0);
    setPlaying(!playing && endT(sim) > 0);
  };

  // ---- theme
  const [theme, setPref] = useState<ThemePref>(() => boot.theme ?? readTheme());
  useLayoutEffect(() => {
    const os = matchMedia("(prefers-color-scheme: dark)");
    const paint = () => { document.documentElement.dataset.theme = theme === "system" ? (os.matches ? "dark" : "light") : theme; };
    paint();
    os.addEventListener("change", paint);
    return () => os.removeEventListener("change", paint);
  }, [theme]);
  useLayoutEffect(() => { document.documentElement.dataset.alliance = project.alliance.toLowerCase(); }, [project.alliance]);

  const dragging = project !== hist.current;
  return {
    project, sim, apply, commit, discard, undo: () => step("undo"), redo: () => step("redo"),
    canUndo: hist.canUndo || dragging, canRedo: hist.canRedo && !dragging,
    sel, select, adding, setAdding, addTarget, addAt, ghostAt, addStep,
    t, setT: (ms: number) => setTime(Math.min(END_MS, Math.max(0, ms))), playing, setPlaying, togglePlay,
    save, openId, newAuto, libraryVersion,
    startConfirmed, confirmStart: () => setStartConfirmed(true),
    theme, setTheme: (v: ThemePref) => { setPref(v); remember(THEME_KEY, v); },
    tool, setTool, settings, setSettings, toast, showToast,
  };
}

const Ctx = createContext<ReturnType<typeof useSessionState> | null>(null);

export function SessionProvider({ boot, children }: { boot: Boot; children: ReactNode }) {
  return <Ctx value={useSessionState(boot)}>{children}</Ctx>;
}

export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}
