import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { samePose } from "../export/fmt";
import { toDeg, toRad, type Vec } from "../field/geom";
import { findStep, posesOf, setPoints } from "../model/project";
import { trips } from "../model/trips";
import type { Step, Waypoint } from "../model/types";
import { useFieldSpace } from "./Field";
import { polyD, rounded, TILES, tripColor } from "./fieldGeom";
import { fmtMm, fmtNum } from "./format";
import { Robot } from "./Robot";
import { insertIndex, placeAt, poseLabel, snapHeading, type Guide } from "./snap";
import { useSession } from "./useSession";

type Drive = Extract<Step, { kind: "drive" }>;

// On screen, in px.
const NODE = 7, KNOB = 5, STICK = 60;
const HIT = 24;        // across a node or the heading knob, and a path's width
const SLOP = 3;        // a press that moves less is a click
const DRAW_SLOP = 12;  // looser while drawing: a quick click often ends on the move, and nothing there can be dragged
const CHIP_ROOM = { x: 300, y: 64 };

const dist = (a: Vec, b: Vec) => Math.hypot(b.x - a.x, b.y - a.y);

/** The pointer in client px. `free`: Shift is held, so nothing snaps. `left`, `below`: which side of it a chip fits on. */
interface At extends Vec { free: boolean; left: boolean; below: boolean }
const at = (e: PointerEvent | MouseEvent): At => {
  const r = e.currentTarget.closest(".field")!.getBoundingClientRect();
  return { x: e.clientX, y: e.clientY, free: e.shiftKey, left: e.clientX > r.right - CHIP_ROOM.x, below: e.clientY < r.top + CHIP_ROOM.y };
};

/** Picks steps by their path, and draws and edits the selected drive. A child of `Field`. */
export function PathEditor() {
  const { project, sim, sel, tool, select, apply } = useSession();
  const { s, toField } = useFieldSpace();
  const tm = useMemo(() => trips(project), [project]);
  const lines = useMemo(() => [...sim.trails].filter(([id]) => id !== "forcePark").map(([id, pts]) => ({ id, d: polyD(pts) })), [sim]);
  const armed = useRef<string | null>(null); // the path that was selected before the first click of a double-click

  const id = sel.kind === "step" || sel.kind === "waypoint" ? sel.id : null;
  const step = id === null ? undefined : findStep(project, id)?.step, drive = step?.kind === "drive" ? step : null;
  const start = (id !== null && sim.driveStarts.get(id)) || project.start;
  const plan = drive && rounded([start, ...drive.params.waypoints]);

  const insert = (e: MouseEvent) => {
    if (!drive || armed.current !== drive.id) return;
    const { waypoints } = drive.params, p = toField({ x: e.clientX, y: e.clientY }), index = insertIndex(start, waypoints, p);
    const { size } = project.field, to = waypoints[index];
    if (!to) return;
    const { w } = placeAt(p, { poses: [], prev: null, seam: size, size }, false, to.deg); // turns as it did before
    apply(q => setPoints(q, drive.id, was => was.toSpliced(index, 0, w)));
    select({ kind: "waypoint", id: drive.id, index });
  };

  return (
    <>
      {tool === "select" && [...lines.filter(l => l.id !== id), ...lines.filter(l => l.id === id)].map(l => (
        <path key={l.id} className="pathhit" d={l.id === id && plan ? `${l.d} ${plan}` : l.d} style={{ strokeWidth: HIT / s }}
          onClick={e => { if (e.detail === 1) armed.current = l.id === id ? id : null; select({ kind: "step", id: l.id }); }} onDoubleClick={insert} />
      ))}
      {drive && <DriveEditor key={drive.id} step={drive} start={start} plan={plan!} color={tripColor(project, tm.get(drive.id) ?? null)} />}
    </>
  );
}

interface Drag { part: "node" | "knob"; i: number; from: Vec; grab: Vec; was: Waypoint; moved: boolean }

