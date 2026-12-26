import { createContext, Fragment, memo, useContext, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { FieldParams } from "../field/field";
import type { Rect, Vec } from "../field/geom";
import { clearPollen, otherSide } from "../model/project";
import type { Pose, Project } from "../model/types";
import type { SimResult } from "../sim/simulate";
import { aheadD, aimCell, axisTicks, ballsAt, CELL, cellEdge, cellCount, cellLift, emptyFlowers, frameAt, launchAt, looksAt, otherRoutes, polyD, poseAt, robotState, rounded, shotMarks, softD, tripPaths, turretDeg, wallMount } from "./fieldGeom";
import { ghostPaths, focusBranch, unrunPaths } from "./branch";
import { Icon, type IconName } from "./Icon";
import { Key } from "./ui";
import { sideName } from "./labels";
import { Robot } from "./Robot";
import { GRID_KEY, type Tool } from "./session";
import { shownSide } from "./tree";
import { recall, remember, useSession } from "./useSession";
import { clientToField, fitView, panBy, pxPerMm, readout, zoomAt, zoomLabel } from "./view";

// Drawn sizes that FieldParams doesn't have, in mm.
const TAPE = 25.4;                        // zone outline; also the wall and Cell outlines
const GARDEN = { length: 583, width: 50.8 };
const CORNER = 74;                        // of the wall, drawn rounder than it is, like every corner here

const OWN = "var(--alliance-own)", OTHER = "var(--alliance-other)";
const TOOLS: { tool: Tool; label: string; icon: IconName }[] = [
  { tool: "select", label: "Select", icon: "pointer" },
  { tool: "draw", label: "Draw path", icon: "pen" },
  { tool: "pollen", label: "Add pollen", icon: "ball" },
  { tool: "pan", label: "Pan", icon: "hand" },
];
const ZOOM_STEP = 1.25;

/** For `children` of Field: px per mm, and client coordinates to field mm. Changes only with the view or the pane's size. */
interface FieldSpace { s: number; toField: (client: Vec) => Vec }
const Space = createContext<FieldSpace | null>(null);
export function useFieldSpace(): FieldSpace {
  const space = useContext(Space);
  if (!space) throw new Error("useFieldSpace outside Field");
  return space;
}

/** The field in mm. `children` are extra SVG layers on top, so the robot can't cover what they offer to grab; they read `useFieldSpace`. */
export function Field({ tool, children }: { tool: Tool; children?: ReactNode }) {
  const { project, sim, sel, editor, tm, cards, trip, t, setTool, apply, ghostAt, tab, outcomes, fresh, placing } = useSession();
  const { field } = project;
  const fit = useMemo(() => fitView(field.size), [field.size]);
  const [view, setView] = useState(fit), [fitted, setFitted] = useState(fit);
  if (fit !== fitted) { setFitted(fit); setView(fit); } // the field was measured again
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [grid, setGrid] = useState(() => recall(GRID_KEY) !== "off");
  const pane = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null);
  const drag = useRef<Vec | null>(null);

  useEffect(() => {
    const seen = new ResizeObserver(([e]) => setBox(e!.contentRect));
    seen.observe(svg.current!);
    return () => seen.disconnect();
  }, []);

  // Not onWheel: React's listener is passive, and this one must stop the page from scrolling or pinch-zooming.
  useEffect(() => {
    const el = pane.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = svg.current!.getBoundingClientRect(), at = { x: e.clientX, y: e.clientY };
      if (r.width === 0 || r.height === 0) return; // no scale: the maths would give NaN
      const lines = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      const factor = Math.exp(-e.deltaY * lines * (e.ctrlKey ? 0.01 : 0.002)); // a pinch arrives as ctrl + small deltas
      setView(v => zoomAt(v, clientToField(v, r, at), factor, fit));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [fit]);

  const s = box ? pxPerMm(view, box) : 0;
  const space = useMemo<FieldSpace>(() => ({ s, toField: c => clientToField(view, svg.current!.getBoundingClientRect(), c) }), [s, view]);
  const zoomBy = (factor: number) => setView(v => zoomAt(v, { x: v.x + v.w / 2, y: v.y + v.h / 2 }, factor, fit));
  const toggleGrid = () => { setGrid(!grid); remember(GRID_KEY, grid ? "off" : "on"); };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 1 && !(tool === "pan" && e.button === 0)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const onMove = (e: PointerEvent) => {
    if (s === 0) return;
    const at = { x: e.clientX, y: e.clientY }, from = drag.current;
    if (from) {
      drag.current = at;
      setView(v => panBy(v, (from.x - at.x) / s, (from.y - at.y) / s));
    } else setCursor(readout(space.toField(at), field.size));
  };

  const editing = editor && (sel.kind === "step" || sel.kind === "waypoint") ? sel.id : null;
  const f = frameAt(sim, t), at = poseAt(sim, t);
  const near = focusBranch(project, sel), fork = near && sel.kind === "step" && near.id === sel.id ? near : null, shown = fork && shownSide(fork, sim); // its other side is drawn only while the branch itself is open
  // With no branch selected, looking at outcomes shows every route they take. They are of the auto as it was when they were worked out.
  const allRoutes = !fork && fresh && tab === "outcomes" ? outcomes : null;
  const ghosts = useMemo(() => allRoutes ? otherRoutes(allRoutes.list.map(o => o.sim), sim) : (fork && shown ? ghostPaths(project, sim, fork.id, otherSide(shown)) : []).map(pts => rounded(pts)), [project, sim, fork, shown, allRoutes]);
  const unrun = useMemo(() => unrunPaths(project, sim).map(({ id, pts }) => ({ id, d: rounded(pts) })), [project, sim]);

  return (
    <>
      <div ref={pane} className={`field${tool === "pan" ? " pan" : ""}${zoomLabel(view, fit) === "Fit" ? "" : " zoomed"}`} onPointerDown={onDown} onPointerMove={onMove}
        onPointerLeave={() => setCursor(null)} onLostPointerCapture={() => { drag.current = null; }}
        onMouseDown={e => { if (e.button === 1) e.preventDefault(); /* no autoscroll */ }}>
        <svg ref={svg} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} role="group" aria-label="Field">
          {s > 0 && <>
            <Mat field={field} s={s} grid={grid} />
            {/* a Cell that is not up has no count; the full one shows while it swings down */}
            {(["A", "B"] as const).map(c => (
              <Cell key={c} at={c === "A" ? field.cellA : field.cellB} name={c} lift={cellLift(sim, t, c)} {...cellCount(sim, t, c)} s={s} />
            ))}
            <Flowers project={project} s={s} empty={emptyFlowers(project, sim, t).join()} />
            {ballsAt(sim, t, project).map((b, i) => <Ball key={i} at={b} d={field.ballDiameter} />)}
            <Label x={40} y={field.size - 100 - 6 / s} s={s}>Garden</Label>
            {!placing && sel.kind === "start" && <g style={{ color: "var(--text)" }}><Robot ghost {...project.start} size={project.robot} s={s} /></g>}
            {ghosts.map((d, i) => <path key={i} className="ghostpath" d={d} strokeDasharray={`${4 / s} ${4 / s}`} style={{ strokeWidth: 1.25 / s }} />)}
            {unrun.map(l => <path key={l.id} d={l.d} fill="none" strokeLinecap="round" strokeLinejoin="round" style={{ stroke: l.id === editing ? "var(--c)" : "var(--quiet)", strokeWidth: 1.75 / s }} />)}
            <Trips project={project} sim={sim} tm={tm} trip={trip} editing={editing} s={s} />
            <Ahead project={project} sim={sim} tm={tm} trip={trip} editing={editing} t={t} s={s} />
            {!placing && <Park project={project} sim={sim} s={s} way={trip === cards.at(-1)!.trip} />}
            <Looks project={project} sim={sim} t={t} s={s} />
            {!placing && <Robot {...at} size={project.robot} state={robotState(f)} turret={turretDeg(at, aimCell(project, sim, f) === "A" ? field.cellA : field.cellB)} s={s} />}
            <Shots sim={sim} t={t} field={field} s={s} />
            <Space value={space}>{children}</Space>
            {ghostAt !== null && <NewStep at={poseAt(sim, ghostAt)} t={ghostAt} project={project} s={s} />}
          </>}
        </svg>
      </div>
      <div className="tools" role="group" aria-label="Tools">
        {TOOLS.map(b => (
          <button key={b.tool} type="button" className={b.tool === tool ? "tool on" : "tool"} aria-pressed={b.tool === tool} aria-label={b.label} disabled={placing && (b.tool === "draw" || b.tool === "pollen")} title={b.label} onClick={() => setTool(b.tool)}><Icon name={b.icon} size={20} /></button>
        ))}
      </div>
      <div className="zoom" role="group" aria-label="View">
        <button type="button" className="tool" aria-label="Zoom in" title="Zoom in" onClick={() => zoomBy(ZOOM_STEP)}><Icon name="plus" /></button>
        <button type="button" className="num" title="Fit the field" onClick={() => setView(fit)}>{zoomLabel(view, fit)}</button>
        <button type="button" className="tool" aria-label="Zoom out" title="Zoom out" onClick={() => zoomBy(1 / ZOOM_STEP)}><Icon name="minus" /></button>
        <span className="sep" />
        <button type="button" className={grid ? "tool on" : "tool"} aria-pressed={grid} aria-label="Grid lines" title="Grid lines" onClick={toggleGrid}><Icon name="grid" /></button>
      </div>
      <div className="legend">
        {tool === "draw" ? <><span>Click <span className="sec">adds a point</span></span><span><Key>Shift</Key><span className="sec">no snap</span></span><span><Key>⌫</Key><span className="sec">undo point</span></span><span><Key>↵</Key><span className="sec">finish</span></span><span><Key>esc</Key><span className="sec">cancel</span></span></>
          : tool === "pollen" ? <><span className="sec">Click to add or remove pollen, drag to move it</span>{project.pollen && <button type="button" className="link" onClick={() => apply(clearPollen)}>Remove all {project.pollen.length}</button>}</>
          : fork && shown ? <><span className="key-own">{sideName(fork, shown)} side</span><span className="key-other sec">{sideName(fork, otherSide(shown))} side{ghosts.length === 0 && ", no paths"}</span></>
          : allRoutes && ghosts.length > 0 && <span className="key-other sec">Other outcomes</span>}
      </div>
      {cursor && <div className="readout num">{cursor} mm</div>}
    </>
  );
}

