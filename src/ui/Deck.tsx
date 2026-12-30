import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from "react";
import { updateStep } from "../model/project";
import type { Step, StepKind } from "../model/types";
import { sideCondition } from "../sim/words";
import { AddStepMenu } from "./AddStepMenu";
import { pickReason, sideLabels } from "./branch";
import { gapId, places, spotOf, type Card, type Item, type Place } from "./cards";
import { Editor } from "./Editor";
import { Icon, type IconName } from "./Icon";
import { depLabel, stepSummary } from "./labels";
import { useLeave } from "./motion";
import { problemsIn, type Problem } from "./problems";
import { moveTo, stepList } from "./tree";
import { Seg } from "./ui";
import { useReel } from "./useReel";
import { useSession } from "./useSession";

const ICON: Record<Exclude<Step["kind"], "pivot" | "arm">, IconName> = {
  drive: "route", shoot: "target", spinUp: "rotate", intake: "intake", flower: "push", wait: "wait", look: "eye", section: "file", pickByHive: "branch", pickBySide: "branch",
};
export const iconOf = (s: Step): IconName => s.kind === "pivot" ? s.params.pos : s.kind === "arm" ? (s.params.pos === "UP" ? "up" : "down") : ICON[s.kind];

const secs = (ms: number | null) => ms === null ? "—" : (ms / 1000).toFixed(1);
const PEEK_WAIT_MS = 350; // a step held over another trip's head brings that trip to the front
const titleOf = (c: Card) => c.trip === null ? (c.ids.length ? "After the last shot" : "Steps") : `Trip ${c.trip}`;

