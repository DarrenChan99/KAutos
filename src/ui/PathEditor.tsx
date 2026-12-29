import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { samePose } from "../export/fmt";
import { distPointSeg, toDeg, toRad, type Vec } from "../field/geom";
import { findStep, MAX_BENDS, moved, posesOf, setPoints, shapePoint } from "../model/project";
import type { Pose, Step, Waypoint } from "../model/types";
import { isShaped, planPath } from "../sim/pursuit";
import { startPose } from "./branch";
import { useFieldSpace } from "./Field";
import { polyD, rounded, TILES } from "./fieldGeom";
import { fmtMm, fmtNum } from "./format";
import { Robot } from "./Robot";
import { insertIndex, placeAt, poseLabel, snapHeading, type Guide } from "./snap";
import { useSession } from "./useSession";

type Drive = Extract<Step, { kind: "drive" }>;

// On screen, in px.
const NODE = 9, KNOB = 5, STICK = 54;
const HIT = 24;        // across a node or the heading knob, and a path's width
const SLOP = 3;        // a press that moves less is a click
const LOOSE_SLOP = 12; // the same on a path and while drawing: a quick click often ends on the move, and nothing there can be dragged
const CHIP = { width: 400, room: { x: 420, y: 64 } }; // wide enough for the longest pose name

const TICK = 26, TICK_GAP = 200; // a heading on the path: its length in px, and how far apart they are in mm

const client = (e: PointerEvent | MouseEvent): Vec => ({ x: e.clientX, y: e.clientY });
const dist = (a: Vec, b: Vec) => Math.hypot(b.x - a.x, b.y - a.y);

/** The pointer in client px. `free`: Shift is held, so nothing snaps. `left`, `below`: which side of it a chip fits on. */
interface At extends Vec { free: boolean; left: boolean; below: boolean }
const at = (e: PointerEvent | MouseEvent): At => {
  const r = e.currentTarget.closest(".field")!.getBoundingClientRect();
  return { ...client(e), free: e.shiftKey, left: e.clientX > r.right - CHIP.room.x, below: e.clientY < r.top + CHIP.room.y };
};

/** Picks steps by their path, and draws and edits the selected drive. A child of `Field`. */
export function PathEditor() {
  const { project, sim, sel, tool, select, apply } = useSession();
  const { s, toField } = useFieldSpace(), { size } = project.field;
  const lines = useMemo(() => [...sim.trails].filter(([id]) => id !== "forcePark").map(([id, pts]) => ({ id, d: polyD(pts) })), [sim]);
  const pressed = useRef<Vec | null>(null), armed = useRef<string | null>(null); // armed: the path that was selected before the first click of a double-click

  const id = sel.kind === "step" || sel.kind === "waypoint" ? sel.id : null;
  const step = id === null ? undefined : findStep(project, id)?.step, drive = step?.kind === "drive" ? step : null;
  const start = drive ? startPose(project, sim, drive.id) : project.start;
  const legs = useMemo(() => drive?.params.follower === "followPath" ? planPath(start, drive.params.waypoints) : null, [drive, start.x, start.y, start.deg]);
  const plan = drive && (legs && drive.params.waypoints.some(isShaped) ? polyD([start, ...legs.flat()]) : rounded([start, ...drive.params.waypoints]));

  // The selected drive can be edited even if the run never got to it, so it may have no trail.
  const own = [lines.find(l => l.id === id)?.d, plan].filter(Boolean).join(" ");
  const hits = [...lines.filter(l => l.id !== id), ...(id !== null && own ? [{ id, d: own }] : [])];
  const onClick = (e: MouseEvent, on: string) => {
    const still = pressed.current !== null && dist(pressed.current, client(e)) <= LOOSE_SLOP;
    if (e.detail === 1) armed.current = still && on === id ? id : null;
    if (still) select({ kind: "step", id: on });
  };
  const insert = (e: MouseEvent) => {
    if (!drive || armed.current !== drive.id) return;
    const { waypoints } = drive.params, p = toField(client(e));
    const off = waypoints.map((w, i) => { const from = waypoints[i - 1] ?? start, on = w.curve && legs ? [from, ...legs[i]!] : [from, w]; return Math.min(...on.slice(1).map((b, k) => distPointSeg(p, on[k]!, b))); });
    const index = off.indexOf(Math.min(...off)), to = waypoints[index];
    if (!to) return;
    const { w } = placeAt(p, { poses: [], prev: null, seam: size, size }, false, to.deg); // turns as it did before
    if (to.curve) { // a curve gets one more bend
      const bends = to.bends ?? [], from = waypoints[index - 1] ?? start;
      if (bends.length < MAX_BENDS) apply(q => shapePoint(q, drive.id, index, { bends: bends.toSpliced(insertIndex(from, [...bends, to], p), 0, { x: w.x, y: w.y }) }));
    } else apply(q => setPoints(q, drive.id, was => was.toSpliced(index, 0, moved(to, w))));
    select({ kind: "waypoint", id: drive.id, index });
  };

  return (
    <>
      {tool === "select" && <rect x={-5 * size} y={-5 * size} width={11 * size} height={11 * size} fill="transparent" onClick={() => select({ kind: "none" })} />}
      {tool === "select" && hits.map(l => (
        <path key={l.id} className="pathhit" d={l.d} style={{ strokeWidth: HIT / s }}
          onPointerDown={e => { pressed.current = client(e); }} onClick={e => onClick(e, l.id)} onDoubleClick={insert} />
      ))}
      {drive && <DriveEditor key={drive.id} step={drive} start={start} plan={plan!} legs={legs} />}
    </>
  );
}

