import { useEffect, useRef, useState } from "react";
import { walk } from "../model/project";
import type { Project } from "../model/types";
import { KEYS, listAutos, loadAuto, saveAuto } from "../store/library";
import { Field } from "./Field";
import { keyAction, openAuto, type KeyCmd } from "./session";
import { Timeline } from "./Timeline.tsx"; // the extension tells it from timeline.ts on a case-insensitive disk
import { TopBar } from "./TopBar";
import { Toast } from "./ui";
import { recall, remember, SessionProvider, store, useSession, type Boot } from "./useSession";

const params = new URLSearchParams(location.search);
const fixture = import.meta.env.DEV ? params.get("fixture") : null;

/** Dev only: `&palette=sage` previews the other palette; nothing is stored. */
if (import.meta.env.DEV && params.get("palette") === "sage") document.documentElement.dataset.palette = "sage";

/** Dev only: `?fixture=<name>|all&select=<stepName>&t=<ms>&theme=light|dark`. `all` stores every fixture and opens the first. */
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
  boot.t = Number(params.get("t")) || 0;
  walk(boot.project.steps, s => { if (s.name === params.get("select")) boot.sel = { kind: "step", id: s.id }; });
  return boot;
}

export function App() {
  const [boot, setBoot] = useState<Boot | null>(() => (fixture ? null : openAuto(store, recall(KEYS.open))));
  useEffect(() => { if (fixture) void bootFixture(fixture).then(setBoot); }, []);
  return boot && <SessionProvider boot={boot}><Shell /></SessionProvider>;
}

function Shell() {
  const { sel, tool, setTool, t, setT, togglePlay, undo, redo, toast, showToast } = useSession();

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

  useEffect(() => {
    const run: Partial<Record<KeyCmd, () => void>> = {
      play: togglePlay,
      back100: () => setT(t - 100),
      fwd100: () => setT(t + 100),
      undo, redo,
      drawFinish: () => setTool("select"),
      drawCancel: () => setTool("select"),
    };
    const onKey = (e: KeyboardEvent) => {
      const at = document.activeElement;
      if (e.altKey || (e.key === " " && tabbed.current)) return;
      const cmd = keyAction(
        { key: e.key, meta: e.metaKey || e.ctrlKey, shift: e.shiftKey, typing: !!at?.matches("input, textarea, select") },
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
      <aside className="left" />
      <main>
        <div className="canvas"><Field tool={tool} /></div>
        <Timeline />
      </main>
      <aside className="right" />
      <Toast msg={toast} onClose={() => showToast(null)} />
    </>
  );
}
