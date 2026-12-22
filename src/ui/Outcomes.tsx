import { useMemo } from "react";
import { isBranch, walk } from "../model/project";
import type { Branching, Project } from "../model/types";
import { LIMIT, sameCause, type Cause, type Outcome } from "../sim/outcomes";
import { endT } from "./blocks";
import { against } from "./branch";
import { fmtS } from "./format";
import { Icon } from "./Icon";
import { causeText, plural } from "../sim/words";
import { outcomeTitle, sideName } from "./labels";
import { Button } from "./ui";
import { useSession } from "./useSession";

/** Every way the auto can go. Pressing one runs it everywhere. */
export function Outcomes() {
  const { outcomes, fresh, failed, retry, shown, startTest, playAll } = useSession();
  const list = outcomes?.list ?? [], alone = list.length === 1 && list[0]!.picks.length === 0;
  // Kept as one element, so playing doesn't redraw it. The names are from the auto these were worked out for.
  const rows = useMemo(() => outcomes?.list.map(o => <Row key={o.key} project={outcomes.auto} o={o} shown={shown} onShow={startTest} />), [outcomes, shown]);
  return (
    <>
      <div className={fresh ? "outcomes" : "outcomes stale"} role="group" aria-label="Outcomes" aria-busy={!fresh && !failed}>
        {rows}
        {alone && <p className="empty-note">This auto has no branches, so there is only one way it can go. Add a branch on the HIVE to see what a missed shot changes.</p>}
        {list.length >= LIMIT && <p className="empty-note">Showing the first {LIMIT}. There may be more.</p>}
      </div>
      <div className="addbar">
        {failed ? <Button className="lg" onClick={retry}>Try again</Button>
          : <Button className="lg" disabled={!fresh || list.length < 2} onClick={playAll}><Icon name="play" />Play all</Button>}
        <div className="hint" role="status">{failed ? "Couldn't work out the outcomes" : !fresh ? "Updating…" : list.length < 2 ? "Nothing else to play" : `Plays all ${list.length}, one after another`}</div>
      </div>
    </>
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

/** Over the field while something other than the plan is on show, or Play all is running. */
export function TestBar() {
  const { project, test, tour, startTest } = useSession();
  if (!test && !tour) return null;
  const what = tour ? outcomeTitle(project, tour.list[tour.at]!) : causeText(project, test!);
  return (
    <div className="testbar" role="status">
      <span className="t" title={what}><b>{tour ? `Playing ${tour.at + 1} of ${tour.list.length}:` : "Testing:"}</b> {what}</span>
      <Button className="ghost" onClick={() => startTest(null)}>{tour ? "Stop" : "Back to the plan"}</Button>
    </div>
  );
}