/** The trips as a stack of cards. The one in front lists its steps, and gives its place to the editor of the step that is opened. */
export function Deck() {
  const { project, sim, cards, trip, at, sel, editor, adding, setAdding, addAt, addStep, apply, select, openStep, showTrip, showSide, problems, drop } = useSession();
  const pane = useRef<HTMLDivElement>(null), addButton = useRef<HTMLButtonElement>(null);
  const [h, setH] = useState(0), [settled, setSettled] = useState(0);
  useLayoutEffect(() => {
    const read = () => setH(pane.current!.clientHeight);
    read();
    const seen = new ResizeObserver(read);
    seen.observe(pane.current!);
    return () => seen.disconnect();
  }, []);
  // The pane's own size and the A key change the stack at once; everything else glides.
  useLayoutEffect(() => { void pane.current!.offsetHeight; if (settled !== h) setSettled(h); }, [h, settled]);
  const still = settled !== h || adding !== null;

  const front = Math.max(0, cards.findIndex(c => c.trip === trip)), start = sel.kind === "start";
  const slot = !editor ? -1 : start ? 0 : front + 1; // where the editor's card is in the stack
  const spots = places(cards.length + (editor ? 1 : 0), editor ? slot : front, h, start && !!editor);
  const spotFor = (i: number) => spots[editor && i >= slot ? i + 1 : i]!;

  // ---- focus: one row of the front card is in the tab order; ↑ and ↓ move between rows
  const rowsIn = () => [...pane.current!.querySelectorAll<HTMLElement>(".card.front [data-row]")];
  const hadFocus = useRef(false);
  useLayoutEffect(() => {
    const rows = rowsIn(), here = rows.find(e => e.dataset.row === at) ?? rows[0];
    pane.current!.querySelectorAll<HTMLElement>("[data-row]").forEach(e => { e.tabIndex = e === here ? 0 : -1; });
    if (hadFocus.current && !editor && document.activeElement === document.body) here?.focus({ preventScroll: true }); // its row was deleted, or the editor it was in closed
  }, [cards, trip, at, editor]);
  const onArrow = (e: KeyboardEvent) => {
    const dir = e.altKey ? 0 : e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0; // with alt they move the step
    if (!dir || !(e.target as Element).closest(".steps")) return;
    e.preventDefault();
    const rows = rowsIn(), from = rows.indexOf((e.target as Element).closest(".row")!.querySelector<HTMLElement>("[data-row]") ?? e.target as HTMLElement);
    rows[from + dir]?.focus();
  };

  // ---- moving: the gap nearest the pointer takes the step
  const [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<{ gap: string; ok: boolean } | null>(null);
  const wait = useRef<{ trip: number | null; id: ReturnType<typeof setTimeout> } | null>(null);
  const stopWait = () => { if (wait.current) clearTimeout(wait.current.id); wait.current = null; };
  const endDrag = () => { stopWait(); setDrag(null); setOver(null); };
  const onDragOver = (e: DragEvent) => {
    if (drag === null) return;
    const peek = (e.target as Element).closest<HTMLElement>(".card:not(.front)")?.dataset.trip;
    if (peek !== undefined) {
      const to = peek === "" ? null : Number(peek);
      if (wait.current?.trip !== to || !wait.current) { stopWait(); wait.current = { trip: to, id: setTimeout(() => showTrip(to), PEEK_WAIT_MS) }; }
      return setOver(null);
    }
    stopWait();
    const off = (g: Element) => { const r = g.getBoundingClientRect(); return Math.abs((r.top + r.bottom) / 2 - e.clientY); };
    const gaps = [...pane.current!.querySelectorAll<HTMLElement>(".card.front .gap")];
    if (!gaps.length) return;
    const near = gaps.reduce((a, b) => off(b) < off(a) ? b : a).dataset.gap!;
    const ok = near === over?.gap ? over.ok : moveTo(project, drag, spotOf(near)) !== project;
    if (near !== over?.gap) setOver({ gap: near, ok });
    if (ok) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    if (drag !== null && over?.ok) drop(drag, spotOf(over.gap));
    endDrag();
  };

  // ---- scrolling turns the deck, round and round
  useReel(pane, { n: cards.length, front, h, spots: cards.map((_, i) => spotFor(i)), editor, still, busy: adding !== null || drag !== null, before: start && editor }, i => showTrip(cards[i]!.trip));

  const onGap = adding === "selection" ? gapId(addAt!) : adding?.gap ?? (over?.ok ? over.gap : null);
  // Kept as elements, so playing redraws a card only when the step it points at changes.
  const bodies = useMemo(() => {
    const act: RowActions = {
      open: openStep, add: (spot, gap) => setAdding({ ...spot, gap }), side: showSide,
      fold: s => { select({ kind: "none" }); apply(p => updateStep(p, s.id, q => ({ ...q, collapsed: !s.collapsed }))); },
      drag: (s, e) => { e.dataTransfer.setData("text/plain", s.name); e.dataTransfer.effectAllowed = "move"; setDrag(s.id); },
    };
    return cards.map(c => c.items.map(q => q.type === "gap"
      ? <Gap key={q.id} gap={q} on={q.id === onGap} act={act} />
      : <Row key={q.step.id} row={q} act={act} lifted={q.step.id === drag} about={aboutOf(q)} problems={ownProblems(q, problems)} clash={q.type === "branch" ? pickReason(project, sim, q.step)?.clash ?? null : null} />));
    function aboutOf(q: Exclude<Item, { type: "gap" }>) {
      const { step } = q, deps = step.after.mode === "prev" ? null : depLabel(stepList(project, q), step);
      return [step.name, deps, q.type === "branch" ? `if ${sideCondition(q.step, q.side)}` : stepSummary(step, project)].filter(Boolean).join(" · ");
    }
  }, [cards, onGap, drag, problems, project, sim]);

  const choose = (kind: StepKind) => addStep(kind, addAt!);
  return (
    <div ref={pane} className={`deck${still ? " still" : ""}${drag ? " dragging" : ""}`} style={{ "--front": `${places(cards.length, front, h)[front]!.h}px` } as CSSProperties} role="group" aria-label="Steps" onKeyDown={onArrow}
      onFocus={() => { hadFocus.current = true; }} onBlur={() => { if (document.hasFocus()) setTimeout(() => { if (document.activeElement !== document.body) hadFocus.current = !!pane.current?.contains(document.activeElement); }); }}
      onDragOver={onDragOver} onDrop={onDrop} onDragEnd={endDrag} onDragLeave={e => { if (!pane.current!.contains(e.relatedTarget as Node | null)) { stopWait(); setOver(null); } }}>
      {h > 0 && cards.map((c, i) => (
        <TripCard key={c.trip ?? "after"} card={c} place={spotFor(i)} front={!editor && i === front} at={i === front ? at : null} onShow={() => showTrip(c.trip)}
          add={!editor && i === front ? addButton : null} adding={adding !== null} onAdd={() => setAdding(adding ? null : "selection")}>{bodies[i]}</TripCard>
      ))}
      {h > 0 && editor && <EditorCard key={start ? "start" : "step"} place={spots[slot]!} />}
      {addAt && <AddStepMenu spot={addAt} button={addButton} onChoose={choose} onClose={() => setAdding(null)} />}
    </div>
  );
}

const cardStyle = ({ y, h, inset, z, shown }: Place): CSSProperties => ({ transform: `translateY(${y}px)`, height: h, left: inset, right: inset, zIndex: z, ...(!shown && { opacity: 0, visibility: "hidden" }) });

/** Its head shows while another card is in front of it. */
const TripCard = memo(function TripCard({ card, place, front, at, add, adding, onShow, onAdd, children }: {
  card: Card; place: Place; front: boolean; at: string | null; add: Ref<HTMLButtonElement> | null; adding: boolean; onShow: () => void; onAdd: () => void; children: ReactNode;
}) {
  const title = titleOf(card);
  return (
    <section className={front ? "card front" : `card ${place.peek}`} style={cardStyle(place)} data-trip={card.trip ?? ""} aria-label={[title, card.label].filter(Boolean).join(", ")}>
      <button type="button" className="head" tabIndex={front || !place.shown ? -1 : 0} aria-hidden={front} title={`Show ${title}`} onClick={onShow}><b>{title}</b><span className="sec">{card.label}</span><span className="num">{card.ids.length > 0 && secs(card.start)}</span></button>
      <div className="body" inert={!front}>
        <header><h2>{title}</h2><span className="sec">{card.label}</span>
          <button ref={add} type="button" className="quiet addstep" aria-expanded={adding} title="Add step (A)" onClick={onAdd}><Icon name="plus" />Add step</button>
        </header>
        <Steps at={at} h={place.h}>{children}</Steps>
      </div>
    </section>
  );
}, (a, b) => a.children === b.children && a.card === b.card && a.front === b.front && a.at === b.at && a.adding === b.adding && (Object.keys(a.place) as (keyof Place)[]).every(k => a.place[k] === b.place[k])); // the handlers work on the card's own trip

/** The rows, with a highlight that slides to the one at `at` and stays in sight. `h`: how high its card is going to be, which it may still be growing to. */
function Steps({ at, h, children }: { at: string | null; h: number; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null), light = useRef<HTMLSpanElement>(null), was = useRef<string | null>(null), had = useRef(h);
  useLayoutEffect(() => {
    const list = root.current!, el = light.current!, row = at === null ? null : list.querySelector<HTMLElement>(`[data-row="${CSS.escape(at)}"]`)?.closest<HTMLElement>(".row");
    list.querySelectorAll(".row.now").forEach(e => { if (e !== row) e.classList.remove("now"); });
    row?.classList.add("now");
    el.style.opacity = row ? "1" : "0";
    if (!row) { was.current = null; return; }
    if (was.current === null) el.style.transition = "none"; // nowhere to slide from
    el.style.transform = `translateY(${row.offsetTop}px)`;
    el.style.height = `${row.offsetHeight}px`;
    if (was.current === null) { void el.offsetWidth; el.style.transition = ""; }
    if (was.current !== at || had.current !== h) {
      const top = row.offsetTop - 8, bottom = row.offsetTop + row.offsetHeight + 24, view = h - list.offsetTop;
      const to = top < list.scrollTop ? top : bottom > list.scrollTop + view ? bottom - view : null;
      if (to !== null) list.scrollTo({ top: to, behavior: was.current === null ? "instant" : "smooth" });
    }
    was.current = at;
    had.current = h;
  });
  return <div ref={root} className="steps"><span ref={light} className="light" aria-hidden="true" />{children}</div>;
}

interface RowActions { open: (id: string) => void; add: (spot: Item, gap: string) => void; side: ReturnType<typeof useSession>["showSide"]; fold: (s: Step) => void; drag: (s: Step, e: DragEvent) => void }

/** A row's own; with a folded group's inside it, and with those of the side of a branch that isn't on show. */
const ownProblems = (q: Exclude<Item, { type: "gap" }>, all: Problem[]): Problem[] =>
  q.type === "branch" ? [...all.filter(o => o.stepId === q.step.id), ...problemsIn(all, q.step.branches[q.side === "a" ? "b" : "a"])]
    : q.step.kind === "section" && q.open ? all.filter(o => o.stepId === q.step.id) : problemsIn(all, [q.step]);

/** The space between two rows. */
const Gap = ({ gap, on, act }: { gap: Extract<Item, { type: "gap" }>; on: boolean; act: RowActions }) => (
  <button type="button" data-gap={gap.id} aria-label={`Add a step here${gap.note ? `: ${gap.note}` : ""}`} tabIndex={gap.empty ? 0 : -1} className={`gap${gap.empty ? " empty" : ""}${on ? " on" : ""}${gap.note && !gap.empty ? " noted" : ""}`} onClick={() => act.add(gap, gap.id)}>
    <span className="plus"><Icon name="plus" /></span>{gap.empty ? "Add a step here" : gap.note && <span className="note-at">{gap.note}</span>}
  </button>
);

function Row({ row, act, lifted, about, problems, clash }: { row: Exclude<Item, { type: "gap" }>; act: RowActions; lifted: boolean; about: string; problems: Problem[]; clash: string | null }) {
  const { step, start, indent } = row, group = row.type === "step" && step.kind === "section";
  const onPress = (e: MouseEvent | KeyboardEvent) => { if (group && (e.target as Element).closest(".chev")) act.fold(step); else act.open(step.id); };
  return (
    <>
      <div className={`row${lifted ? " lifted" : ""}`} style={indent ? { paddingLeft: 14 + indent * 22 } : undefined}>
        {/* A div, not a button: Firefox won't drag buttons, and Space should play from here as it does elsewhere. */}
        <div role="button" data-row={step.id} className="press" title={about} draggable onDragStart={e => act.drag(step, e)} onClick={onPress} onKeyDown={e => { if (e.key === "Enter" && !e.repeat && !e.defaultPrevented) onPress(e); }}>
          <Icon name={iconOf(step)} size={20} />
          <span className="name">{row.type !== "branch" ? step.name : row.step.kind === "pickByHive" ? `If Cell ${row.step.params.cell} is` : "If the robot is at"}</span>
          {row.type === "step" && <Dot of={problems} />}
          {group && <span className={row.open ? "chev open" : "chev"} title={row.open ? "Hide its steps" : "Show its steps"}><Icon name="chev" /></span>}
        </div>
        {row.type === "branch" && <Seg label={`Side of ${step.name}`} value={row.side} options={sideLabels(row.step).map((label, i) => ({ value: i ? "b" as const : "a" as const, label }))} onChange={v => act.side(row.step, v)} />}
        {row.type === "branch" && <Dot of={problems} />}
        <span className="num" onClick={() => act.open(step.id)}>{row.type === "step" && secs(start)}</span>
      </div>
      {clash && <p className="why">{clash}</p>}
    </>
  );
}

export const Dot = ({ of }: { of: Problem[] }) => of.length > 0 && <span className={of.some(q => q.severity === "error") ? "warn error" : "warn"} role="img" aria-label={`${of.length} to check`} title={of.map(q => q.title).join("\n")} />;

function EditorCard({ place }: { place: Place }) {
  const ref = useRef<HTMLElement>(null);
  useLeave(ref);
  return <section ref={ref} className="card front editor" style={cardStyle(place)} aria-label="Editor"><Editor /></section>;
}
