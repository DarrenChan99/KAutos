import { useEffect, useRef, useState } from "react";
import { findStep, removeStep, walk } from "../model/project";
import type { Project } from "../model/types";
import { KEYS, listAutos, loadAuto, saveAuto } from "../store/library";
import { Field } from "./Field";
import { Inspector } from "./Inspector";
import { keyAction, openAuto, type KeyCmd } from "./session";
import { Settings } from "./Settings";
import { StepTree } from "./StepTree";
import { Timeline } from "./Timeline";
import { TopBar } from "./TopBar";
import { Toast } from "./ui";
import { recall, remember, SessionProvider, store, useSession, type Boot } from "./useSession";

const params = new URLSearchParams(location.search);
const fixture = import.meta.env.DEV ? params.get("fixture") : null;

/** Has its own undo. The other controls only need the plain keys. */
const TEXT = "input:not([type=range], [type=checkbox])";

/** Dev only: `?fixture=<name>|all&select=<stepName>|start&point=<n>&t=<ms>&theme=light|dark&open=add|settings&miss=<stepName>:<n>&blind=<stepName>`. `all` stores every fixture and opens the first. */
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
  if (!make) return { ...openAuto(store, null), error: `No fixture "${name}"` };
  const { id } = stored(make);
  remember(KEYS.open, id);

  const boot: Boot = openAuto(store, id);
  const theme = params.get("theme");
  if (theme === "light" || theme === "dark") boot.theme = theme;
  boot.adding = params.get("open") === "add";
  boot.settings = params.get("open") === "settings";
  boot.t = Number(params.get("t")) || 0;
  const [missName, misses] = (params.get("miss") ?? "").split(":");
  if (params.get("select") === "start") boot.sel = { kind: "start" };
  walk(boot.project.steps, s => {
    if (s.name === params.get("select")) boot.sel = params.has("point") ? { kind: "waypoint", id: s.id, index: Number(params.get("point")) - 1 } : { kind: "step", id: s.id };
    if (s.name === missName) boot.test = { ...boot.test, misses: { [s.id]: Number(misses) } };
    if (s.name === params.get("blind")) boot.test = { ...boot.test, blind: [s.id] };
  });
  return boot;
}

export function App() {
  const [boot, setBoot] = useState<Boot | null>(() => (fixture ? null : openAuto(store, recall(KEYS.open))));
  useEffect(() => { if (fixture) void bootFixture(fixture).then(setBoot); }, []);
  return boot && <SessionProvider boot={boot}><Shell /></SessionProvider>;
}

function Shell() {
  const { project, sel, tool, setTool, t, setT, togglePlay, undo, redo, apply, setAdding, settings, toast, showToast } = useSession();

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

  useEffect(() => {
    const run: Partial<Record<KeyCmd, () => void>> = {
      play: togglePlay,
      back100: () => setT(t - 100),
      fwd100: () => setT(t + 100),
      undo, redo,
      addStep: () => setAdding("selection"),
      deleteStep,
      drawFinish: () => setTool("select"),
      drawCancel: () => setTool("select"),
    };
    const onKey = (e: KeyboardEvent) => {
      const at = document.activeElement, combo = e.metaKey || e.ctrlKey;
      if (e.altKey || (e.key === " " && tabbed.current)) return;
      const cmd = keyAction(
        { key: e.key, meta: combo, shift: e.shiftKey, typing: !!at?.matches(combo ? TEXT : `${TEXT}, input, select`) },
        { tool, sel, overlay: document.querySelector("[data-overlay]") !== null },
      );
      const fn = cmd && run[cmd];
      if (!fn) return;
      e.preventDefault();
      if (!(cmd === "play" && e.repeat)) fn();
    };
    // Capture: an overlay that closes itself on this Esc must still count as open here.
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  });

  return (
    <>
      <TopBar />
      <StepTree />
      <main>
        <div className="canvas"><Field tool={tool} /></div>
        <Timeline />
      </main>
      {settings ? <Settings /> : <Inspector />}
      <Toast msg={toast} onClose={() => showToast(null)} />
    </>
  );
}