function DriveEditor({ step, start, plan, color }: { step: Drive; start: Waypoint; plan: string; color: string }) {
  const { project, sel, tool, setTool, select, apply, commit, discard } = useSession();
  const { s, toField } = useFieldSpace();
  const { waypoints } = step.params, { size } = project.field, drawing = tool === "draw", editing = tool === "select";
  const px = (v: number) => v / s;
  const poses = useMemo(() => posesOf(project), [project]);
  const change = (fn: (was: Waypoint[]) => Waypoint[]) => apply(p => setPoints(p, step.id, fn), "live");
  const before = (i: number): Waypoint => waypoints[i - 1] ?? { x: start.x, y: start.y, deg: +start.deg.toFixed(1) };
  const place = (p: Vec, i: number, deg: number, free: boolean) => placeAt(p, { poses, prev: before(i), seam: size / TILES, size }, !free, deg);

  const [pointer, setPointer] = useState<At | null>(null); // over the field while drawing, or dragging
  const [held, setHeld] = useState<Pick<Drag, "part" | "i"> | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const drag = useRef<Drag | null>(null), pressed = useRef<Vec | null>(null);

  // ---- dragging a node, or the knob that turns it
  const onDown = (part: Drag["part"], pick: (p: Vec) => number) => (e: PointerEvent) => {
    if (e.button !== 0) return;
    const p = toField({ x: e.clientX, y: e.clientY }), i = pick(p), was = waypoints[i]!;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { part, i, from: { x: e.clientX, y: e.clientY }, grab: { x: was.x - p.x, y: was.y - p.y }, was, moved: false };
    setHeld({ part, i });
  };
  const moveTo = (to: At) => {
    const d = drag.current;
    if (!d || (!d.moved && dist(to, d.from) < SLOP)) return;
    d.moved = true;
    setPointer(to);
    const p = toField(to);
    let w: Waypoint;
    if (d.part === "node") {
      const put = place({ x: p.x + d.grab.x, y: p.y + d.grab.y }, d.i, d.was.deg, to.free);
      setGuides(put.guides);
      w = put.w;
    } else {
      const { x, y, pose } = d.was, deg = +snapHeading(toDeg(Math.atan2(p.y - y, p.x - x)), !to.free).toFixed(1);
      w = { x, y, deg };
      if (poses.some(q => q.name === pose && samePose(q, w))) w.pose = pose;
    }
    const now = waypoints[d.i]!;
    if (now.x !== w.x || now.y !== w.y || now.deg !== w.deg || now.pose !== w.pose) change(was => was.with(d.i, w));
  };
  const letGo = () => { drag.current = null; setHeld(null); setPointer(null); setGuides([]); };
  const onUp = () => { const d = drag.current; if (d?.part === "node" && !d.moved) select({ kind: "waypoint", id: step.id, index: d.i }); };
  const onLost = () => { if (drag.current?.moved) commit(); letGo(); };
  const grip = { onPointerMove: (e: PointerEvent) => moveTo(at(e)), onPointerUp: onUp, onLostPointerCapture: onLost };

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
    const from = pressed.current, { w } = next ?? place(toField({ x: e.clientX, y: e.clientY }), end, last.deg, e.shiftKey); // where the ghost was; touch has none
    if (e.detail > 1 || !from || dist(from, { x: e.clientX, y: e.clientY }) > DRAW_SLOP) return; // the second click of a double-click only finishes
    if (end === 0 || w.x !== last.x || w.y !== last.y) change(was => [...was, w]);
  };

  const chosen = sel.kind === "waypoint" ? sel.index : null, turned = held?.i ?? chosen ?? end - 1;
  const live = next?.w ?? (held && pointer ? waypoints[held.i]! : null); // what the pointer is placing
  const knob = next?.w ?? (editing ? waypoints[turned] : undefined);
  const lead = live?.pose && <>{poseLabel(live.pose)} </>;
  const shownGuides = next?.guides ?? guides;

  return (
    <g data-overlay={held ? "" : undefined /* a drag owns the keys */}>
      <g pointerEvents="none" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {shownGuides.map(g => <line key={g.axis} {...(g.axis === "x" ? { x1: g.at, x2: g.at, y1: 0, y2: size } : { x1: 0, x2: size, y1: g.at, y2: g.at })} style={{ stroke: "var(--text)", strokeWidth: px(1) }} />)}
        <path d={plan} style={{ stroke: color, strokeOpacity: 0.5, strokeWidth: px(1) }} />
        {next && <>
          <line x1={last.x} y1={last.y} x2={next.w.x} y2={next.w.y} style={{ stroke: color, strokeOpacity: "var(--trip-band)", strokeWidth: project.robot.width }} />
          <line x1={last.x} y1={last.y} x2={next.w.x} y2={next.w.y} strokeDasharray={`${px(6)} ${px(5)}`} style={{ stroke: color, strokeWidth: px(2) }} />
        </>}
        {live && <g style={{ color }}><Robot ghost {...live} size={project.robot} s={s} /></g>}
        {live?.pose && <circle cx={live.x} cy={live.y} r={px(14)} style={{ stroke: "var(--ink)", strokeWidth: px(1.5) }} />}
        {knob && <Stick {...knob} px={px} />}
      </g>
      <g className="nodes" pointerEvents={editing ? undefined : "none"} {...grip}
        onPointerDown={onDown("node", p => waypoints.reduce((best, w, i) => dist(w, p) < dist(waypoints[best]!, p) ? i : best, 0))}>
        {waypoints.map((w, i) => (
          <g key={i} className={i === chosen || i === held?.i ? "node on" : "node"} style={{ color }}>
            <circle cx={w.x} cy={w.y} r={px(HIT / 2)} fill="transparent" />
            <rect x={w.x - px(NODE / 2)} y={w.y - px(NODE / 2)} width={px(NODE)} height={px(NODE)} style={{ strokeWidth: px(1.5) }} />
          </g>
        ))}
        {next && <g className="node on" style={{ color }}><rect x={next.w.x - px(NODE / 2)} y={next.w.y - px(NODE / 2)} width={px(NODE)} height={px(NODE)} style={{ strokeWidth: px(1.5) }} /></g>}
      </g>
      {editing && knob && <circle className="knob" {...tip(knob, px(STICK))} r={px(HIT / 2)} fill="transparent" {...grip} onPointerDown={onDown("knob", () => turned)} />}
      {live && pointer && (
        <Chip p={live} s={s} left={pointer.left} below={pointer.below || live.deg < 0}>
          {held?.part === "knob" ? <span className="num">{fmtNum(live.deg, 1)}°</span> : <>
            {next && <span className="num">{Math.round(dist(last, live))} mm</span>}
            {(lead || held) && <span>{lead}<span className="num">{fmtMm(live.x)}, {fmtMm(live.y)}</span></span>}
          </>}
        </Chip>
      )}
      {drawing && <rect className="drawpad" x={-5 * size} y={-5 * size} width={11 * size} height={11 * size} fill="transparent"
        onPointerDown={e => { if (e.button === 0) pressed.current = { x: e.clientX, y: e.clientY }; }}
        onPointerMove={e => setPointer(at(e))} onPointerLeave={() => setPointer(null)} onClick={onClick} onDoubleClick={() => setTool("select")} />}
    </g>
  );
}

/** The end of a heading stick, `len` mm out from a pose. */
const tip = ({ x, y, deg }: Waypoint, len: number) => ({ cx: x + Math.cos(toRad(deg)) * len, cy: y + Math.sin(toRad(deg)) * len });

function Stick({ px, ...w }: Waypoint & { px: (v: number) => number }) {
  const from = tip(w, px(NODE)), to = tip(w, px(STICK - KNOB)), line = { stroke: "var(--ink)", strokeWidth: px(1.5) };
  return (
    <>
      <line x1={from.cx} y1={from.cy} x2={to.cx} y2={to.cy} style={line} />
      <circle {...tip(w, px(STICK))} r={px(KNOB)} style={{ ...line, fill: "var(--surface)" }} />
    </>
  );
}

function Chip({ p, s, left, below, children }: { p: Vec; s: number; left: boolean; below: boolean; children: ReactNode }) {
  return (
    <foreignObject width={280} height={24} pointerEvents="none" transform={`translate(${p.x} ${p.y}) scale(${1 / s})`} x={left ? -300 : 20} y={below ? 20 : -44} style={{ textAlign: left ? "right" : "left" }}>
      <span className="chip ink-chip">{children}</span>
    </foreignObject>
  );
}