type Layer = { project: Project; sim: SimResult; tm: Map<string, number | null>; trip: number | null; editing: string | null; s: number }; // trip: the one in front. editing: the step whose editor is open

const Label = ({ x, y, s, children }: { x: number; y: number; s: number; children: ReactNode }) =>
  <text x={x} y={y} fontSize={12.5 / s} fontWeight={500} style={{ fill: "var(--text-2)" }}>{children}</text>;

/** Everything that never moves: floor, tiles, tape, wall, axes and the other alliance's Cells. */
const Mat = memo(function Mat({ field, s, grid }: { field: FieldParams; s: number; grid: boolean }) {
  const { size, midlineX, loadingZone, cellA, cellB } = field;
  const turned = `rotate(180 ${size / 2} ${size / 2})`; // the other alliance's side
  return (
    <>
      <rect className="floor" x={-TAPE / 2} y={-TAPE / 2} width={size + TAPE} height={size + TAPE} rx={CORNER + TAPE / 2} style={{ fill: "var(--field)", stroke: "var(--field-wall)", strokeWidth: TAPE }} />
      <clipPath id="floor"><rect width={size} height={size} rx={CORNER} /></clipPath>
      {grid && <path d={axisTicks(size).slice(1, -1).map(k => `M${k.at},0V${size}M0,${k.at}H${size}`).join("")} fill="none" style={{ stroke: "var(--field-seam)", strokeWidth: 1 / s }} />}
      <line x1={midlineX} x2={midlineX} y1={0} y2={size} style={{ stroke: "var(--field-mid)", strokeWidth: 1 / s }} />
      <g clipPath="url(#floor)">
        <Tape zone={loadingZone} size={size} color={OWN} />
        <g transform={turned}><Tape zone={loadingZone} size={size} color={OTHER} /></g>
      </g>
      <Axes size={size} s={s} />
      <g transform={turned}>{[cellA, cellB].map((at, i) => <CellShape key={i} at={at} color={OTHER} lift={0} />)}</g>
    </>
  );
});

