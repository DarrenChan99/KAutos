import { Fragment, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { insertStep, newStepsAt, updateStep } from "../model/project";
import { trips } from "../model/trips";
import type { Step, StepKind } from "../model/types";
import { AddStepMenu } from "./AddStepMenu";
import { endT } from "./blocks";
import { tripColor } from "./fieldGeom";
import { Icon, type IconName } from "./Icon";
import { depLabel, plural, sideCondition, sideName, stepSummary } from "./labels";
import { buildRows, fold, landingTrip, moveTo, openKeys, sectionKey, stepBefore, stepList, type Row, type Spot, unfold } from "./tree";
import { Button, Key } from "./ui";
import { useSession } from "./useSession";

const ICON: Record<Exclude<Step["kind"], "pivot" | "arm">, IconName> = {
  drive: "route", shoot: "target", intake: "intake", flower: "push", wait: "wait", look: "eye", section: "file", pickByHive: "branch", pickBySide: "branch",
};
const iconOf = (s: Step): IconName => s.kind === "pivot" ? s.params.pos : s.kind === "arm" ? (s.params.pos === "UP" ? "up" : "down") : ICON[s.kind];

const secs = (ms: number | null) => ms === null ? "—" : (ms / 1000).toFixed(1);
const gapId = (at: Spot, inner = false) => JSON.stringify([at.owner, at.branch, at.index, inner]);
const spotOf = (gap: string): Spot => { const [owner, branch, index] = JSON.parse(gap); return { owner, branch, index }; };

export function StepTree() {
  const { project, sim, sel, select, setT, showStart, setTool, apply, adding, setAdding, addTarget, addAt } = useSession();
  const tm = useMemo(() => trips(project), [project]);
  const selId = sel.kind === "step" || sel.kind === "waypoint" ? sel.id : null;
  const list = useRef<HTMLDivElement>(null), addButton = useRef<HTMLButtonElement>(null);

  // ---- open groups
  const [opened, setOpened] = useState(() => selId === null ? [] : unfold(project, tm, [], selId));
  const [shownSel, setShownSel] = useState(sel);
  if (sel !== shownSel) {
    setShownSel(sel);
    if (selId !== null) setOpened(unfold(project, tm, opened, selId));
  }
  const open = useMemo(() => openKeys(project, tm, opened), [project, tm, opened]);
  const rows = useMemo(() => buildRows(project, sim, tm, open), [project, sim, tm, open]);

  // ---- focus: one row is in the tab order, with the gaps on either side of it; ↑ and ↓ move between rows
  const cursor = useRef({ row: selId, at: 0 });
  const focused = useRef(false);
  const rove = () => {
    const all = [...list.current!.querySelectorAll<HTMLElement>("[data-row], .gap")], els = all.filter(e => e.dataset.row);
    const hit = els.findIndex(e => e.dataset.row === cursor.current.row);
    const at = hit < 0 ? Math.min(cursor.current.at, Math.max(0, els.length - 1)) : hit;
    cursor.current = { row: els[at]?.dataset.row ?? null, at };
    let n = -1;
    for (const e of all) e.tabIndex = e.dataset.row ? (++n === at ? 0 : -1) : n === at || n === at - 1 ? 0 : -1;
    return els[at];
  };
  useLayoutEffect(() => { if (selId !== null) cursor.current.row = selId; }, [sel, selId]);
  useLayoutEffect(() => {
    const row = rove();
    // The focused row was deleted or rebuilt elsewhere, or a new one was just added: don't drop the keyboard user at the top of the page.
    if (focused.current && document.activeElement === document.body) (row ?? addButton.current)?.focus();
  }, [rows, sel]);
  useLayoutEffect(() => {
    if (selId !== null) list.current!.querySelector(`[data-row="${CSS.escape(selId)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel, selId]);

  const onArrow = (e: KeyboardEvent) => {
    const dir = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const all = [...list.current!.querySelectorAll<HTMLElement>("[data-row], .gap")];
    let i = all.indexOf(document.activeElement as HTMLElement) + dir;
    while (all[i] && !all[i]!.dataset.row) i += dir;
    all[i]?.focus();
  };

  // ---- moving: the gap nearest the pointer takes the step
  const [drag, setDrag] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ gap: string; ok: boolean } | null>(null);
  const endDrag = () => { setDrag(null); setDrop(null); };
  const onDragOver = (e: DragEvent) => {
    if (drag === null) return;
    const off = (g: Element) => { const r = g.getBoundingClientRect(); return Math.abs((r.top + r.bottom) / 2 - e.clientY); };
    const near = [...list.current!.querySelectorAll<HTMLElement>(".gap")].reduce((a, b) => off(b) < off(a) ? b : a).dataset.gap!;
    const ok = near === drop?.gap ? drop.ok : moveTo(project, drag, spotOf(near)) !== project;
    if (near !== drop?.gap) setDrop({ gap: near, ok });
    if (ok) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    if (drag !== null && drop?.ok) {
      apply(p => moveTo(p, drag, spotOf(drop.gap)));
      select({ kind: "step", id: drag });
    }
    endDrag();
  };

  const choose = (kind: StepKind) => {
    const at = addAt!, added = newStepsAt(project, at.owner, at.branch, at.index, kind), s = added.at(-1)!;
    apply(p => added.reduce((q, step, i) => insertStep(q, at.owner, at.branch, at.index + i, step), p));
    select({ kind: "step", id: s.id });
    showStart(s.id);
    if (kind === "drive") setTool("draw");
    focused.current = true; // the menu's input had it
    setAdding(null);
  };

  const onGap = adding === "selection" ? gapId(addAt!) : adding?.gap ?? (drop?.ok ? drop.gap : null);

  // Kept as one element, so playing doesn't redraw it. Its handlers use only what is listed, plus apply and the setters, which work on current state.
  const tree = useMemo(() => {
    const gap = (at: Spot, { inner = false, empty = false } = {}) => {
      const id = gapId(at, inner);
      return (
        <button key={id} type="button" data-gap={id} aria-label="Add a step here" className={`gap${empty ? " empty" : ""}${id === onGap ? " on" : ""}`}
          onClick={() => setAdding({ ...at, gap: id })}><span className="plus"><Icon name="plus" /></span>{empty && "Add a step here"}</button>
      );
    };
    const pick = (step: Step, start: number | null) => {
      select({ kind: "step", id: step.id });
      if (start !== null) setT(start);
    };
    const toggleSection = (step: Step, isOpen: boolean) => {
      if (isOpen) setOpened(was => fold(was, [sectionKey(step.id)]));
      if (isOpen !== !!step.collapsed) apply(p => updateStep(p, step.id, s => ({ ...s, collapsed: isOpen })));
    };

    const nodes = (part: Row[]): ReactNode[] => {
      const out: ReactNode[] = [];
      for (let i = 0; i < part.length;) {
        let end = i + 1;
        while (end < part.length && part[end]!.depth > part[i]!.depth) end++;
        out.push(node(part[i]!, part.slice(i + 1, end)));
        i = end;
      }
      return out;
    };

    const node = (row: Row, kids: Row[]): ReactNode => {
      if (row.type === "otherSide") {
        return (
          <Fragment key={`${row.step.id}:other`}>
            <div className="row"><Icon name="branch" /><span className="lbl"><span className="sec">If {sideCondition(row.step, row.side)}</span></span><span className="count">{plural(row.count, "step")}</span></div>
            {gap({ ...row, index: row.index + 1 })}
          </Fragment>
        );
      }
      if (row.type === "trip") {
        const isOpen = open.has(row.key);
        return (
          <Fragment key={row.stepIds[0]}>
            <div className={isOpen ? "group" : undefined} style={{ "--c": tripColor(project, row.trip) } as CSSProperties}>
              <Item id={`trip:${row.stepIds[0]}`} className="trip" expanded={isOpen} title={`Trip ${row.trip} · ${row.label}`} onPress={() => setOpened(was => isOpen ? fold(was, row.stepIds) : [...was, ...row.stepIds])}>
                <span className="chev"><Icon name="right" /></span><span className="swatch" />
                <span className="lbl"><b>Trip {row.trip}</b><span className="sec">{row.label}</span></span><span className="num">{secs(row.start)}</span>
              </Item>
              {isOpen && <div className="in">{gap(row, { inner: true })}{nodes(kids)}</div>}
            </div>
            {!isOpen && gap({ ...row, index: row.index + row.stepIds.length })}
          </Fragment>
        );
      }

      const { step, start } = row, on = step.id === selId;
      const deps = step.after.mode === "prev" ? null : depLabel(stepList(project, row), step);
      const about = row.type === "branch" ? [deps, `if ${sideCondition(row.step, row.side)}`].filter(Boolean).join(" · ") : deps ?? stepSummary(step, project);
      const isOpen = row.type === "branch" || row.open;
      const inside: Spot = { owner: step.id, branch: row.type === "branch" ? row.side : null, index: 0 };
      return (
        <Fragment key={step.id}>
          <Item id={step.id} className={`${on ? "now" : ""}${step.id === drag ? " lifted" : ""}`} selected={on} expanded={step.kind === "section" ? isOpen : undefined} title={`${step.name} · ${about}`}
            onPress={e => {
              const byKey = e.type === "keydown", chevron = (e.target as Element).closest(".chev");
              if (step.kind === "section" && (chevron || (byKey && on))) toggleSection(step, isOpen); else pick(step, start);
            }}
            onDragStart={e => { e.dataTransfer.setData("text/plain", step.name); e.dataTransfer.effectAllowed = "move"; setDrag(step.id); }}>
            {step.kind === "section" && <span className="chev"><Icon name="right" /></span>}
            <Icon name={iconOf(step)} />
            <span className="lbl"><span className="name">{step.name}</span><span className="sec">{about}</span></span><span className="num">{secs(start)}</span>
          </Item>
          {isOpen && <div className="kids">{gap(inside, { empty: kids.length === 0 })}{nodes(kids)}</div>}
          {row.type === "step" && gap({ ...row, index: row.index + 1 }) /* a branch ends after its other side */}
        </Fragment>
      );
    };
    return <>{gap({ owner: null, branch: null, index: 0 }, { empty: rows.length === 0 })}{nodes(rows)}</>;
  }, [rows, open, project, tm, selId, onGap, drag]);

  const { x, y, deg } = project.start;
  const last = stepBefore(project, addTarget), trip = useMemo(() => landingTrip(project, addTarget), [project, addTarget]);
  const branch = rows.find(r => r.type === "branch" && r.step.id === selId);
  const hint = branch?.type === "branch" ? `Adds to the end of the ${sideName(branch.step, branch.side)} side`
    : last ? `Adds after "${last.name}"${trip ? ` in trip ${trip}` : ""}` : "Adds the first step";

  return (
    <aside className="left">
      <div className="pad">
        <button type="button" className={sel.kind === "start" ? "start on" : "start"} aria-pressed={sel.kind === "start"} onClick={() => select({ kind: "start" })}>
          <Icon name="pin" />
          <span className="t"><span>Start pose</span><span className="num">{Math.round(x)}, {Math.round(y)} · {Math.round(deg)}°</span></span>
          <span className="edit">Edit</span>
        </button>
      </div>
      <div className="h"><span>Steps</span><span className="num">{(endT(sim) / 1000).toFixed(1)} s</span></div>
      <div ref={list} className={adding ? "steps held" : "steps"} role="group" aria-label="Steps" onKeyDown={onArrow}
        onFocus={e => { focused.current = true; const row = (e.target as HTMLElement).dataset.row; if (row) { cursor.current.row = row; rove(); } }}
        onBlur={() => { focused.current = false; }}
        onDragOver={onDragOver} onDrop={onDrop} onDragEnd={endDrag} onDragLeave={e => { if (!list.current!.contains(e.relatedTarget as Node | null)) setDrop(null); }}>
        {tree}
      </div>
      <div className="addbar">
        <Button ref={addButton} className="lg" aria-expanded={adding !== null} onClick={() => setAdding(adding ? null : "selection")}><Icon name="plus" />Add step<Key>A</Key></Button>
        <div className="hint" title={hint}>{hint}</div>
      </div>
      {addAt && <AddStepMenu spot={addAt} button={addButton} onChoose={choose} onClose={() => setAdding(null)} />}
    </aside>
  );
}

/** A div, not a button: Firefox won't drag buttons, and Space should play from here as it does elsewhere. */
function Item({ id, className, selected, expanded, title, onPress, onDragStart, children }: {
  id: string; className: string; selected?: boolean; expanded?: boolean; title: string; onPress: (e: MouseEvent | KeyboardEvent) => void; onDragStart?: (e: DragEvent) => void; children: ReactNode;
}) {
  return (
    <div role="button" data-row={id} className={`row ${className}`} aria-pressed={selected} aria-expanded={expanded} title={title} draggable={!!onDragStart} onDragStart={onDragStart}
      onClick={onPress} onKeyDown={e => { if (e.key === "Enter" && !e.repeat && !e.defaultPrevented) onPress(e); }}>{children}</div>
  );
}
