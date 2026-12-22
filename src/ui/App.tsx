import { useEffect, useRef, useState } from "react";
import { Banner } from "./Banner";
import { findStep, removeStep, setPoints, walk } from "../model/project";
import type { Project } from "../model/types";
import { optsOf, type Cause } from "../sim/outcomes";
import { simulate } from "../sim/simulate";
import { KEYS, listAutos, loadAuto, saveAuto } from "../store/library";
import { ExportSheet } from "./ExportSheet";
import { Field } from "./Field";
import { Ask, FirstSteps, PlaceStart } from "./FirstRun";
import { Inspector } from "./Inspector";
import { TestBar } from "./Outcomes";
import { PathEditor } from "./PathEditor";
import { entryAt } from "./problems";
import { PromptSheet } from "./AgentMenu";
import { ImportSheet } from "./ImportSheet";
import { keyAction, openAuto, type KeyCmd } from "./session";
import { Settings } from "./Settings";
import { StepTree } from "./StepTree";
import { Timeline } from "./Timeline";
import { TopBar } from "./TopBar";
import { download, Toast } from "./ui";
import { recall, remember, SessionProvider, store, useSession, type Boot } from "./useSession";

const params = new URLSearchParams(location.search);
const fixture = import.meta.env.DEV ? params.get("fixture") : null;

/** Has its own undo. The other controls only need the plain keys. */
const TEXT = "input:not([type=range], [type=checkbox])";

/** Commands a held key gives only once. */
const ONCE: KeyCmd[] = ["play", "deleteStep", "deleteNode"];

/** Dev only: `?fixture=<name>|all&select=<stepName>|start&point=<n>&t=<ms>&theme=light|dark&open=add|settings|library|export&tab=outcomes&tool=draw&miss=<stepName>:<n>&blind=<stepName>`. `all` stores every fixture and opens the first. */
async function bootFixture(name: string): Promise<Boot> {
  const makers: Record<string, () => Project> = await import("../../tests/fixtures/projects");
  const stored = (make: () => Project): Project => {
    const p = make(), old = listAutos(store).find(a => a.name === p.name);
    if (old) return loadAuto(store, old.id)!;
    saveAuto(store, p);
    return p;
  };
  if (name === "all") Object.values(makers).forEach(stored);
  const make = name === "all" ? Object.values(makers)[0] : makers[name];
  if (!make) return { ...openAuto(store, null), note: `No fixture "${name}"` };
  const { id } = stored(make);
  remember(KEYS.open, id);

  const boot: Boot = openAuto(store, id);
  const theme = params.get("theme");
  if (theme === "light" || theme === "dark") boot.theme = theme;
  boot.adding = params.get("open") === "add";
  boot.settings = params.get("open") === "settings";
  boot.library = params.get("open") === "library";
  boot.exporting = params.get("open") === "export";
  if (params.get("tool") === "draw") boot.tool = "draw";
  boot.t = Number(params.get("t")) || 0;
  if (params.get("tab") === "outcomes") boot.tab = "outcomes";
  const cause: Cause[] = [], [missName, misses] = (params.get("miss") ?? "").split(":");
  if (params.get("select") === "start") boot.sel = { kind: "start" };
  walk(boot.project.steps, s => {
    if (s.name === params.get("select")) boot.sel = params.has("point") ? { kind: "waypoint", id: s.id, index: Number(params.get("point")) - 1 } : { kind: "step", id: s.id };
    if (s.name === missName && Number(misses) > 0) cause.push({ kind: "miss", stepId: s.id, balls: Number(misses) });
  });
  const sim = simulate(boot.project, optsOf(cause));
  for (const c of cause) if (c.kind === "miss") c.balls = Math.min(c.balls, sim.launches.filter(l => l.stepId === c.stepId).length); // more than it has: all of them
  walk(boot.project.steps, s => { const look = s.name === params.get("blind") && sim.picks.get(s.id)?.look; if (look) cause.push({ kind: "blind", stepId: s.id, look }); });
  if (cause.length) boot.test = cause;
  return boot;
}

export function App() {
  const [boot, setBoot] = useState<Boot | null>(() => (fixture ? null : openAuto(store, recall(KEYS.open))));
  useEffect(() => { if (fixture) void bootFixture(fixture).then(setBoot); }, []);
  return boot && <SessionProvider boot={boot}><Shell /></SessionProvider>;
}