function Tape({ zone: z, size, color }: { zone: Rect; size: number; color: string }) {
  return (
    <>
      <rect x={z.x0 + TAPE / 2} y={z.y0 + TAPE / 2} width={z.x1 - z.x0 - TAPE} height={z.y1 - z.y0 - TAPE} rx={46} style={{ fill: color, fillOpacity: 0.1, stroke: color, strokeOpacity: 0.5, strokeWidth: TAPE }} />
      <rect y={size - GARDEN.width} width={GARDEN.length} height={GARDEN.width} rx={GARDEN.width / 2} style={{ fill: color, fillOpacity: 0.55 }} />
    </>
  );
}

/** Labels hang on the outside of the wall at a constant screen size; the origin is the top left corner. */
function Axes({ size, s }: { size: number; s: number }) {
  const px = (v: number) => v / s, edge = -TAPE;
  return (
    <g fontSize={px(12.5)} fontWeight={500} style={{ fill: "var(--text-3)" }}>
      {axisTicks(size).map((k, i) => <Fragment key={k.label}>
        <text x={k.at} y={edge - px(8)} textAnchor="middle">{k.label}</text>
        {i > 0 && <text x={edge - px(9)} y={k.at + px(4.5)} textAnchor="end">{k.label}</text>}
      </Fragment>)}
    </g>
  );
}

