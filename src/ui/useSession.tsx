import { createContext, useCallback, useContext, useDeferredValue, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { Draft } from "../model/history";
import { addLook, findStep, insertStep, newStepsAt } from "../model/project";
import type { Branching, Project, StepKind } from "../model/types";
import { holds, optsOf, PLAN, unforced, type Cause } from "../sim/outcomes";
import { simulate } from "../sim/simulate";
import { debounce, dismiss, KEYS, saveAuto, type Store } from "../store/library";
import { chooseSide, visibleSel } from "./branch";
import { causeText } from "../sim/words";
import { exportNow, othersNow, problems as allProblems, runProblems, survey, worthSaying, type Problem } from "./problems";
import { freshProject, openAuto, sameAuto, THEME_KEY, type OpenError, type Sel, type ThemePref, type Tool } from "./session";
import { endT, stopT } from "./blocks";
import { testing, type Found, type TestAction, type Testing } from "./testing";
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

export type Tab = "steps" | "outcomes";

/** What the app opens with. The optional parts come from dev fixture URLs. */
export interface Boot { project: Project; error: OpenError | null; note?: string; sel?: Sel; t?: number; adding?: boolean; tool?: Tool; settings?: boolean; exporting?: boolean; theme?: ThemePref; test?: Cause[]; tab?: Tab }

/** What Add step is open for: the gap that was pressed, or wherever the selection says. */
export type Adding = "selection" | Spot & { gap: string };

export const END_MS = 30000;
export const TICK_MS = 20;
/** Outcomes are worked out once edits have stopped for this long, in slices short enough to fit between frames. */
const SETTLED_MS = 250, SLICE_MS = 5;

function useSessionState(boot: Boot) {
  const [draft, setDraft] = useState(() => new Draft(boot.project, sameAuto));
  const [auto, setProject] = useState(boot.project), [live, setLive] = useState(false); // live: a drag or a drawing is under way
  const [rawSel, setSel] = useState<Sel>(boot.sel ?? { kind: "none" });
  const [t, setTime] = useState(boot.t ?? 0);
  const [tool, setToolOnly] = useState<Tool>(boot.tool ?? "select");
  const [adding, setAddingOnly] = useState<Adding | null>(boot.adding ? "selection" : null);
  const [settings, setSettingsOnly] = useState(boot.settings ?? false); // shown in place of the inspector
  const [exporting, setExportingOnly] = useState(!!boot.exporting && boot.project.steps.length > 0);
  const [startConfirmed, setStartConfirmed] = useState(false);
  const [toast, showToast] = useState<ToastMsg | null>(boot.note ? { text: boot.note } : null);
  const [openError, setOpenError] = useState(boot.error);

  // ---- testing. It never changes the auto; a side chosen for viewing has no say in it, so everything is shown as if none were.
  const [tab, setTab] = useState<Tab>(boot.tab ?? "steps");
  const [{ test, tour, playing }, show] = useReducer((s: Testing, a: TestAction) => testing(s, a, auto), { test: boot.test ?? null, tour: null, playing: false });
  const project = useMemo(() => test ? unforced(auto) : auto, [auto, test]);
  const run = useDeferredValue(useMemo(() => ({ auto, project, test }), [auto, project, test]));
  const simmed = run.project;
  const sim = useMemo(() => simulate(simmed, run.test ? optsOf(run.test) : {}), [simmed, run.test]);

  const held = useRef<{ test: Cause[]; text: string } | null>(null); // the words for a test, from when its steps were still there
  useEffect(() => {
    if (!test || live || run.auto !== auto || run.test !== test) return;
    if (holds(run.project, sim, test)) { held.current = { test, text: causeText(run.project, test) }; return; }
    const text = held.current?.test === test ? held.current.text : causeText(run.project, test);
    show({ type: "lost", test });
    showToast(was => was?.onUndo ? { ...was, text: `${was.text}. Back to the plan` } : { text: `Back to the plan: "${text}" can't happen any more`, brief: true });
  }, [run, sim, live, auto, test]);

  const [found, setFound] = useState<(Found & { problems: Problem[] }) | null>(null);
  const [failedOn, setFailedOn] = useState<Project | null>(null); // the auto whose outcomes couldn't be worked out
  useEffect(() => {
    if (live || found?.auto === auto || failedOn === auto) return;
    const s = survey(unforced(auto));
    const work = () => {
      try {
        for (const until = performance.now() + SLICE_MS; performance.now() < until;) {
          const r = s.next();
          if (r.done) return setFound({ auto, ...r.value });
        }
      } catch (e) {
        console.error(e);
        return setFailedOn(auto);
      }
      id = setTimeout(work);
    };
    let id = setTimeout(work, SETTLED_MS);
    return () => clearTimeout(id);
  }, [auto, live, failedOn]);
  const fresh = found?.auto === auto;
  const outcomes = found?.auto.id === auto.id ? found : null; // of this auto, perhaps from before the last edit

  // ---- what goes wrong: in the plan and the run on show at once, in the other outcomes once they are worked out
  const real = useMemo(() => unforced(run.auto), [run.auto]), planned = !run.test && real === run.auto;
  const plan = useMemo(() => planned ? sim : simulate(real), [planned, planned ? sim : null, real]);
  const exp = useMemo(() => exportNow(outcomes, auto, failedOn === auto), [outcomes, auto, failedOn]);
  const problems = useMemo(() => {
    const others = othersNow(outcomes, run.auto, failedOn === run.auto, real, [PLAN, ...(run.test ? [run.test] : [])]);
    return allProblems(real, plan, exp, run.test ? [...others, ...worthSaying(runProblems(run.project, sim, run.test), run.test, outcomes?.list ?? [])] : others);
  }, [outcomes, failedOn, run, real, plan, exp, sim]);

  const sel = useMemo(() => visibleSel(project, sim, rawSel), [project, sim, rawSel]);
  const selId = sel.kind === "step" || sel.kind === "waypoint" ? sel.id : null;
  const onDrive = selId !== null && findStep(project, selId)?.step.kind === "drive";
  if (tool === "draw" && !onDrive) setToolOnly("select"); // drawing belongs to the selected drive

  // ---- storage
  const [save, setSave] = useState<"saved" | "saving" | { error: string; rename?: true }>("saved");
  const [libraryVersion, setLibraryVersion] = useState(0);
  const failed = useRef(false);
  const [autosave] = useState(() => debounce((p: Project) => {
    const r = saveAuto(store, p);
    failed.current = !r.ok;
    if (r.ok) remember(KEYS.open, p.id);
    setSave(r.ok ? "saved" : { error: r.reason, rename: r.rename });
    setLibraryVersion(v => v + 1);
  }, 500));
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") autosave.flush(); };
    addEventListener("pagehide", autosave.flush);
    document.addEventListener("visibilitychange", onHide);
    return () => { removeEventListener("pagehide", autosave.flush); document.removeEventListener("visibilitychange", onHide); };
  }, [autosave]);

  // ---- project
  const edit = (p: Project) => {
    setProject(p); show({ type: "edited" }); setSave(was => typeof was === "object" ? was : "saving"); autosave(p); // an error stands until a save works
    showToast(was => was?.onUndo ? null : was); // its Undo would now undo something else
  };
  /** Runs a change to the draft and shows the result. */
  const act = (change: () => void) => {
    const was = draft.shown;
    change();
    if (draft.shown !== was) edit(draft.shown);
    setLive(draft.isLive);
  };
  /** "live" shows a change without an entry to undo (a drag, a path being drawn); see `Draft`. */
  const apply = (fn: (p: Project) => Project, mode: "push" | "live" = "push") => act(() => draft[mode](fn));
  const commit = () => act(() => draft.commit());

  // ---- drawing. Whatever ends it keeps the path as one entry to undo; only Esc throws it away.
  const endDraw = () => { commit(); setToolOnly(was => was === "draw" ? "select" : was); };
  /** Throws away an unfinished drag or drawing. */
  const discard = () => {
    setToolOnly(was => was === "draw" ? "select" : was);
    let lost: Project | null = null;
    act(() => { lost = draft.discard(); });
    if (lost && tool === "draw") showToast({ text: "Drawing discarded", onUndo: () => apply(() => lost!) });
  };
  const select = useCallback((next: Sel) => { endDraw(); setSel(next); setSettingsOnly(false); }, [draft]); // stable while playing
  const setSettings = (open: boolean) => { endDraw(); setSettingsOnly(open); };
  /** An empty auto has nothing to export. */
  const setExporting = (open: boolean) => {
    if (open && !draft.shown.steps.length) return;
    if (open) { endDraw(); show({ type: "play", on: false }); }
    setExportingOnly(open);
  };
  const setAdding = (at: Adding | null) => { if (at !== null) { endDraw(); setTab("steps"); } setAddingOnly(at); };

  const step = (dir: "undo" | "redo") => {
    endDraw(); // also an unfinished drag, so undo returns to where it began
    act(() => draft[dir]());
  };

  const replace = (p: Project) => {
    remember(KEYS.open, p.id);
    setProject(p); setDraft(new Draft(p, sameAuto)); setSel({ kind: "none" }); setSettingsOnly(false); setTime(0); setToolOnly("select"); setAdding(null); setStartConfirmed(false); setLive(false);
    show({ type: "opened" }); showToast(test && { text: "Back to the plan: the test was of another auto", brief: true });
  };
  /** Leaving a project drops it from memory, so its edits must be stored first. */
  const settled = () => {
    if (failed.current) autosave(draft.shown);
    autosave.flush();
    if (failed.current) showToast({ text: `"${draft.shown.name}" isn't saved, so it stays open` });
    return !failed.current;
  };
  const openId = (id: string) => {
    if (!settled()) return;
    const { project: next, opened, missing, error } = openAuto(store, id);
    if (opened) replace(next);
    if (missing) { showToast({ text: `That auto could not be found, so "${draft.shown.name}" stays open` }); setLibraryVersion(v => v + 1); }
    setOpenError(was => error ?? was);
  };
  const newAuto = () => { if (settled()) replace(freshProject(store)); };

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

  const draw = () => { setToolOnly("draw"); show({ type: "play", on: false }); };
  /** Adds a step and selects it. A drive starts being drawn. */
  const addStep = (kind: StepKind, at: Spot) => {
    const added = newStepsAt(draft.shown, at.owner, at.branch, at.index, kind), { id } = added.at(-1)!;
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

  // ---- what is being tested
  const isForced = useMemo(() => unforced(auto) !== auto, [auto]);
  /** Runs a cause everywhere; null is the plan. An element kept from an earlier render may call it, so it must not read `test` or `tour`. */
  const startTest = (cause: Cause[] | null) => { endDraw(); show({ type: "test", cause }); };
  const playAll = () => { endDraw(); if (fresh) { setTime(0); show({ type: "playAll", found }); } };
  /** The run on show has played to its end. */
  const played = () => { if (tour && tour.at + 1 < tour.list.length) setTime(0); show({ type: "played" }); };

  /** Goes to where a problem happens: its run, its step and its moment. */
  const showProblem = ({ cause, stepId, t: at }: Problem) => {
    if (cause) startTest(cause);
    if (stepId) select({ kind: "step", id: stepId });
    if (at !== undefined) setTime(at);
    show({ type: "play", on: false });
  };
  const lookBefore = (pickId: string) => {
    apply(p => addLook(p, pickId));
    const list = findStep(draft.shown, pickId)!.list;
    select({ kind: "step", id: list[list.findIndex(s => s.id === pickId) - 1]!.id });
  };

  /** Shows one side of a branch and selects the branch; null follows the sim. Choosing a side is about the plan, so it ends a test. */
  const showSide = (s: Branching, side: "a" | "b" | null) => {
    const planned = test && fresh ? found.list[0]!.picks.find(k => k.stepId === s.id)?.side : null;
    if (side !== shownSide(s, sim)) { startTest(null); apply(p => chooseSide(p, s.id, side === planned ? null : side)); }
    select({ kind: "step", id: s.id });
  };

  /** Playing again from the end starts over. An empty auto has nothing to play. Pausing lands on a sim tick. */
  const togglePlay = () => {
    endDraw();
    if (playing) setTime(Math.round(t / TICK_MS) * TICK_MS);
    else if (t >= stopT(sim)) setTime(0);
    show({ type: "play", on: !playing && endT(sim) > 0 });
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

  return {
    project, sim, apply, commit, discard, isLive: () => draft.isLive, undo: () => step("undo"), redo: () => step("redo"),
    canUndo: draft.canUndo, canRedo: draft.canRedo,
    sel, select, adding, setAdding, addTarget, addAt, ghostAt, addStep, showSide,
    t, setT: (ms: number) => setTime(Math.min(END_MS, Math.max(0, ms))), playing, togglePlay, played,
    tab, setTab, test, shown: test ?? (isForced ? null : PLAN), startTest, tour, playAll, outcomes, fresh, failed: failedOn === auto, retry: () => setFailedOn(null),
    exp, problems, showProblem, lookBefore, openError, dismissOpenError: () => { dismiss(store, openError!); setOpenError(null); },
    auto, save, openId, newAuto, libraryVersion,
    startConfirmed, confirmStart: () => setStartConfirmed(true),
    theme, setTheme: (v: ThemePref) => { setPref(v); remember(THEME_KEY, v); },
    tool, setTool, settings, setSettings, exporting, setExporting, toast, showToast,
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
