import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { isBranch, walk } from "../model/project";
import type { Branching, Project } from "../model/types";
import { LIMIT, routesOf, sameCause, type Cause, type Outcome } from "../sim/outcomes";
import { endT } from "./blocks";
import { against } from "./branch";
import { fmtS } from "./format";
import { Icon } from "./Icon";
import { causeText, plural } from "../sim/words";
import { TIP_POINTS } from "../sim/world";
import { outcomeTitle, routeName, routeWhy, sideName } from "./labels";
import { Button, Popover, useEsc } from "./ui";
import { useSession } from "./useSession";

/** Over the steps: the branch that runs, or what is being tested when that is none of them. Only for an auto that can go more than one way. */
export function BranchBar() {
  const { outcomes, shown, test, tour } = useSession();
  const routes = useMemo(() => outcomes ? routesOf(outcomes.auto, outcomes.list) : [], [outcomes]);
  const at = routes.findIndex(r => shown !== null && sameCause(shown, r.cause));
  if (tour || (test && at < 0)) return <TestBar />;
  return outcomes && routes.length > 1 ? <RoutePicker auto={outcomes.auto} routes={routes} at={at} /> : null;
}

/** Picks the branch to run, by the Cells it shoots at and why it goes that way. */
function RoutePicker({ auto, routes, at }: { auto: Project; routes: Outcome[]; at: number }) {
  const { playRoute } = useSession(), [open, setOpen] = useState(false), button = useRef<HTMLButtonElement>(null);
  const ways = useMemo(() => routes.map(r => ({ key: r.key, cause: r.cause, name: routeName(auto, r, routes), why: routeWhy(auto, r, routes), full: causeText(auto, r.cause), tips: plural(r.sim.score.tips / TIP_POINTS, "tip"),
    cells: r.sim.events.flatMap(e => e.type === "shot" ? e.cell! : []) })), [auto, routes]);
  const way = ways[at], close = () => setOpen(false);
  const say = (w: (typeof ways)[number]) => <><span className="seq" aria-hidden="true">{w.cells.length ? w.cells.map((c, i) => <i key={i}>{c}</i>) : "No shots"}</span><span className="why-way">{w.why}</span><span className="tips">{w.tips}</span></>;
  return (
    <div className="branch-at">
      <button ref={button} type="button" className={open ? "branch open" : "branch"} aria-haspopup="listbox" aria-expanded={open} aria-label={`Branch to run: ${way ? `${way.name}, ${way.why}, ${way.tips}` : "the sides you chose"}`} title={way?.full}
        onClick={e => { e.currentTarget.focus(); /* Safari doesn't */ setOpen(!open); }}>
        <span className="sec">Branch</span>{way ? say(way) : <span className="why-way">The sides you chose</span>}<Icon name="chev" />
      </button>
      {open && <RouteMenu button={button} at={at} onClose={close} ways={ways.map(w => ({ key: w.key, label: `${w.name}, ${w.why}, ${w.tips}`, full: w.full, node: say(w) }))}
        onPick={i => { close(); button.current?.blur(); /* so Space plays */ playRoute(ways[i]!.cause); }} />}
    </div>
  );
}

function RouteMenu({ button, ways, at, onPick, onClose }: { button: React.RefObject<HTMLButtonElement | null>; ways: { key: string; label: string; full: string; node: React.ReactNode }[]; at: number; onPick: (i: number) => void; onClose: () => void }) {
  const [on, setOn] = useState(Math.max(0, at)), list = useRef<HTMLDivElement | null>(null);
  const go = (i: number) => { setOn(i); list.current!.querySelectorAll("[role=option]")[i]?.scrollIntoView({ block: "nearest" }); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Tab") return onClose();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") go((on + (e.key === "ArrowDown" ? 1 : ways.length - 1)) % ways.length);
    else if (e.key === "Home" || e.key === "End") go(e.key === "Home" ? 0 : ways.length - 1);
    else if (e.key === "Enter" || e.key === " ") { if (!e.repeat) onPick(on); }
    else return;
    e.preventDefault();
  };
  return (
    <Popover onClose={onClose} anchor={button} className="routes">
      <div ref={el => { if (el && !list.current) el.focus(); list.current = el; }} className="items" role="listbox" tabIndex={-1} aria-label="Branches" aria-activedescendant={`way-${on}`} onKeyDown={onKeyDown}>
        <span className="light" aria-hidden="true" style={{ transform: `translateY(${on * 100}%)` }} />
        {ways.map((w, i) => (
          <div key={w.key} id={`way-${i}`} role="option" aria-selected={i === at} aria-label={w.label} title={w.full} className={i === on ? "way on" : "way"} style={{ animationDelay: `${i * 22}ms` }} onPointerMove={() => setOn(i)} onClick={() => onPick(i)}>
            <span className="ck">{i === at && <Icon name="check" size={18} />}</span>{w.node}
          </div>
        ))}
      </div>
    </Popover>
  );
}