/** `turn` is how far the knob's heading is from the pointer's. `wrote`: it has changed the project, not only moved. */
interface Drag { part: "node" | "knob" | "bend"; bend: number; pointer: number; i: number; from: Vec; grab: Vec; turn: number; was: Waypoint; moved: boolean; wrote: boolean }
const bearing = (from: Vec, to: Vec) => toDeg(Math.atan2(to.y - from.y, to.x - from.x));

function DriveEditor({ step, start, plan, legs }: { step: Drive; start: Waypoint; plan: string; legs: Pose[][] | null }) {
  const { project, sel, tool, setTool, select, apply, commit, discard, isLive } = useSession();
  const { s, toField } = useFieldSpace();
  const { waypoints } = step.params, { size } = project.field, drawing = tool === "draw", editing = tool === "select";
  const px = (v: number) => v / s, color = "var(--c)"; // the edited step is in the trip in front
  const poses = useMemo(() => posesOf(project), [project]);
  const change = (fn: (was: Waypoint[]) => Waypoint[]) => apply(p => setPoints(p, step.id, fn), "live");
  /** The way it really faces at a point: a tangent one has no heading of its own. */
  const facing = (w: Waypoint, i: number): Waypoint => isTangent(w) ? { ...w, deg: +(legs?.[i]?.at(-1)?.deg ?? w.deg).toFixed(1) } : w;
  const before = (i: number): Waypoint => waypoints[i - 1] ? facing(waypoints[i - 1]!, i - 1) : { x: start.x, y: start.y, deg: +start.deg.toFixed(1) };
  const place = (p: Vec, i: number, deg: number, free: boolean) => placeAt(p, { poses, prev: before(i), seam: size / TILES, size }, !free, deg);

  const [pointer, setPointer] = useState<At | null>(null); // over the field while drawing, or dragging
  const [held, setHeld] = useState<Pick<Drag, "part" | "i" | "bend"> | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const drag = useRef<Drag | null>(null), pressed = useRef<Vec | null>(null), tapped = useRef<{ i: number; bend: number } | null>(null), root = useRef<SVGGElement>(null);

  // ---- dragging a node, or the knob that turns it
  const onDown = (part: Drag["part"], pick: (p: Vec) => number, bend = -1) => (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (drag.current && drag.current.pointer !== e.pointerId) return; // one at a time
    finish(); // the same pointer pressing again: its release was lost
    const p = toField(client(e)), i = pick(p), was = waypoints[i], held = part === "bend" ? was?.bends?.[bend] : was;
    if (!was || !held) return;
    tapped.current = part === "bend" ? { i, bend } : null;
    root.current!.setPointerCapture(e.pointerId); // not what was pressed: the knob goes when the tool changes
    drag.current = { part, bend, pointer: e.pointerId, i, from: client(e), grab: { x: held.x - p.x, y: held.y - p.y }, turn: was.deg - bearing(was, p), was, moved: false, wrote: false };
    setHeld({ part, i, bend });
  };
  const moveTo = (to: At) => {
    const d = drag.current;
    if (!d) return;
    // Something else, like another finger on Undo, committed or changed the drive: the drag is over.
    if (!editing || (d.wrote ? !isLive() || !waypoints[d.i] : waypoints[d.i] !== d.was)) return letGo();
    if (!d.moved && dist(to, d.from) < SLOP) return;
    d.moved = true;
    setPointer(to);
    const p = toField(to);
    let w: Waypoint;
    if (d.part === "bend") {
      const put = placeAt({ x: p.x + d.grab.x, y: p.y + d.grab.y }, { poses: [], prev: before(d.i), seam: size / TILES, size }, !to.free, 0), at = { x: put.w.x, y: put.w.y };
      setGuides(put.guides);
      const old = waypoints[d.i]!.bends?.[d.bend];
      if (!old || old.x === at.x && old.y === at.y) return;
      d.wrote = true;
      return change(was => was.with(d.i, { ...was[d.i]!, bends: was[d.i]!.bends!.with(d.bend, at) }));
    }
    if (d.part === "node") {
      const put = place({ x: p.x + d.grab.x, y: p.y + d.grab.y }, d.i, d.was.deg, to.free);
      setGuides(put.guides);
      w = put.w;
    } else {
      const { x, y, pose } = d.was, deg = +snapHeading(bearing(d.was, p) + d.turn, !to.free).toFixed(1);
      w = { x, y, deg };
      if (poses.some(q => q.name === pose && samePose(q, w))) w.pose = pose;
    }
    const now = waypoints[d.i]!;
    if (now.x === w.x && now.y === w.y && now.deg === w.deg && now.pose === w.pose) return;
    d.wrote = true;
    change(was => was.with(d.i, moved(d.was, w)));
  };
  const letGo = () => { drag.current = null; setHeld(null); setPointer(null); setGuides([]); };
  const finish = () => {
    if (!drag.current) return;
    if (drag.current.wrote && editing) commit();
    letGo();
  };
  const mine = (fn: (e: PointerEvent, d: Drag) => void) => (e: PointerEvent) => { const d = drag.current; if (d && d.pointer === e.pointerId) fn(e, d); };
  const grip = {
    onPointerMove: mine(e => { if (e.buttons & 1) moveTo(at(e)); else finish(); /* the release was lost */ }),
    onPointerUp: mine((_, d) => { if (d.part !== "knob" && !d.moved && waypoints[d.i]) select({ kind: "waypoint", id: step.id, index: d.i }); }),
    onLostPointerCapture: mine(finish),
    onDoubleClick: () => { // takes a bend away
      const at = tapped.current, bends = at && waypoints[at.i]?.bends;
      tapped.current = null;
      if (at && editing && bends?.[at.bend]) apply(p => shapePoint(p, step.id, at.i, { bends: bends.toSpliced(at.bend, 1) }));
    },
  };

  // Shift counts the moment it goes down or up, and Esc puts back what is being dragged.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Shift" && pointer) {
        const to = { ...pointer, free: e.type === "keydown" };
        if (drawing) setPointer(to); else moveTo(to);
      }
      if (e.key === "Escape" && drag.current) { e.preventDefault(); letGo(); discard(); }
    };
    addEventListener("keydown", onKey, true);
    addEventListener("keyup", onKey, true);
    return () => { removeEventListener("keydown", onKey, true); removeEventListener("keyup", onKey, true); };
  });

  // ---- drawing
  if (!drawing && !held && pointer) setPointer(null);
  const end = waypoints.length, last = before(end);
  const next = drawing && pointer ? place(toField(pointer), end, last.deg, pointer.free) : null;
  const onClick = (e: MouseEvent) => {
    const from = pressed.current, { w } = next ?? place(toField(client(e)), end, last.deg, e.shiftKey); // where the ghost was; touch has none
    if (e.detail > 1 || !from || dist(from, client(e)) > LOOSE_SLOP) return; // the second click of a double-click only finishes
    if (end === 0 || w.x !== last.x || w.y !== last.y) change(was => [...was, w]);
  };

  const chosen = sel.kind === "waypoint" ? sel.index : null, turned = held?.i ?? chosen ?? end - 1;
  const bend = held?.part === "bend" && pointer ? waypoints[held.i]?.bends?.[held.bend] : undefined;
  const live = next?.w ?? ((held && !bend && pointer && waypoints[held.i] && facing(waypoints[held.i]!, held.i)) || null); // what the pointer is placing
  const knob = next?.w ?? (editing && waypoints[turned] && !isTangent(waypoints[turned]!) ? waypoints[turned] : undefined);
  const lead = live?.pose && <>{poseLabel(live.pose)} </>;
  const shownGuides = next?.guides ?? guides;

  return (
    <g ref={root} className={held ? "held" : undefined} data-overlay={held ? "" : undefined /* a drag owns the keys */} {...grip}>
      <g pointerEvents="none" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {shownGuides.map(g => <line key={g.axis} {...(g.axis === "x" ? { x1: g.at, x2: g.at, y1: 0, y2: size } : { x1: 0, x2: size, y1: g.at, y2: g.at })} style={{ stroke: "var(--text)", strokeWidth: px(1) }} />)}
        <path d={plan} style={{ stroke: color, strokeOpacity: 0.5, strokeWidth: px(1) }} />
        {legs && <path d={ticks(legs.flat(), px(TICK))} style={{ stroke: "var(--text)", strokeOpacity: 0.5, strokeWidth: px(1.25) }} />}
        {waypoints.map((w, i) => w.curve === "bezier" && w.bends?.length ? <path key={i} d={polyD([before(i), ...w.bends, w])} strokeDasharray={`${px(3)} ${px(5)}`} style={{ stroke: "var(--text)", strokeOpacity: 0.45, strokeWidth: px(1.25) }} /> : null)}
        {next && <>
          <line x1={last.x} y1={last.y} x2={next.w.x} y2={next.w.y} style={{ stroke: color, strokeOpacity: 0.1, strokeWidth: project.robot.width }} />
          <line x1={last.x} y1={last.y} x2={next.w.x} y2={next.w.y} strokeDasharray={`${px(6)} ${px(5)}`} style={{ stroke: color, strokeWidth: px(2) }} />
        </>}
        {live && <g style={{ color }}><Robot ghost {...live} size={project.robot} s={s} /></g>}
        {live?.pose && <circle cx={live.x} cy={live.y} r={px(14)} style={{ stroke: "var(--text)", strokeWidth: px(1.5) }} />}
        {knob && <Stick {...knob} px={px} />}
      </g>
      <g className="nodes" pointerEvents={editing ? undefined : "none"}
        onPointerDown={onDown("node", p => waypoints.reduce((best, w, i) => dist(w, p) < dist(waypoints[best]!, p) ? i : best, 0))}>
        {waypoints.map((w, i) => (
          <g key={i} className={i === chosen || i === held?.i ? "node on" : "node"} style={{ color }}>
            <circle cx={w.x} cy={w.y} r={px(HIT / 2)} fill="transparent" />
            <circle className="halo" cx={w.x} cy={w.y} r={px(13)} style={{ strokeWidth: px(1.25) }} />
            <circle className="pip" cx={w.x} cy={w.y} r={px(NODE / 2 + 1)} style={{ strokeWidth: px(2) }} />
          </g>
        ))}
        {next && <g className="node on" style={{ color }}><circle className="pip" cx={next.w.x} cy={next.w.y} r={px(NODE / 2 + 1)} style={{ strokeWidth: px(2) }} /></g>}
      </g>
      {editing && waypoints.map((w, i) => w.curve && w.bends?.map((b, j) => (
        <g key={`${i} ${j}`} className="node" style={{ color }} onPointerDown={onDown("bend", () => i, j)}>
          <title>{w.curve === "bezier" ? "Control point" : "Through point"}: drag to move, double-click to remove</title>
          <circle cx={b.x} cy={b.y} r={px(HIT / 2)} fill="transparent" />
          <circle cx={b.x} cy={b.y} r={px(NODE / 2)} style={{ fill: "var(--field-solid)", stroke: "var(--text)", strokeWidth: px(1.5) }} />
        </g>
      )))}
      {editing && knob && <circle className="knob" {...tip(knob, px(STICK))} r={px(HIT / 2)} fill="transparent" onPointerDown={onDown("knob", () => turned)} />}
      {live && pointer && (
        <Chip p={live} s={s} left={pointer.left} below={pointer.below || live.deg < 0}>
          {held?.part === "knob" ? <span className="num">{fmtNum(live.deg, 1)}°</span> : <>
            {next && <span className="num">{Math.round(dist(last, live))} mm</span>}
            {(lead || held) && <span>{lead}<span className="num">{fmtMm(live.x)}, {fmtMm(live.y)}</span></span>}
          </>}
        </Chip>
      )}
      {bend && pointer && <Chip p={bend} s={s} left={pointer.left} below={pointer.below}><span className="num">{fmtMm(bend.x)}, {fmtMm(bend.y)}</span></Chip>}
      {drawing && <rect className="drawpad" x={-5 * size} y={-5 * size} width={11 * size} height={11 * size} fill="transparent"
        onPointerDown={e => { if (e.button === 0) pressed.current = client(e); }}
        onPointerMove={e => setPointer(at(e))} onPointerLeave={() => setPointer(null)} onClick={onClick} onDoubleClick={() => setTool("select")} />}
    </g>
  );
}