/** The Cell outline: a pentagon with a chevron under its roof, brighter the more it is up (`lift` 1). */
function CellShape({ at, color, lift }: { at: Vec; color: string; lift: number }) {
  const { w, h } = CELL, x = w / 2 - TAPE / 2, top = -h / 2 + TAPE / 2, roof = top + h * 0.17, bottom = h / 2 - TAPE / 2, fold = h * 0.19, line = 0.34 + 0.61 * lift;
  return (
    <g transform={`translate(${at.x} ${at.y})`} fill="none" strokeLinejoin="round" strokeLinecap="round" style={{ stroke: color, strokeWidth: TAPE }}>
      <path d={softD([[-x, roof], [0, top], [x, roof], [x, bottom], [-x, bottom]], 62)} style={{ fill: color, fillOpacity: 0.07 + 0.17 * lift, strokeOpacity: line }} />
      <path d={softD([[-x + 12, fold], [0, fold - (roof - top)], [x - 12, fold]], 70, true)} style={{ strokeOpacity: line * 0.6 }} />
    </g>
  );
}

/** Up (`lift` 1): bright, with a count. Down (0): faint and marked Down. Between them, mid-tip. A small Cell keeps only what fits. */
function Cell({ at, name, lift, n, of, s }: { at: Vec; name: "A" | "B"; lift: number; n: number; of: number; s: number }) {
  const small = CELL.w * s < 64, up = lift >= 0.5;
  return (
    <g textAnchor="middle" fontSize={12.5 / s} fontWeight={500}>
      <CellShape at={at} color={OWN} lift={lift} />
      <text x={at.x} y={at.y - CELL.h * 0.17 + 4.5 / s} opacity={Math.abs(2 * lift - 1)} style={{ fill: up ? "var(--text)" : "var(--text-2)" }}>
        {up ? <>{!small && "Up "}{n}/{of}</> : "Down"}
      </text>
      <text x={at.x} y={at.y + CELL.h * 0.31 + 4.5 / s} style={{ fill: "var(--text-2)" }}>{small ? name : `Cell ${name}`}</text>
    </g>
  );
}

