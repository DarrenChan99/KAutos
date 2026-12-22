import { Fragment, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { neighbours } from "../model/deps";
import { findStep, updateStep } from "../model/project";
import { trips } from "../model/trips";
import type { Step, StepKind } from "../model/types";
import { AddStepMenu } from "./AddStepMenu";
import { endT } from "./blocks";
import { ghosted, ghostPaths, pickReason, sideLabels } from "./branch";
import { tripColor } from "./fieldGeom";
import { Icon, type IconName } from "./Icon";
import { plural, sideCondition } from "../sim/words";
import { depLabel, sideName, stepSummary } from "./labels";
import { buildRows, fold, landingTrip, moveTo, openKeys, sectionKey, sideAt, stepBefore, stepList, type Row, type Spot, unfold } from "./tree";
import { Outcomes } from "./Outcomes";
import { problemsIn, type Problem } from "./problems";
import { Button, Key, Seg } from "./ui";
import { useSession } from "./useSession";

const ICON: Record<Exclude<Step["kind"], "pivot" | "arm">, IconName> = {
  drive: "route", shoot: "target", intake: "intake", flower: "push", wait: "wait", look: "eye", section: "file", pickByHive: "branch", pickBySide: "branch",
};
const iconOf = (s: Step): IconName => s.kind === "pivot" ? s.params.pos : s.kind === "arm" ? (s.params.pos === "UP" ? "up" : "down") : ICON[s.kind];

const secs = (ms: number | null) => ms === null ? "—" : (ms / 1000).toFixed(1);
const gapId = (at: Spot, inner = false) => JSON.stringify([at.owner, at.branch, at.index, inner]);
const spotOf = (gap: string): Spot => { const [owner, branch, index] = JSON.parse(gap); return { owner, branch, index }; };

export function StepTree() {
  const { project, sim, sel, select, setT, addStep, apply, adding, setAdding, addTarget, addAt, showSide, tab, setTab, outcomes, fresh, problems } = useSession();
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
    list.current!.querySelectorAll<HTMLElement>(".fork .seg > button").forEach(b => { b.tabIndex = b.closest(".fork")!.contains(els[at] ?? null) ? 0 : -1; });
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
    const at = document.activeElement!;
    let i = all.indexOf(at.closest(".fork")?.querySelector<HTMLElement>("[data-row]") ?? at as HTMLElement) + dir;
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
    addStep(kind, addAt!);
    focused.current = true; // the menu's input had it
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

    const drawn = ghosted(project, sim, sel);
    const by = selId === null ? null : findStep(project, selId), { waits, starts } = by ? neighbours(by.list, selId!) : { waits: [], starts: [] };
    /** Says that one of these is waited for by the selected step, or waits for it. */
    const mark = (ids: string[]) => {
      const before = waits.some(s => ids.includes(s.id)), next = starts.some(s => ids.includes(s.id));
      return (before || next) && <span className="mark" title={before ? `${by!.step.name} waits for this` : `Waits for ${by!.step.name}`}>{before ? "before" : "next"}</span>;
    };
    const own = (id: string) => problems.filter(q => q.stepId === id);
    const badge = (list: Problem[]) => list.length > 0 && <span className="prob" title={list.map(q => q.title).join("\n")}>{plural(list.length, "problem")}</span>;
    const node = (row: Row, kids: Row[]): ReactNode => {
      if (row.type === "otherSide") {
        const name = sideName(row.step, row.side), ghosts = drawn.includes(row.step) && ghostPaths(project, sim, row.step.id, row.side).length > 0;
        return (
          <Fragment key={`${row.step.id}:other`}>
            <Item id={`other:${row.step.id}`} className="other" title={`Show the ${name} side`} onPress={() => showSide(row.step, row.side)}>
              <Icon name="ghost" /><span className="lbl"><span className="sec">{name} side, {plural(row.count, "step")}{ghosts && ", as ghosts"}</span></span>{badge(problemsIn(problems, row.step.branches[row.side]))}
            </Item>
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
                <span className="lbl"><b>Trip {row.trip}</b><span className="sec">{row.label}</span></span>{!isOpen && mark(row.stepIds)}{!isOpen && badge(problemsIn(problems, stepList(project, row).filter(s => row.stepIds.includes(s.id))))}<span className="num">{secs(row.start)}</span>
              </Item>
              {isOpen && <div className="in">{gap(row, { inner: true })}{nodes(kids)}</div>}
            </div>
            {!isOpen && gap({ ...row, index: row.index + row.stepIds.length })}
          </Fragment>
        );
      }

      const { step, start } = row, on = step.id === selId;
      const deps = step.after.mode === "prev" ? null : depLabel(stepList(project, row), step);
      const onDragStart = (e: DragEvent) => { e.dataTransfer.setData("text/plain", step.name); e.dataTransfer.effectAllowed = "move"; setDrag(step.id); };
      if (row.type === "branch") {
        const { step, side } = row, [a, b] = sideLabels(step), clash = pickReason(project, sim, step)?.clash, list = own(step.id);
        return (
          <Fragment key={step.id}>
            <div className={`fork${on ? " now" : ""}${list.length ? " probrow" : ""}${step.id === drag ? " lifted" : ""}`}>
              <Item id={step.id} className="" selected={on} title={[step.name, deps, `if ${sideCondition(step, side)}`].filter(Boolean).join(" · ")} onPress={() => pick(step, start)} onDragStart={onDragStart}>
                <Icon name={list.length ? "alert" : "branch"} /><span className="lbl"><span>{step.kind === "pickByHive" ? `If Cell ${step.params.cell} is` : "If robot is"}</span>{badge(list) || mark([step.id]) || (deps && <span className="sec">{deps}</span>)}</span>
              </Item>
              <Seg label={`Side of ${step.name}`} value={side} options={[{ value: "a", label: a }, { value: "b", label: b }]} onChange={v => showSide(step, v)} />
            </div>
            <div className="kids">
              {clash && <p className="why">{clash}</p>}
              {gap({ owner: step.id, branch: side, index: 0 }, { empty: kids.length === 0 })}{nodes(kids)}
            </div>
          </Fragment>
        ); // the gap after a branch comes after its other side
      }
      const about = deps ?? stepSummary(step, project), isOpen = row.open, list = isOpen ? own(step.id) : problemsIn(problems, [step]);
      return (
        <Fragment key={step.id}>
          <Item id={step.id} className={`${on ? "now" : ""}${list.length ? " probrow" : ""}${step.id === drag ? " lifted" : ""}`} selected={on} expanded={step.kind === "section" ? isOpen : undefined} title={`${step.name} · ${about}`}
            onPress={e => {
              const byKey = e.type === "keydown", chevron = (e.target as Element).closest(".chev");
              if (step.kind === "section" && (chevron || (byKey && on))) toggleSection(step, isOpen); else pick(step, start);
            }}
            onDragStart={onDragStart}>
            {step.kind === "section" && <span className="chev"><Icon name="right" /></span>}
            <Icon name={list.length ? "alert" : iconOf(step)} />
            <span className="lbl"><span className="name">{step.name}</span><span className="sec">{about}</span></span>{mark([step.id])}{badge(list)}<span className="num">{secs(start)}</span>
          </Item>
          {isOpen && <div className="kids">{gap({ owner: step.id, branch: null, index: 0 }, { empty: kids.length === 0 })}{nodes(kids)}</div>}
          {gap({ ...row, index: row.index + 1 })}
        </Fragment>
      );
    };
    return <>{gap({ owner: null, branch: null, index: 0 }, { empty: rows.length === 0 })}{nodes(rows)}</>;
  }, [rows, open, project, sim, tm, sel, onGap, drag, problems]);

  const { x, y, deg } = project.start;
  const last = stepBefore(project, addTarget), trip = useMemo(() => landingTrip(project, addTarget), [project, addTarget]);
  const side = sideAt(project, addTarget);
  const hint = side && addTarget.owner === selId ? `Adds to the end of the ${side}`
    : last ? `Adds after "${last.name}"${side ? `, ${side}` : trip ? ` in trip ${trip}` : ""}` : "Adds the first step";

  return (
    <aside className="left">
      <div className="pad">
        <button type="button" className={sel.kind === "start" ? "start on" : "start"} aria-pressed={sel.kind === "start"} onClick={() => select({ kind: "start" })}>
          <Icon name="pin" />
          <span className="t"><span>Start pose</span><span className="num">{Math.round(x)}, {Math.round(y)} · {Math.round(deg)}°</span></span>
          <span className="edit">Edit</span>
        </button>
      </div>
      <div className="h">
        <div className="tabs" role="tablist" aria-label="Steps or outcomes">
          <button type="button" role="tab" aria-selected={tab === "steps"} onClick={() => setTab("steps")}>Steps</button>
          <button type="button" role="tab" aria-selected={tab === "outcomes"} onClick={() => setTab("outcomes")}>Outcomes{outcomes && <span className={fresh ? "num" : "num stale"}>{outcomes.list.length}</span>}</button>
        </div>
        <span className="num">{(endT(sim) / 1000).toFixed(1)} s</span>
      </div>
      {tab === "outcomes" && <Outcomes />}
      <div ref={list} hidden={tab !== "steps"} className={adding ? "steps held" : "steps"} role="group" aria-label="Steps" onKeyDown={onArrow}
        onFocus={e => { focused.current = true; const row = (e.target as HTMLElement).dataset.row; if (row) { cursor.current.row = row; rove(); } }}
        onBlur={() => { focused.current = false; }}
        onDragOver={onDragOver} onDrop={onDrop} onDragEnd={endDrag} onDragLeave={e => { if (!list.current!.contains(e.relatedTarget as Node | null)) setDrop(null); }}>
        {tree}
      </div>
      <div className="addbar" hidden={tab !== "steps"}>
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