const isTangent = (w: Waypoint) => w.heading === "tangent" || w.heading === "reverse";

/** Which way it faces along its path: a short line from the path every so often. */
function ticks(path: Pose[], len: number): string {
  let since = TICK_GAP / 2, out = "";
  path.forEach((p, i) => {
    if (i) since += dist(path[i - 1]!, p);
    if (since < TICK_GAP) return;
    since = 0;
    const { cx, cy } = tip(p, len);
    out += `M${p.x},${p.y}L${cx},${cy}`;
  });
  return out;
}

/** The end of a heading stick, `len` mm out from a pose. */
const tip = ({ x, y, deg }: Waypoint, len: number) => ({ cx: x + Math.cos(toRad(deg)) * len, cy: y + Math.sin(toRad(deg)) * len });

function Stick({ px, ...w }: Waypoint & { px: (v: number) => number }) {
  const from = tip(w, px(14)), to = tip(w, px(STICK - KNOB)), line = { stroke: "var(--text)", strokeWidth: px(1.5) };
  return (
    <>
      <line x1={from.cx} y1={from.cy} x2={to.cx} y2={to.cy} style={line} />
      <circle {...tip(w, px(STICK))} r={px(KNOB)} style={{ ...line, fill: "var(--field-solid)" }} />
    </>
  );
}

function Chip({ p, s, left, below, children }: { p: Vec; s: number; left: boolean; below: boolean; children: ReactNode }) {
  return (
    <foreignObject width={CHIP.width} height={24} pointerEvents="none" transform={`translate(${p.x} ${p.y}) scale(${1 / s})`} x={left ? -CHIP.width - 20 : 20} y={below ? 20 : -44} style={{ textAlign: left ? "right" : "left" }}>
      <span className="chip ink-chip">{children}</span>
    </foreignObject>
  );
}