/** Every way the auto can go. Pressing one runs it everywhere. */
export function Outcomes() {
  const { outcomes, fresh, failed, retry, shown, startTest, playAll, setTab } = useSession(), close = () => setTab("steps");
  useEsc(close);
  const list = outcomes?.list ?? [], alone = list.length === 1 && list[0]!.picks.length === 0;
  // Kept as one element, so playing doesn't redraw it. The names are from the auto these were worked out for.
  const rows = useMemo(() => outcomes?.list.map(o => <Row key={o.key} project={outcomes.auto} o={o} shown={shown} onShow={startTest} />), [outcomes, shown]);
  return (
    <section className="card front panel" aria-label="Outcomes">
      <header><h2>Outcomes</h2><span className="sec">{outcomes && list.length}</span><Button className="ghost icon" aria-label="Close outcomes" title="Close (Esc)" onClick={close}><Icon name="x" size={18} /></Button></header>
      <div className={fresh ? "outcomes" : "outcomes stale"} role="group" aria-label="Outcomes" aria-busy={!fresh && !failed}>
        {rows}
        {alone && <p className="empty-note">This auto has no branches, so there is only one way it can go. Add a branch on the HIVE to see what a missed shot changes.</p>}
        {list.length >= LIMIT && <p className="empty-note">Showing the first {LIMIT}. There may be more.</p>}
      </div>
      <footer>
        <div className="hint" role="status">{failed ? "Couldn't work out the outcomes" : !fresh ? "Updating…" : list.length < 2 ? "Nothing else to play" : `Plays all ${list.length}, one after another`}</div>
        {failed ? <Button className="lg" onClick={retry}>Try again</Button>
          : <Button className="lg" disabled={!fresh || list.length < 2} onClick={playAll}><Icon name="play" />Play all</Button>}
      </footer>
    </section>
  );
}

function Row({ project, o, shown, onShow }: { project: Project; o: Outcome; shown: Cause[] | null; onShow: (cause: Cause[]) => void }) {
  const is = (cause: Cause[]) => shown !== null && sameCause(shown, cause), main = is(o.cause), on = main || o.also.some(is);
  const steps = new Map<string, Branching>();
  walk(project.steps, s => { if (isBranch(s)) steps.set(s.id, s); });
  const assumed = o.cause.some(c => c.kind === "assumed"), cut = o.sim.mainDoneT === null;
  return (
    <div className={on ? "outcome on" : "outcome"}>
      <button type="button" className="main" aria-pressed={main} onClick={() => onShow(o.cause)}>
        <span className="what">{outcomeTitle(project, o)}</span>
        {o.picks.map(({ stepId, side }) => {
          const s = steps.get(stepId)!, really = against(project, o.sim, s);
          return <span key={stepId} className="took"><span className="name">{s.name}</span><span>{sideName(s, side)}</span>{really && <span className="bad-ink">but {really}</span>}</span>;
        })}
        <span className="sum">{cut ? "Cut off" : "Ends"} at {fmtS(endT(o.sim))} · {plural(o.sim.score.total, "point")}</span>
      </button>
      {o.also.length > 0 && (on ? (
        <div className="also">
          <span>Also goes this way if</span>
          {o.also.map((c, i) => <button key={i} type="button" className={is(c) ? "on" : ""} aria-pressed={is(c)} onClick={() => onShow(c)}>{causeText(project, c)}</button>)}
        </div>
      ) : <span className="more-ways">{plural(o.also.length, "other cause")}</span>)}
      {on && assumed && <span className="more-ways">Nothing in this auto was found to cause this, so it is assumed.</span>}
    </div>
  );
}

/** While something other than the plan or a branch is on show, or Play all is running. */
function TestBar() {
  const { project, test, tour, startTest } = useSession();
  if (!test && !tour) return null;
  const what = tour ? outcomeTitle(project, tour.list[tour.at]!) : causeText(project, test!);
  return (
    <div className="testbar" role="status">
      <span className="t" title={what}><span className="sec">{tour ? `Playing ${tour.at + 1} of ${tour.list.length}` : "Testing"}</span>{what}</span>
      <Button onClick={() => startTest(null)}>{tour ? "Stop" : "Back to the plan"}</Button>
    </div>
  );
}