function Ball({ at, d, opacity }: { at: Vec; d: number; opacity?: number }) {
  return <circle cx={at.x} cy={at.y} r={d / 2} opacity={opacity} style={{ fill: "var(--ball)" }} />;
}

/** Balls between the robot and the HIVE. */
function Shots({ sim, t, field, s }: { sim: SimResult; t: number; field: FieldParams; s: number }) {
  return sim.launches.map(l => {
    const b = launchAt(l, t, field);
    if (!b) return null;
    const left = b.x < (l.cell === "A" ? field.cellA : field.cellB).x;
    return (
      <Fragment key={`${l.stepId}${l.ball}`}>
        <Ball at={b} d={field.ballDiameter * b.scale} opacity={b.opacity} />
        {l.result === "miss" && t >= l.landT && (
          <g opacity={b.opacity} textAnchor={left ? "end" : "start"}><Label x={b.x + (left ? -1 : 1) * (field.ballDiameter / 2 + 6 / s)} y={b.y + 4.5 / s} s={s}>Miss</Label></g>
        )}
      </Fragment>
    );
  });
}

/** The camera looking at a Cell, then what it saw. */
function Looks({ project, sim, t, s }: { project: Project; sim: SimResult; t: number; s: number }) {
  const { cellA, cellB } = project.field;
  return looksAt(project, sim, t).map(({ stepId, cell, from, word, opacity }) => {
    const to = cellEdge(from, cell === "A" ? cellA : cellB);
    const line = { x1: from.x, y1: from.y, x2: to.x, y2: to.y };
    return (
      <g key={stepId} opacity={opacity} textAnchor="middle">
        <line {...line} style={{ stroke: "var(--field-solid)", strokeWidth: 4 / s }} />{/* hides a shot's dotted line from the same spot */}
        <line {...line} strokeDasharray={`${8 / s} ${6 / s}`} style={{ stroke: "var(--text-2)", strokeWidth: 1.5 / s }} />
        {word && <text x={(from.x + to.x) / 2} y={(from.y + to.y) / 2 + 4.5 / s} fontSize={13 / s} fontWeight={500} paintOrder="stroke" strokeLinejoin="round"
          style={{ fill: "var(--text)", stroke: "var(--field-solid)", strokeWidth: 8 / s }}>{word}</text>}
      </g>
    );
  });
}

/** Wall-mounted, facing in. `empty`: the ids of those with no balls left, drawn without the one inside. As text, so playing redraws them only when it changes. */
const Flowers = memo(function Flowers({ project, s, empty }: Pick<Layer, "project" | "s"> & { empty: string }) {
  const { flowers, flowerSize: w, size } = project.field;
  const gone = empty.split(","), clear = project.robot.width / 2; // labels sit beside the robot that takes the flower, not under it
  return flowers.map(({ id, p }) => {
    const m = wallMount(p, size);
    return (
      <g key={id}>
        <g transform={`translate(${m.x} ${m.y}) rotate(${m.deg})`}>
          <path d={softD([[-w * 0.5, 0], [-w * 0.42, w * 0.72], [-w * 0.23, w], [w * 0.23, w], [w * 0.42, w * 0.72], [w * 0.5, 0]], 30)} strokeLinejoin="round"
            style={{ fill: "var(--flower)", fillOpacity: 0.22, stroke: "var(--flower)", strokeOpacity: 0.8, strokeWidth: 1.5 / s }} />
          <circle className={gone.includes(String(id)) ? "inside gone" : "inside"} cy={w / 2} r={w * 0.22} style={{ fill: "var(--flower)" }} />
        </g>
        {id <= 2 && <Label x={m.deg === 0 ? m.x + clear + 8 / s : 10 / s} y={m.deg === 0 ? 18 / s : m.y - clear - 8 / s} s={s}>Flower {id}</Label>}
      </g>
    );
  });
});

