import { createContext, useCallback, useContext, useDeferredValue, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { wrapDeg } from "../field/geom";
import { addLook, findStep, insertStep, newStepsAt } from "../model/project";
import type { Branching, Pose, Project, StepKind } from "../model/types";
import { holds, optsOf, PLAN, unforced, type Cause } from "../sim/outcomes";
import { simulate } from "../sim/simulate";
import { debounce, dismiss, KEYS, nameProblem, renameAuto, type Store } from "../store/library";
import { chooseSide, visibleSel } from "./branch";
import { autoFile, parseAuto } from "../share/autoFile";
import { agentPrompt, type PromptKind } from "../share/prompts";
import { causeText } from "../sim/words";
import { exportNow, othersNow, problems as allProblems, runProblems, survey, worthSaying, type Problem } from "./problems";
import { Desk, type Gone, type Saved } from "./desk";
import { putDown, THEME_KEY, type OpenError, type Sel, type ThemePref, type Tool } from "./session";
import { endT, stopT } from "./blocks";
import { checklist } from "./start";
import { testing, type Found, type TestAction, type Testing } from "./testing";
import { insertTarget, insertTime, shownSide, startOf, type Spot } from "./tree";
import { download, type ToastMsg } from "./ui";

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
export interface Boot { project: Project; base: string | null; error: OpenError | null; note?: string; sel?: Sel; t?: number; adding?: boolean; tool?: Tool; settings?: boolean; library?: boolean; exporting?: boolean; theme?: ThemePref; test?: Cause[]; tab?: Tab }

/** What Add step is open for: the gap that was pressed, or wherever the selection says. */
export type Adding = "selection" | Spot & { gap: string };

export const END_MS = 30000;
export const TICK_MS = 20;
/** Outcomes are worked out once edits have stopped for this long, in slices short enough to fit between frames. */
const SETTLED_MS = 250, SLICE_MS = 5;

/** The checklist of an auto that opens without its robot placed, for as long as it is open. */
const guideFor = (p: Project) => ({ on: !!p.unplaced, played: false, exported: false });

function useSessionState(boot: Boot) {
  const told = useRef<(r: Saved) => void>(() => {});
  const [desk] = useState(() => new Desk(store, boot, r => told.current(r))), { draft } = desk;
  const [auto, setProject] = useState(boot.project), [live, setLive] = useState(false); // live: a drag or a drawing is under way
  const [rawSel, setSel] = useState<Sel>(boot.sel ?? { kind: "none" });
  const [t, setTime] = useState(boot.t ?? 0);
  const [tool, setToolOnly] = useState<Tool>(boot.tool ?? "select");
  const [adding, setAddingOnly] = useState<Adding | null>(boot.adding ? "selection" : null);
  const [settings, setSettingsOnly] = useState(boot.settings ?? false); // shown in place of the inspector
  const [library, setLibraryOnly] = useState(!!boot.library);
  const [exporting, setExportingOnly] = useState(!!boot.exporting && boot.project.steps.length > 0);
  const [importing, setImportingOnly] = useState(false);
  const [uncopied, setUncopied] = useState<string | null>(null); // a prompt the browser didn't let through, to copy by hand
  const placing = !!auto.unplaced, [turn, setTurn] = useState(0); // a new auto first asks where the robot starts, and which way it faces
  const [guided, setGuided] = useState(() => guideFor(boot.project));
  const [toast, showToast] = useState<ToastMsg | null>(boot.note ? { text: boot.note } : null);
  const [owed, setOwed] = useState<ToastMsg[]>([]); // stay until they are dismissed: other toasts only cover them
  const owe = (msg: ToastMsg) => setOwed(was => [...was, { ...msg, stays: true }]);
  const closeToast = () => { if (toast) showToast(null); else setOwed(was => was.slice(0, -1)); };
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
  const drawing = tool === "draw" && rawSel.kind === "step" ? rawSel.id : undefined;
  const problems = useMemo(() => {
    const others = othersNow(outcomes, run.auto, failedOn === run.auto, real, [PLAN, ...(run.test ? [run.test] : [])]);
    return allProblems(real, plan, exp, run.test ? [...others, ...worthSaying(runProblems(run.project, sim, run.test), run.test, outcomes?.list ?? [])] : others, drawing);
  }, [outcomes, failedOn, run, real, plan, exp, sim, drawing]);

  const guide = guided.on ? checklist(auto, { ...guided, placed: !placing, checked: fresh }, problems.length) : null;
  if (guide?.every(Boolean)) setGuided(was => ({ ...was, on: false })); // done for good, whatever is edited next

  const sel = useMemo(() => visibleSel(project, sim, rawSel), [project, sim, rawSel]);
  const selId = sel.kind === "step" || sel.kind === "waypoint" ? sel.id : null;
  const onDrive = selId !== null && findStep(project, selId)?.step.kind === "drive";
  if (tool === "draw" && !onDrive) setToolOnly("select"); // drawing belongs to the selected drive

  // ---- storage
  const [save, setSave] = useState<"saved" | "saving" | { error: string; rename?: true }>("saved");
  const [libraryVersion, setLibraryVersion] = useState(0); // counts what changes the list of autos
  const kept = useRef(false);
  const [autosave] = useState(() => debounce(() => desk.leave(), 500));
  useEffect(() => {
    told.current = r => {
      if (r.ok) remember(KEYS.open, desk.auto.id);
      if (r.ok && !kept.current) { // asks the browser not to clear them by itself; Firefox would ask the user
        kept.current = true;
        if (!/Firefox\//.test(navigator.userAgent)) void navigator.storage?.persist?.().catch(() => {});
      }
      setProject(desk.auto); // it has a new id when another tab changed the auto too
      setSave(r.ok ? "saved" : { error: r.reason, rename: r.rename });
      setLibraryVersion(v => v + 1);
      if (r.ok && r.note) owe({ text: r.note });
    };
  }, [desk]);
  useEffect(() => {
    const follow = () => {
      const was = desk.auto, r = desk.catchUp();
      setLibraryVersion(v => v + 1);
      if (r?.gone) replaced();
      else if (desk.auto !== was) setProject(desk.auto);
      if (r?.gone) owe({ text: r.note, onUndo: () => restore(r.gone!) }); else if (r) showToast({ text: r.note, brief: true });
    };
    const onStorage = (e: StorageEvent) => { if (e.key === KEYS.autos || e.key === null) follow(); };
    const onHide = () => { if (document.visibilityState === "hidden") autosave.flush(); else follow(); };
    const onUnload = (e: BeforeUnloadEvent) => { if (!desk.leave()) e.preventDefault(); }; // the browser asks before it drops them
    addEventListener("storage", onStorage);
    addEventListener("pagehide", autosave.flush);
    addEventListener("beforeunload", onUnload);
    document.addEventListener("visibilitychange", onHide);
    return () => { removeEventListener("storage", onStorage); removeEventListener("pagehide", autosave.flush); removeEventListener("beforeunload", onUnload); document.removeEventListener("visibilitychange", onHide); };
  }, [desk, autosave]);

  // ---- project
  const edit = (p: Project) => {
    desk.dirty = true;
    setProject(p); show({ type: "edited" }); setSave(was => typeof was === "object" ? was : "saving"); autosave(); // an error stands until a save works
    showToast(was => was?.onUndo && !was.stays ? null : was); // its Undo would now undo something else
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
  const place = (start: Pose) => apply(p => putDown(p, start));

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
  const setLibrary = (open: boolean) => { endDraw(); setLibraryOnly(open); };
  /** An empty auto has nothing to export. */
  const setExporting = (open: boolean) => {
    if (open && !draft.shown.steps.length) return;
    if (open) { endDraw(); show({ type: "play", on: false }); }
    setExportingOnly(open);
  };
  const setImporting = (open: boolean) => { endDraw(); setImportingOnly(open); };
  /** The Java, or a prompt with it, was copied or saved. */
  const exported = () => setGuided(was => ({ ...was, exported: true }));
  /** Did it get to the clipboard? If not, it is on show. */
  const copyPrompt = async (kind: PromptKind): Promise<boolean> => {
    const text = agentPrompt(kind, auto, exp.state === "ready" ? exp.text : "");
    try { await navigator.clipboard.writeText(text); if (kind === "addToTeamCode" || kind === "updateTeamCode") exported(); return true; } catch { showToast(null); setUncopied(text); return false; } // an older "Copied" would be wrong now
  };
  const setAdding = (at: Adding | null) => { if (placing && at !== null) return; if (at !== null) { endDraw(); setTab("steps"); } setAddingOnly(at); };

  const step = (dir: "undo" | "redo") => {
    endDraw(); // also an unfinished drag, so undo returns to where it began
    act(() => draft[dir]());
  };

  // ---- other autos. The desk stores this one's edits before it leaves it, or stays.
  /** Shows the auto the desk has now, from its start. */
  const replaced = () => {
    const p = desk.auto;
    remember(KEYS.open, p.id);
    setProject(p); setSave("saved"); setSel({ kind: "none" }); setSettingsOnly(false); setExportingOnly(false); setTime(0); setToolOnly("select"); setAddingOnly(null); setTurn(0); setGuided(guideFor(p)); setLive(false);
    show({ type: "opened" }); showToast(was => was?.stays ? was : test && { text: "Back to the plan: the test was of another auto", brief: true });
    setLibraryVersion(v => v + 1);
  };
  const stays = () => showToast({ text: `"${desk.auto.name}" isn't saved, so it stays open` });
  const openId = (id: string) => {
    if (id === desk.auto.id) return;
    const r = desk.open(id);
    if (!r) return stays();
    if (r.opened) replaced();
    else if (r.missing) { showToast({ text: `That auto could not be found, so "${desk.auto.name}" stays open` }); setLibraryVersion(v => v + 1); }
    else if (!r.error) showToast({ text: `Saved autos can't be read right now, so "${desk.auto.name}" stays open` });
    setOpenError(was => r.error ?? was);
  };
  const newAuto = () => { if (desk.fresh()) replaced(); else stays(); };
  const duplicate = (id: string) => {
    const r = desk.duplicate(id);
    if (!r) stays(); else if (r.reason) showToast({ text: `Couldn't duplicate it: ${r.reason}` }); else replaced();
  };
  const saveFile = (p: Project) => {
    const { name, text } = autoFile(p), back = parseAuto(text, []);
    download(name, text);
    if (!back.ok) showToast({ text: `Saved "${name}", but KAutos can't import it: ${back.reason}` }); // the editor allows more than a file may hold
  };
  /** The reason when it can't be imported. The sheet closes itself. */
  const importAuto = (text: string): string | null => {
    endDraw();
    const r = desk.import(text);
    if (!r.ok) return r.reason;
    replaced();
    const done = `Imported "${desk.auto.name}"`;
    if (r.note) { showToast(null); owe({ text: `${done}. ${r.note}` }); } else showToast({ text: done, brief: true });
    return null;
  };
  const remove = (id: string) => {
    const was = desk.auto.id, r = desk.remove(id);
    if (!r) return stays();
    if (desk.auto.id !== was) replaced();
    setLibraryVersion(v => v + 1);
    if (!r.gone) return showToast({ text: `Nothing was deleted: ${r.reason}` });
    showToast(null); owe({ text: `Deleted "${r.gone.auto.name}"`, onUndo: () => restore(r.gone!) });
    if (desk.dirty) autosave(); // there may be room for it now
  };
  const restore = (gone: Gone) => {
    const was = desk.auto.id, r = desk.restore(gone);
    if (!r.ok) return owe({ text: `Couldn't bring back "${gone.auto.name}": ${r.reason.replace(/^Could not save: |\.$/g, "")}`, onUndo: () => restore(gone) });
    if (desk.auto.id !== was) replaced(); else if (gone.wasOpen) stays();
    setLibraryVersion(v => v + 1);
    if (r.note) showToast({ text: r.note });
  };
  /** The reason when it can't be called that. The open auto is renamed as an edit of it. */
  const rename = (id: string, name: string): string | null => {
    const reason = id === desk.auto.id ? nameProblem(store, id, name) : renameAuto(store, id, name);
    if (!reason && id === desk.auto.id) apply(p => ({ ...p, name }));
    setLibraryVersion(v => v + 1);
    return reason;
  };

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
    if (placing && next === "draw") return;
    if (next !== "draw") { endDraw(); setToolOnly(next); }
    else if (!onDrive) addStep("drive", addTarget);
    else if (tool !== "draw") { select({ kind: "step", id: selId! }); draw(); }
  };

  // ---- what is being tested
  const isForced = useMemo(() => unforced(auto) !== auto, [auto]);
  /** Runs a cause everywhere; null is the plan. An element kept from an earlier render may call it, so it must not read `test` or `tour`. */
  const startTest = (cause: Cause[] | null) => { endDraw(); show({ type: "test", cause }); };
  const playAll = () => { endDraw(); if (fresh) { setTime(0); setGuided(was => ({ ...was, played: true })); show({ type: "playAll", found }); } };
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
    const on = !playing && endT(sim) > 0;
    if (on) setGuided(was => ({ ...was, played: true }));
    show({ type: "play", on });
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
    auto, save, openId, newAuto, duplicate, remove, rename, library, setLibrary, libraryVersion,
    importing, setImporting, importAuto, saveFile, copyPrompt, uncopied, dismissUncopied: () => setUncopied(null),
    placing, turn, turnStart: () => setTurn(d => wrapDeg(d + 90)), place, guide, exported,
    theme, setTheme: (v: ThemePref) => { setPref(v); remember(THEME_KEY, v); },
    tool, setTool, settings, setSettings, exporting, setExporting, toast: toast ?? owed.at(-1) ?? null, showToast, closeToast,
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
