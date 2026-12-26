import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import type { Project } from "../model/types";
import type { SimResult } from "../sim/simulate";
import { tripColor } from "./fieldGeom";
import { Icon } from "./Icon";
import { endT, nextStart, stepStarts, stopT, timelineBlocks } from "./blocks";
import { Button } from "./ui";
import { END_MS, TICK_MS, useSession } from "./useSession";

const BEAT_MS = 700; // between the runs of Play all, to see how each one ended
const pct = (ms: number, of = END_MS) => `${(ms / of) * 100}%`;
const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function Timeline() {
  const { project, sim, sel, editor, tm, trip, showTrip, t, setT, playing, played, togglePlay, tour, placing } = useSession(), empty = project.steps.length === 0;
  const [scrubbing, setScrubbing] = useState(false);
  const press = useRef<{ x: number; dragged: boolean } | null>(null);
  const end = endT(sim), stop = useMemo(() => stopT(sim), [sim]);
  // Where playing stopped by itself. The clock then gives the auto's end, not the moment the last ball had settled.
  const [ended, setEnded] = useState<{ t: number; sim: SimResult } | null>(null);
  if (ended && (ended.t !== t || ended.sim !== sim)) setEnded(null);

  // The loop adds to whatever time is showing, so a scrub, a jump or an arrow key just moves where it carries on from.
  const now = useRef({ t, setT, played });
  useEffect(() => { now.current = { t, setT, played }; });
  const running = playing && !scrubbing, beat = tour && tour.at + 1 < tour.list.length ? BEAT_MS : 0;
  useEffect(() => {
    if (!running) return;
    let last: number | null = null, stayed = 0, id = requestAnimationFrame(function tick(at) {
      const { t, setT, played } = now.current, dt = last === null ? 0 : Math.min(100, at - last), next = t + dt; // a hidden tab gets no frames: resume, don't leap
      last = at;
      if (next < stop) { setT(next); id = requestAnimationFrame(tick); return; }
      if (t < stop) { setT(stop); setEnded({ t: stop, sim }); }
      stayed += dt;
      if (stayed < beat) id = requestAnimationFrame(tick); else played();
    });
    return () => cancelAnimationFrame(id);
  }, [running, stop, sim, beat]);

  const jump = (dir: 1 | -1) => {
    const from = dir < 0 && playing ? t - 500 : t; // or a playing robot leaves a start faster than you can press again
    setT(nextStart([...stepStarts(project, sim), stop], from, dir));
  };

  /** A click on a trip has moved the time to where it was pressed; from the keyboard it goes to the trip's start. */
  const latest = useRef({ t, showTrip, own: editor ? trip : undefined }); // own: the trip whose step is being edited, which stays open
  useEffect(() => { latest.current = { t, showTrip, own: editor ? trip : undefined }; });
  const pick = useCallback((n: number | null, from: number, byKey: boolean) => { const { t, showTrip, own } = latest.current; if (byKey || n !== own) showTrip(n, byKey ? from : t); }, []);

  const scrubTo = (e: PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    setT(Math.round(((e.clientX - r.left) / r.width) * END_MS / TICK_MS) * TICK_MS);
  };
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    press.current = { x: e.clientX, dragged: false };
    setScrubbing(true);
    scrubTo(e);
  };
  const onMove = (e: PointerEvent) => {
    const p = press.current;
    if (!p) return;
    // Captured only once it is a drag: a captured pointer's click goes to the track, and a plain click must reach its block.
    if (!p.dragged && Math.abs(e.clientX - p.x) < 3) return;
    if (!p.dragged) { p.dragged = true; e.currentTarget.setPointerCapture(e.pointerId); }
    scrubTo(e);
  };
  const onUp = () => { press.current = null; setScrubbing(false); };

  return (
    <div className="timeline">
      <div className="transport">
        <Button className={playing ? "play on" : "play"} aria-label={playing ? "Pause" : "Play"} title={`${playing ? "Pause" : "Play"} (Space)`} disabled={end === 0 || placing} onClick={togglePlay}><Icon name="play" size={22} /><Icon name="pause" size={22} /></Button>
        <Button className="ghost icon" aria-label="Previous step" title="Previous step" onClick={() => jump(-1)}><Icon name="back" size={18} /></Button>
        <Button className="ghost icon" aria-label="Next step" title="Next step" onClick={() => jump(1)}><Icon name="fwd" size={18} /></Button>
        <div className="clock"><span className="big">{sec(ended ? end : t)}</span><span className="sec">of {(end / 1000).toFixed(1)}</span></div>
      </div>
      <div className={empty ? "track empty" : "track"} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={e => { if (!e.currentTarget.hasPointerCapture(e.pointerId)) onUp(); }} onPointerCancel={onUp}>
        <Lane project={project} sim={sim} tm={tm} trip={trip} editing={editor && (sel.kind === "step" || sel.kind === "waypoint") ? sel.id : null} onPick={pick} />
        {!empty && <div className="playhead" style={{ left: pct(t) }} />}
      </div>
    </div>
  );
}

/** Everything but the playhead, so playing redraws it only when another trip begins. */
const Lane = memo(function Lane({ project, sim, tm, trip, editing, onPick }: { project: Project; sim: SimResult; tm: Map<string, number | null>; trip: number | null; editing: string | null; onPick: (trip: number | null, from: number, byKey: boolean) => void }) {
  const blocks = useMemo(() => timelineBlocks(project, sim, tm), [project, sim, tm]);
  const park = sim.forceParkT, span = editing === null ? undefined : sim.spans.get(editing);
  return (
    <>
      <div className="ruler">
        {[0, 10, 20, 30].filter(s => Math.abs(s * 1000 - park) > 1300).map(s => <span key={s} style={{ left: pct(s * 1000) }}>{s}</span>)}
        <span style={{ left: pct(park) }} title={`Force park at ${sec(park)}`}>Park</span>
      </div>
      <div className="lane">
        {project.steps.length === 0 && "Steps you add play here, 30 s in all"}
        {blocks.map(k => {
          const on = k.trip === trip, len = k.b - k.a || 1, [name] = k.label.split(" · ");
          return (
            <button key={k.stepIds[0]} type="button" className={on ? "blk on" : "blk"} aria-pressed={on} title={k.label} onClick={e => onPick(k.trip, k.a, e.detail === 0)}
              style={{ "--c": tripColor(project, k.trip), left: `calc(${pct(k.a)} + 1.5px)`, width: `max(3px, ${pct(k.b - k.a)} - 3px)` } as CSSProperties}>
              {k.hit && <span className="hit" title="Something here is cut off or times out" style={{ right: pct(k.b - k.hit[1], len), width: pct(k.hit[1] - k.hit[0], len) }} />}
              <span className="name">{k.trip === null ? name : <><span className="word">Trip </span>{k.trip}</>}</span>
            </button>
          );
        })}
        {span && !span.disabled && <span className="own" style={{ left: `calc(${pct(span.start)} + 1.5px)`, width: `max(3px, ${pct((span.end ?? sim.forceParkT) - span.start)} - 3px)` }} />}
        {project.steps.length > 0 && <span className="park" style={{ left: pct(park) }} />}
      </div>
      {sim.events.filter(e => e.type === "tip").map((e, i) => <div key={i} className="tip" style={{ left: pct(e.t) }}>{e.cell} tips</div>)}
    </>
  );
});