/** The one thing to say over the field: that work isn't being saved, or that an auto couldn't be opened, or else the problems. */
function Notice() {
  const { auto, save, saveFile, openError, dismissOpenError, problems, showProblem, lookBefore, select } = useSession();
  const [was, setWas] = useState({ key: "", at: 0, stepped: false }), at = entryAt(problems, was), q = problems[at];
  if (q && (q.key !== was.key || at !== was.at)) setWas({ key: q.key, at, stepped: was.stepped && q.key === was.key }); // what is being read, for when the list changes
  const go = (by: number) => { const to = (at + by + problems.length) % problems.length; setWas({ key: problems[to]!.key, at: to, stepped: true }); };
  const alone = { index: 0, count: 1, onPrev: () => {}, onNext: () => {} };

  const copy = openError && { label: "Download copy", onClick: () => download(openError.file, openError.text) };
  if (typeof save === "object") {
    const rename = () => { select({ kind: "none" }); setTimeout(() => document.querySelector<HTMLInputElement>('[aria-label="Inspector"] input')?.focus()); };
    return <Banner severity="error" title="Not saved" detail={`${save.error.replace(/^Could not save: |\.$/g, "")}. ${save.rename ? "Rename this auto to save it" : copy ? "Download both to keep them" : "Download a copy to keep your work"}`} {...alone}
      actions={[save.rename ? { label: "Rename", onClick: rename } : { label: "Save as file", onClick: () => saveFile(auto) }, ...(copy ? [{ ...copy, label: "Unreadable copy" }] : [])]} />;
  }
  if (openError) return <Banner severity="error" title={openError.title} detail={openError.detail} {...alone} actions={[copy!]} onClose={dismissOpenError} />;
  if (!q) return null;
  const { stepId } = q;
  return <Banner severity={q.severity} title={q.title} detail={q.detail} index={at} count={problems.length} onPrev={() => go(-1)} onNext={() => go(1)}
    actions={!stepId ? [] : [q.fix === "look" ? { label: "Add a look", onClick: () => lookBefore(stepId) } : { label: "Show", onClick: () => showProblem(q) }]} />;
}

function Shell() {
  const { project, sel, tool, setTool, t, setT, togglePlay, undo, redo, apply, discard, select, setAdding, settings, exporting, setExporting, importing, setImporting, uncopied, dismissUncopied, placing, turnStart, toast, showToast, closeToast } = useSession();

  // Space presses a button reached with Tab, but plays after a click on one. Read at focus time:
  // Chrome turns :focus-visible on for a clicked button as soon as any key goes down.
  const tabbed = useRef(false);
  useEffect(() => {
    const onFocus = (e: FocusEvent) => { tabbed.current = (e.target as Element).matches(":is(button, summary):focus-visible"); };
    const onBlur = () => { tabbed.current = false; };
    addEventListener("focusin", onFocus);
    addEventListener("focusout", onBlur);
    return () => { removeEventListener("focusin", onFocus); removeEventListener("focusout", onBlur); };
  }, []);

  const deleteStep = () => {
    const hit = sel.kind === "step" && findStep(project, sel.id);
    if (!hit) return;
    apply(p => removeStep(p, hit.step.id));
    showToast({ text: `Deleted "${hit.step.name}"`, onUndo: undo });
  };

  /** The next point is selected, so pressing again takes that one, not the whole step. */
  const deleteNode = () => {
    if (sel.kind !== "waypoint") return;
    const { id, index } = sel, hit = findStep(project, id)?.step;
    const left = hit?.kind === "drive" ? hit.params.waypoints.length - 1 : 0;
    apply(p => setPoints(p, id, was => was.toSpliced(index, 1)));
    select(left > 0 ? { kind: "waypoint", id, index: Math.min(index, left - 1) } : { kind: "step", id });
  };

  useEffect(() => {
    const run: Partial<Record<KeyCmd, () => void>> = {
      play: togglePlay,
      back100: () => setT(t - 100),
      fwd100: () => setT(t + 100),
      undo, redo,
      export: () => setExporting(true),
      addStep: () => setAdding("selection"),
      deleteStep, deleteNode,
      drawUndoPoint: () => { if (sel.kind === "step") apply(p => setPoints(p, sel.id, was => was.slice(0, -1)), "live"); },
      drawFinish: () => setTool("select"),
      drawCancel: discard,
      deselect: () => select({ kind: "none" }),
      turnStart,
    };
    const onKey = (e: KeyboardEvent) => {
      const at = document.activeElement, combo = e.metaKey || e.ctrlKey;
      if (e.altKey || (tabbed.current && (e.key === " " || e.key === "Enter"))) return;
      if (e.key === "Enter" && at instanceof HTMLElement && at.dataset.row && sel.kind === "step" && at.dataset.row !== sel.id) return; // picks that row
      if (e.key === "Escape" && settings) return; // closes them
      const cmd = keyAction(
        { key: e.key, meta: combo, shift: e.shiftKey, typing: !!at?.matches(combo ? TEXT : `${TEXT}, input, select`) },
        { tool, sel, overlay: document.querySelector("[data-overlay]") !== null, placing },
      );
      const fn = cmd && run[cmd];
      if (!fn) return;
      e.preventDefault();
      if (!(e.repeat && ONCE.includes(cmd))) fn();
    };
    // Capture: an overlay that closes itself on this Esc must still count as open here.
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  });

  return (
    <>
      <TopBar />
      {placing ? <FirstSteps /> : <StepTree />}
      <main>
        <div className={placing ? "canvas placing" : "canvas"}><Field tool={tool}>{placing ? <PlaceStart key={project.id} /> : <PathEditor />}</Field><div className="bars"><TestBar /><Notice key={project.id} />{placing && <Ask />}</div></div>
        <Timeline />
      </main>
      {settings ? <Settings /> : <Inspector />}
      {exporting && <ExportSheet onClose={() => setExporting(false)} />}
      {importing && <ImportSheet onClose={() => setImporting(false)} />}
      {uncopied !== null && <PromptSheet text={uncopied} onClose={dismissUncopied} />}
      <Toast msg={toast} onClose={closeToast} />
    </>
  );
}
