import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { unchecked } from "../export/values";
import { updateStep, walk } from "../model/project";
import { robotNotes } from "../model/settings";
import type { Step } from "../model/types";
import { LIMIT } from "../sim/outcomes";
import { autoFile } from "../share/autoFile";
import { COPIED } from "./AgentMenu";
import { Icon } from "./Icon";
import { combo } from "./platform";
import { plural } from "../sim/words";
import { askText, errorsText, exportNow } from "./problems";
import { Button, download, Key } from "./ui";
import { useSession } from "./useSession";

const PACKAGE = "org.firstinspires.ftc.teamcode.kalipsorobotics.biobuzz";
const names = (steps: Step[]) => new Intl.ListFormat("en").format(steps.map(s => s.name));

/** Chosen in place of a section: the auto as a file. No step has it as its id. */
const JSON_FILE = "json";

/** The Java, what to know before it runs, and the ways out. A modal dialog keeps the focus inside, closes on Esc and gives the focus back. */
export function ExportSheet({ onClose }: { onClose: () => void }) {
  const { auto, outcomes, fresh, failed, retry, exp, problems, showProblem, apply, copyPrompt, uncopied, exported } = useSession();
  const [choice, setChoice] = useState(""), json = choice === JSON_FILE, section = json ? "" : choice; // none: the whole OpMode
  const [copied, setCopied] = useState<"yes" | "prompt" | "refused" | null>(null);
  const sheet = useRef<HTMLDialogElement>(null), code = useRef<HTMLPreElement>(null);

  const shown = useMemo(() => json ? { state: "ready" as const, ...autoFile(auto) } : section ? exportNow(outcomes, auto, failed, { section }) : exp, [json, section, outcomes, auto, failed, exp]);
  const java = shown.state === "ready" ? shown : null;
  const gaps = useMemo(() => fresh ? unchecked(auto, outcomes!.list, section || undefined) : null, [fresh, auto, outcomes, section]);
  const sections = useMemo(() => { const out: Step[] = []; walk(auto.steps, s => { if (s.kind === "section") out.push(s); }); return out; }, [auto]);
  const list = problems.filter(q => q.key !== "export"), errors = list.filter(q => q.severity === "error").length, warnings = list.length - errors;
  const notes = robotNotes(auto), some = fresh && outcomes!.list.length >= LIMIT;

  useLayoutEffect(() => { if (!sheet.current!.open) sheet.current!.showModal(); }, []);
  useEffect(() => { sheet.current!.focus(); }, [shown.state]); // what had it may be gone
  useEffect(() => {
    if (copied !== "yes" && copied !== "prompt") return;
    const id = setTimeout(() => setCopied(null), copied === "yes" ? 1500 : 6000);
    return () => clearTimeout(id);
  }, [copied]);

  const close = () => sheet.current!.close();
  const save = () => { if (!java) return; download(java.name, java.text); exported(); };
  const copy = async () => {
    if (!java) return;
    try {
      await navigator.clipboard.writeText(java.text);
      setCopied("yes");
      exported();
    } catch {
      if (!code.current) return;
      code.current.parentElement!.focus();
      getSelection()!.selectAllChildren(code.current);
      setCopied("refused");
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase(), run = !(e.metaKey || e.ctrlKey) || e.altKey ? null : key === "s" && !e.shiftKey ? save : key === "c" && e.shiftKey ? copy : null;
      if (!run || uncopied !== null) return; // the prompt on top has the keys
      e.preventDefault();
      if (!e.repeat) void run();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  return (
    <dialog ref={sheet} className="sheet" aria-label="Export" tabIndex={-1} onClose={onClose} data-overlay>
      <div className="sh-h">
        <Icon name="file" />
        <span className="pick">
          <select aria-label="What to export" value={choice} onChange={e => { setChoice(e.target.value); setCopied(null); }}>
            <option value="">{auto.name}.java</option>
            <option value={JSON_FILE}>{auto.name}.kautos.json</option>
            {sections.map(s => <option key={s.id} value={s.id}>{s.name}()</option>)}
          </select>
          <Icon name="chev" />
        </span>
        {java && <span className="lines">{plural(java.text.trimEnd().split("\n").length, "line")}</span>}
        <Button className="ghost icon" aria-label="Close" title="Close" onClick={close}><Icon name="x" /></Button>
      </div>

      <div className="sh-b">
        {java ? <Code text={java.text} code={code} /> : (
          <div className="code stop" role="status">
            {shown.state === "checking" && <p className="muted">Checking every route…</p>}
            {shown.state === "failed" && (
              <div className="warnbox">
                <b><Icon name="alert" /><span>Can't export: {shown.reason}</span></b>
                {failed && <Button onClick={retry}>Try again</Button>}
              </div>
            )}
            {shown.state === "asking" && (
              <>
                <h3>Choose a Cell to get the Java</h3>
                {shown.shots.map(shot => (
                  <div key={shot.step.id} className="warnbox">
                    <p>{askText(auto, shot)}</p>
                    <div className="acts">
                      {(["A", "B"] as const).map(target => (
                        <Button key={target} aria-label={`Cell ${target} for ${shot.step.name}`} onClick={() => apply(p => updateStep(p, shot.step.id, s => s.kind === "shoot" ? { ...s, params: { ...s.params, target } } : s))}>Cell {target}</Button>
                      ))}
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        )}
        {json ? (
          <div className="info">
            <section>
              <h3>For coding agents and other computers</h3>
              <p>This file has everything about the auto, and an agent can change it. Import brings it back.</p>
              <p>To read or edit the auto yourself, choose {auto.name}.java instead. Import takes that too, but without colours, notes and simulator settings.</p>
            </section>
          </div>
        ) : <div className="info">
          {list.length > 0 && (
            <section>
              <h3>{[errors && plural(errors, "error"), warnings && plural(warnings, "warning")].filter(Boolean).join(", ")}</h3>
              {list.map(q => (
                <div key={q.key} className={`warnbox ${q.severity}`}>
                  <b><Icon name="alert" /><span>{q.title}</span></b>
                  <p>{q.detail}</p>
                  {(q.stepId || q.at || q.t !== undefined) && <button type="button" onClick={() => { close(); showProblem(q); }}>Fix in the editor</button>}
                </div>
              ))}
            </section>
          )}
          {gaps && (some || gaps.misses || gaps.unreached.length + gaps.cut.length + gaps.assumed.length > 0) && (
            <section>
              <h3>Not checked</h3>
              {gaps.misses && <p>Misses weren't checked. If a shot doesn't tip the HIVE, later shots go into the down Cell. A look and a HIVE branch can handle that.</p>}
              {gaps.unreached.length > 0 && <p>No route gets to {names(gaps.unreached)}. The Java guesses where {gaps.unreached.length > 1 ? "they start" : "it starts"} and gives a drive 15 s, unless you set those. Each guess is marked in the Java.</p>}
              {gaps.assumed.length > 0 && <p>No route takes the branch side that leads to {names(gaps.assumed)}, so KAutos assumed one does. Where {gaps.assumed.length > 1 ? "they start" : "it starts"} or a time limit may be wrong. Each is marked in the Java.</p>}
              {gaps.cut.length > 0 && <p>Force park always stops {names(gaps.cut)} early, so the Java gives {gaps.cut.length > 1 ? "them" : "it"} 15 s.</p>}
              {some && <p>Only the first {LIMIT} routes were checked. On another one, a start or a time limit may be wrong.</p>}
            </section>
          )}
          {notes.length > 0 && <section><h3>Change on the robot</h3>{notes.map(n => <p key={n}>{n}</p>)}</section>}
          <section>
            <h3>{section ? "To use it" : "To run it"}</h3>
            {section ? <p>Paste the methods into your OpMode's class, and the lines at the end where that OpMode builds the list this section goes in. The OpMode needs the same fields, imports and add method as one from KAutos.</p>
              : <p>Select {auto.name} in the OpMode list on the Driver Station.</p>}
            <p>Corners and settling at the end of a drive take longer on the robot than here, so leave some spare time.</p>
            {!section && <p>You can edit parts 1 and 2 of the file and import it again.</p>}
          </section>
        </div>}
      </div>

      {!json && errors > 0 && <p className="sh-err" role="status"><Icon name="alert" />{errorsText(problems)}</p>}
      <div className="sh-f">
        <span className={copied === "refused" ? "bad-ink" : "muted"} role="status">{copied === "refused" ? "The browser didn't allow copying. The text is selected: press " + combo("C") : copied === "prompt" ? COPIED 
          : choice ? "" : `Package ${PACKAGE}`}</span>
        <Button className="lg" disabled={!java || !!choice} title={json ? "This prompt is for the Java" : section ? "A prompt is for the whole auto" : "A prompt that adds this Java to TeamCode"} onClick={async () => setCopied(await copyPrompt("addToTeamCode") ? "prompt" : null)}><Icon name="terminal" />Copy agent prompt</Button>
        <Button className="lg" disabled={!java} onClick={save}><Icon name="save" />Save<Key>{combo("S")}</Key></Button>
        <Button className="primary lg copy" disabled={!java} onClick={copy}><Icon name={copied === "yes" ? "check" : "copy"} />{copied === "yes" ? "Copied" : json ? "Copy JSON" : "Copy Java"}<Key>{combo("C", true)}</Key></Button>
      </div>
    </dialog>
  );
}

/** Comments, methods called and `new`, and constants. */
const PARTS = /(\/\/.*|\/\*\*.*\*\/|\.\w+(?=\()|\bnew\b|\b[A-Z][A-Z\d_]{2,}\b)/;

/** One text beside its numbers, so selecting it gives the file. */
function Code({ text, code }: { text: string; code: RefObject<HTMLPreElement | null> }) {
  const parts = useMemo(() => text.split(PARTS).map((s, i) => i % 2 ? <span key={i} className={s.startsWith("/") ? "c" : /^[A-Z]/.test(s) ? "n" : "k"}>{s}</span> : s), [text]);
  const numbers = useMemo(() => text.trimEnd().split("\n").map((_, i) => i + 1).join("\n"), [text]);
  return (
    <div className="code" role="region" aria-label="File" tabIndex={0}>
      <pre className="no" aria-hidden="true">{numbers}</pre>
      <pre ref={code}>{parts}</pre>
    </div>
  );
}
