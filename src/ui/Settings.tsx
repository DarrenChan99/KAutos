import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Project } from "../model/types";
import type { SimResult } from "../sim/simulate";
import { loadDefaults, saveDefaults } from "../store/library";
import { endT } from "./blocks";
import { fmtNum, fmtS } from "./format";
import { Icon } from "./Icon";
import { NumField } from "./NumField";
import { DEFAULT_SETTINGS, isChanged, rangeOf, read, reset, robotNotes, SETTINGS, settingsFrom, TOP_SPEED, write, type Setting } from "../model/settings";
import { Button, Disclosure } from "./ui";
import { store, useSession } from "./useSession";

type Apply = ReturnType<typeof useSession>["apply"];

/** Stands where the inspector does, so the field and the timeline stay in sight and their keys still work. */
export function Settings() {
  const { project, sim, apply, setSettings } = useSession();
  const [was] = useState(sim);
  const [opener] = useState(() => document.activeElement);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("[data-overlay]")) return;
      setSettings(false);
      if (opener instanceof HTMLElement) opener.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [opener, setSettings]);

  const rows = useMemo(() => SETTINGS.map(({ title, rows }) => <Section key={title} title={title} rows={rows} project={project} apply={apply} />), [project]); // `apply` works on current state
  return (
    <aside className="right settings" aria-label="Settings">
      <div className="insp-h">
        <h2 className="title">Settings</h2>
        <div className="meta" role="status">{ending(project, sim, was)}</div>
        <Button className="ghost icon" aria-label="Close settings" title="Close" onClick={() => setSettings(false)}><Icon name="x" /></Button>
      </div>
      <div className="scroll">
        <p className="about">Saved with this auto. Only force park, start delay and feed time are written into the Java. The rest tunes the simulation, which also sets the time limits of drives.</p>
        {rows}
      </div>
      <Keep project={project} />
    </aside>
  );
}

function ending(p: Project, sim: SimResult, was: SimResult): string {
  if (p.steps.length === 0) return "Add steps to see when the auto ends";
  const now = fmtS(endT(sim)), before = fmtS(endT(was));
  return `${sim.mainDoneT === null ? "Auto is cut off at" : "Auto ends at"} ${now}${now === before ? "" : ` (was ${before})`}`;
}

function Section({ title, rows, project, apply }: { title: string; rows: Setting[]; project: Project; apply: Apply }) {
  const changed = rows.some(r => isChanged(project, r)), notes = robotNotes(project, rows);
  const folded = title === "Field measurements";
  const list = <div className="rows">{folded && <p className="sec">In mm from the corner at 0, 0. A place is its x and y; a side runs from one number to the other.</p>}{rows.map(r => <Row key={r.label} row={r} project={project} apply={apply} />)}</div>;
  const again = changed && <button type="button" className="link" aria-label={`Reset ${title}`} onClick={() => apply(p => reset(p, rows))}>Reset</button>;
  return (
    <section className="sect">
      {folded ? <div className="folded"><Disclosure label={title}>{list}</Disclosure>{again}</div> : <><h3>{title}{again}</h3>{list}</>}
      {notes.length > 0 && <div className="note">{notes.map(n => <p key={n}>{n}</p>)}</div>}
    </section>
  );
}

function Row({ row, project, apply }: { row: Setting; project: Project; apply: Apply }) {
  const { label, at, unit, whole, guess } = row, changed = isChanged(project, row), pair = at.length === 2;
  const normal = at.map(path => fmtNum(read(DEFAULT_SETTINGS, path))).join(row.span ? " to " : ", ");
  return (
    <div className={changed ? "set changed" : "set"}>
      <div className="kv">
        <span className="what">
          {label}
          {changed ? <small>Default {normal}</small> : guess && <small><Icon name="alert" size={12} />Not measured yet</small>}
        </span>
        {at.map((path, i) => (
          <NumField key={path} label={pair ? `${label} ${row.span ? ["from", "to"][i] : ["x", "y"][i]}` : label} value={read(project, path)} unit={pair ? undefined : unit} range={rangeOf(project, row, i)}
            onCommit={n => apply(p => write(p, path, whole ? Math.round(n) : n))} />
        ))}
        <button type="button" className="back" disabled={!changed} aria-label={`Reset ${label} to ${normal}`} title={changed ? `Back to ${normal}` : undefined} onClick={() => apply(p => reset(p, [row]))}><Icon name="rotate" size={14} /></button>
      </div>
      {row.note && <p className="aside">{row.note}</p>}
      {row === TOP_SPEED && <Slider row={row} project={project} apply={apply} />}
    </div>
  );
}

/** Dragging shows each speed as it goes; letting go makes it one change to undo. */
function Slider({ row, project, apply }: { row: Setting; project: Project; apply: Apply }) {
  const path = row.at[0], { min, max } = rangeOf(project, row, 0), n = read(project, path), commit = () => apply(p => p);
  const last = useRef(commit);
  useLayoutEffect(() => { last.current = commit; });
  useLayoutEffect(() => () => last.current(), []); // closed while dragging
  return (
    <input type="range" className="slider" aria-label={`${row.label}, slider`} min={min} max={max} step={50} value={n} style={{ "--at": `${((n - min) / (max - min)) * 100}%` } as CSSProperties}
      onChange={e => { const to = Number(e.target.value); apply(p => write(p, path, to), "live"); }} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
  );
}

/** Makes these the settings new autos start with. */
function Keep({ project }: { project: Project }) {
  const [saved, setSaved] = useState(() => JSON.stringify(loadDefaults(store)));
  const [error, setError] = useState<string | null>(null);
  const mine = JSON.stringify(settingsFrom(project)), same = mine === saved;
  const keep = () => {
    const why = saveDefaults(store, project);
    setError(why);
    if (why === null) setSaved(mine);
  };
  return (
    <div className="addbar">
      <Button className="wide" disabled={same} onClick={keep}>{same ? "New autos start with these" : "Use for new autos"}</Button>
      {error && <span className="why" role="alert">{error}</span>}
    </div>
  );
}