const LINE = { fill: "none", strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** Every driven path in grey, with the trip in front over them in its colour and with its shots. */
const Trips = memo(function Trips({ project, sim, tm, trip, editing, s }: Layer) {
  const { field } = project;
  const paths = useMemo(() => tripPaths(project, sim, tm).map(p => ({ ...p, d: polyD(p.pts) })), [project, sim, tm]);
  const own = paths.filter(p => p.trip === trip);
  return (
    <>
      {paths.filter(p => p.trip !== trip).map(p => <path key={p.stepId} d={p.d} {...LINE} style={{ stroke: "var(--quiet)", strokeWidth: 1.75 / s }} />)}
      {own.map(p => <path key={p.stepId} d={p.d} {...LINE} style={{ stroke: "var(--c)", strokeOpacity: 0.34, strokeWidth: 2.25 / s }} />)}
      {shotMarks(project, sim, tm).filter(m => m.trip === trip).map(({ stepId, at, cell }) => {
        const edge = cellEdge(at, cell === "A" ? field.cellA : field.cellB), dim = editing !== null && editing !== stepId;
        return (
          <g key={stepId} opacity={dim ? 0.45 : 1} style={{ stroke: "var(--c)" }}>
            <line x1={at.x} y1={at.y} x2={edge.x} y2={edge.y} strokeLinecap="round" strokeDasharray={`${0.2 / s} ${5.8 / s}`} style={{ strokeOpacity: 0.8, strokeWidth: 1.75 / s }} />
            <circle cx={at.x} cy={at.y} r={5.5 / s} style={{ fill: "var(--field-solid)", strokeWidth: 2 / s }} />
          </g>
        );
      })}
    </>
  );
});

/** What the trip in front still has to drive, or all of the path being edited. */
function Ahead({ project, sim, tm, trip, editing, t, s }: Layer & { t: number }) {
  const ids = useMemo(() => tripPaths(project, sim, tm).filter(p => p.trip === trip).map(p => p.stepId), [project, sim, tm, trip]);
  const shown = editing !== null && ids.includes(editing) ? [polyD(sim.trails.get(editing)!)] : editing !== null ? [] : ids.map(id => aheadD(sim, id, t));
  return shown.map((d, i) => d && <path key={i} d={d} {...LINE} style={{ stroke: "var(--c)", strokeWidth: 3.5 / s }} />);
}

/** Where the robot will be when the step being added starts. */
function NewStep({ at, t, project, s }: { at: Pose; t: number; project: Project; s: number }) {
  const left = at.x > project.field.size * 0.6; // keep the chip over the field
  return (
    <g style={{ color: "var(--c)", pointerEvents: "none" }}>
      <Robot ghost {...at} size={project.robot} s={s} />
      <foreignObject width={240} height={24} transform={`translate(${at.x + (left ? -320 : 320)} ${at.y - 120}) scale(${1 / s})`} x={left ? -240 : 0} style={{ textAlign: left ? "right" : "left" }}>
        <span className="chip ink-chip">New step starts here <span className="num">{(t / 1000).toFixed(1)} s</span></span>
      </foreignObject>
    </g>
  );
}

/** Where the robot goes when time runs out, and with the last trip in front, the way there. */
function Park({ project: { park, robot }, sim, s, way }: Pick<Layer, "project" | "sim" | "s"> & { way: boolean }) {
  const trail = way && sim.trails.get("forcePark");
  return (
    <>
      {trail && <path d={polyD(trail)} fill="none" strokeLinecap="round" strokeDasharray={`${1 / s} ${5 / s}`} style={{ stroke: "var(--quiet)", strokeWidth: 2 / s }} />}
      <g style={{ color: "var(--ghost)" }}><Robot ghost {...park} size={robot} s={s} /></g>
      <Label x={park.x - 230} y={park.y + robot.width / 2 + 18 / s} s={s}>Park</Label>
    </>
  );
}
