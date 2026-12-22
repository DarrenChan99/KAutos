import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { neighbours } from "../model/deps";
import { findStep } from "../model/project";
import { trips } from "../model/trips";
import type { Project, Step } from "../model/types";
import type { SimResult } from "../sim/simulate";
import { tripColor } from "./fieldGeom";
import { Icon } from "./Icon";
import type { Sel } from "./session";
import { endT, nextStart, stepStarts, stopT, timelineBlocks } from "./blocks";
import { Button, Key } from "./ui";
import { END_MS, TICK_MS, useSession } from "./useSession";

const BEAT_MS = 700; // between the runs of Play all, to see how each one ended
const pct = (ms: number, of = END_MS) => `${(ms / of) * 100}%`;
const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function Timeline() {
  const { project, sim, sel, select, t, setT, playing, played, togglePlay, tour, tool, placing } = useSession(), empty = project.steps.length === 0;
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
        <Button className="primary lg play" disabled={end === 0 || placing} onClick={togglePlay}><Icon name={playing ? "pause" : "play"} />{playing ? "Pause" : "Play"}</Button>
        <Button className="ghost lg icon" aria-label="Previous step" title="Previous step" onClick={() => jump(-1)}><Icon name="back" /></Button>
        <Button className="ghost lg icon" aria-label="Next step" title="Next step" onClick={() => jump(1)}><Icon name="fwd" /></Button>
        <div className="clock"><span className="big">{sec(ended ? end : t)}</span><span className="num muted">of {sec(end)}</span></div>
        <span className="spacer" />
        <span className="keys">
          {tool === "draw" ? <><span>Click <span className="sec">add point</span></span><span><Key>Shift</Key>no snap</span><span><Key>⌫</Key>undo point</span><span><Key>↵</Key>finish</span><span><Key>esc</Key>cancel</span></>
            : <><span><Key>Space</Key>play</span><span><Key>←</Key><Key>→</Key>step</span></>}
        </span>
      </div>
      <div className={empty ? "track empty" : "track"} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={e => { if (!e.currentTarget.hasPointerCapture(e.pointerId)) onUp(); }} onPointerCancel={onUp}>
        <Lane project={project} sim={sim} sel={sel} select={select} />
        {!empty && <div className="playhead" style={{ left: pct(t) }} />}
      </div>
    </div>
  );
}

/** Everything but the playhead, so playing doesn't redraw it. */
const Lane = memo(function Lane({ project, sim, sel, select }: { project: Project; sim: SimResult; sel: Sel; select: (s: Sel) => void }) {
  const tm = useMemo(() => trips(project), [project]);
  const blocks = useMemo(() => timelineBlocks(project, sim, tm), [project, sim, tm]);
  const selId = sel.kind === "step" || sel.kind === "waypoint" ? sel.id : null;
  const selTrip = selId === null ? null : tm.get(selId) ?? null;
  const park = sim.forceParkT;
  return (
    <>
      <div className="ruler">
        {Array.from({ length: END_MS / 1000 + 1 }, (_, s) => (
          <div key={s} className={s % 5 ? "tk" : "tk maj"} style={{ left: pct(s * 1000) }}>
            {s % 5 === 0 && Math.abs(s * 1000 - park) > 1300 && <span className="lab">{s}</span>}
          </div>
        ))}
        <div className="tk park" style={{ left: pct(park) }} title={`Force park at ${sec(park)}`}><span className="lab">Park</span></div>
      </div>
      <div className="lane">
        {project.steps.length === 0 && "Steps you add play here, 30 s in all"}
        {blocks.map(k => {
          const on = k.trip === null ? selId !== null && k.stepIds.includes(selId) : k.trip === selTrip;
          const len = k.b - k.a || 1, [name, what] = k.label.split(" · ");
          return (
            <button key={k.stepIds[0]} type="button" className={on ? "blk sel" : "blk"} aria-pressed={on} title={k.label} onClick={() => select({ kind: "step", id: k.stepIds[0]! })}
              style={{ "--c": tripColor(project, k.trip), left: `calc(${pct(k.a)} + 1px)`, width: `max(3px, ${pct(k.b - k.a)} - 2px)` } as CSSProperties}>
              {k.ticks.map((at, i) => <span key={i} className="tick" style={{ left: pct(at - k.a, len) }} />)}
              {k.hit && <span className="hit" style={{ right: pct(k.b - k.hit[1], len), width: pct(k.hit[1] - k.hit[0], len) }} />}
              <span className="name">
                {k.trip === null ? <span className="own">{name}</span> : <><span><span className="word">Trip </span>{k.trip}</span><span>&nbsp;· {what}</span></>}
              </span>
            </button>
          );
        })}
        {selId !== null && <Joins project={project} sim={sim} id={selId} />}
      </div>
      {sim.events.filter(e => e.type === "tip").map((e, i) => <div key={i} className="tip" style={{ left: pct(e.t) }}>Cell {e.cell} tips</div>)}
    </>
  );
});

/** The selected step as a bar in the lane, with thin lines from what it waits for and to what waits for it. */
function Joins({ project, sim, id }: { project: Project; sim: SimResult; id: string }) {
  const hit = findStep(project, id), spanOf = (of: string) => { const s = sim.spans.get(of); return s && !s.disabled ? { a: s.start, b: s.end ?? sim.forceParkT } : null; };
  const own = spanOf(id);
  if (!hit || !own) return null;
  const { waits, starts } = neighbours(hit.list, id), base = 36, x = (ms: number) => pct(ms);
  const join = (to: Step[], at: number) => to.flatMap(s => spanOf(s.id) ?? []).map(({ a, b }, i) => {
    const y = base - 4 * (i % 3); // at most three deep, clear of the names
    return (
      <g key={i}>
        <line x1={x(Math.min(a, at))} x2={x(Math.max(b, at))} y1={y} y2={y} />
        {[a, b].map((t, end) => <line key={end} x1={x(t)} x2={x(t)} y1={y - 2} y2={y + 2} />)}
        {y !== base && <line x1={x(at)} x2={x(at)} y1={y} y2={base} />}
      </g>
    );
  });
  return (
    <svg className="joins" aria-hidden="true">
      {join(waits, own.a)}{join(starts, own.b)}
      <line className="own" x1={x(own.a)} x2={x(own.b)} y1={base} y2={base} />
    </svg>
  );
}
