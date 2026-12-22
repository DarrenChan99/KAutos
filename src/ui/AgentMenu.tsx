import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { PromptKind } from "../share/prompts";
import { Icon } from "./Icon";
import { combo } from "./platform";
import { errorsText, type Exported } from "./problems";
import { Button, Popover } from "./ui";
import { useSession } from "./useSession";

export const COPIED = "Copied. Paste it into your coding agent";

const ITEMS: { kind: PromptKind; label: string; does: string; java?: boolean }[] = [
  { kind: "addToTeamCode", label: "Add this auto to TeamCode", does: "Puts the Java in the robot's code and compiles it", java: true },
  { kind: "updateTeamCode", label: "Update an existing auto", does: "Merges the Java and keeps changes made by hand", java: true },
  { kind: "importFromTeamCode", label: "Turn a TeamCode auto into a KAutos file", does: "The agent replies with a file to import here" },
  { kind: "checkNumbers", label: "Check KAutos' robot and field numbers", does: "Compares them with the constants in TeamCode" },
];

/** Why there is no Java to put in a prompt. The export sheet has the same say. */
const noJava = (steps: number, exp: Exported): string | null =>
  !steps ? "Add a step first"
  : exp.state === "checking" ? "Checking every route…"
  : exp.state === "asking" ? "A shot needs a Cell first. Export Java asks which"
  : exp.state === "failed" ? `Can't export: ${exp.reason}` : null;

/** Copies a prompt for a coding agent. */
export function AgentMenu({ button, onClose }: { button: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const { auto, exp, problems, copyPrompt, showToast, setImporting } = useSession();
  const why = noJava(auto.steps.length, exp), errors = why ? null : errorsText(problems);
  const items = ITEMS.map(m => ({ ...m, off: m.java ? why : null, errors: m.java ? errors : null }));
  const [on, setOn] = useState(() => why ? 2 : 0), list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current!.focus(); }, []);

  const pick = async ({ kind, off }: (typeof items)[number]) => {
    if (off) return;
    onClose();
    button.current?.focus();
    if (await copyPrompt(kind)) showToast({ text: COPIED, ...(kind === "importFromTeamCode" ? { act: { label: "Import the reply", run: () => setImporting(true) } } : { brief: true }) });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Tab") return onClose();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setOn((on + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length);
    else if (e.key === "Enter" || e.key === " ") { if (!e.repeat) void pick(items[on]!); }
    else return;
    e.preventDefault();
  };
  return (
    <Popover onClose={onClose} anchor={button} className="agents">
      <div className="group-h">Copy a prompt for your coding agent</div>
      <div ref={list} className="items" role="menu" tabIndex={-1} aria-label="Agent prompts" aria-activedescendant={`agent-${items[on]!.kind}`} onKeyDown={onKeyDown}>
        {items.map((m, i) => (
          <div key={m.kind} id={`agent-${m.kind}`} role="menuitem" aria-disabled={!!m.off} className={`mi${i === on ? " on" : ""}${m.off ? " off" : ""}`} onPointerMove={() => setOn(i)} onClick={() => void pick(m)}>
            <span className="lbl">{m.label}</span><span className="does">{m.off ?? m.does}</span>{m.errors && <span className="does bad-ink">{m.errors}</span>}
          </div>
        ))}
      </div>
    </Popover>
  );
}

/** A prompt the browser wouldn't copy, selected so ⌘C can. */
export function PromptSheet({ text, onClose }: { text: string; onClose: () => void }) {
  const sheet = useRef<HTMLDialogElement>(null), area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (!sheet.current!.open) sheet.current!.showModal();
    area.current!.select();
    area.current!.scrollTop = 0;
  }, []);
  return (
    <dialog ref={sheet} className="sheet small" aria-label="Agent prompt" onClose={onClose} data-overlay>
      <div className="sh-h">
        <Icon name="terminal" /><h2>Agent prompt</h2>
        <Button className="ghost icon" aria-label="Close" title="Close" onClick={() => sheet.current!.close()}><Icon name="x" /></Button>
      </div>
      <textarea ref={area} className="text" aria-label="The prompt" value={text} readOnly spellCheck={false} />
      <div className="sh-f"><span className="bad-ink" role="status">The browser didn't allow copying. The prompt is selected: press {combo("C")}, then paste it into your coding agent</span></div>
    </dialog>
  );
}
