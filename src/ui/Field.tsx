import { createContext, Fragment, memo, useContext, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { FieldParams } from "../field/field";
import type { Rect, Vec } from "../field/geom";
import { otherSide, walk } from "../model/project";
import { trips } from "../model/trips";
import type { Pose, Project } from "../model/types";
import type { SimResult } from "../sim/simulate";
import { aimCell, axisTicks, ballsAt, CELL, cellEdge, cellLift, chevrons, frameAt, launchAt, looksAt, otherRoutes, polyD, poseAt, robotState, rounded, shotMarks, tripColor, tripPaths, turretDeg, wallMount } from "./fieldGeom";
import { ghosted, ghostPaths, focusBranch, unrunPaths } from "./branch";
import { Icon, type IconName } from "./Icon";
import { sideName } from "./labels";
import { Robot } from "./Robot";
import { GRID_KEY, type Tool } from "./session";
import { shownSide } from "./tree";
import { recall, remember, useSession } from "./useSession";
import { clientToField, fitView, panBy, pxPerMm, readout, zoomAt, zoomLabel } from "./view";

// Drawn sizes that FieldParams doesn't have, in mm.
const TAPE = 25.4;                        // zone outline; also the wall and Cell outlines
const GARDEN = { length: 583, width: 50.8 };
const CROSSBAR = 50.8;

const OWN = "var(--alliance-own)", OTHER = "var(--alliance-other)";
const TOOLS: { tool: Tool; label: string; icon: IconName }[] = [
  { tool: "select", label: "Select", icon: "pointer" },
  { tool: "draw", label: "Draw path", icon: "pen" },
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
  const { project, sim, sel, t, setTool, ghostAt, tab, test, outcomes, fresh, placing } = useSession();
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

  const tm = useMemo(() => trips(project), [project]);
  const selTrip = sel.kind === "step" || sel.kind === "waypoint" ? tm.get(sel.id) : undefined; // null is a trip here: the steps after the last shot
  const f = frameAt(sim, t), at = poseAt(sim, t);
  const fork = focusBranch(project, sel), shown = fork && shownSide(fork, sim);
  // With no branch selected, looking at outcomes shows every route they take. They are of the auto as it was when they were worked out.
  const allRoutes = !fork && fresh && (test !== null || tab === "outcomes") ? outcomes : null;
  const ghosts = useMemo(() => allRoutes ? otherRoutes(allRoutes.list.map(o => o.sim), sim) : ghosted(project, sim, sel).flatMap(b => ghostPaths(project, sim, b.id, otherSide(shownSide(b, sim)))).map(pts => rounded(pts)), [project, sim, sel, allRoutes]);
  const unrun = useMemo(() => unrunPaths(project, sim).map(({ id, pts }) => ({ id, d: rounded(pts) })), [project, sim]);

  return (
    <>
      <div ref={pane} className={tool === "pan" ? "field pan" : "field"} onPointerDown={onDown} onPointerMove={onMove}
        onPointerLeave={() => setCursor(null)} onLostPointerCapture={() => { drag.current = null; }}
        onMouseDown={e => { if (e.button === 1) e.preventDefault(); /* no autoscroll */ }}>
        <svg ref={svg} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} role="group" aria-label="Field">
          {s > 0 && <>
            <Mat field={field} s={s} grid={grid} />
            {/* a Cell that is not up has no count; the full one shows while it swings down */}
            {(["A", "B"] as const).map(c => (
              <Cell key={c} at={c === "A" ? field.cellA : field.cellB} name={c} lift={cellLift(sim, t, c)} n={f.up === c ? f.count : project.robot.tipThreshold} of={project.robot.tipThreshold} s={s} />
            ))}
            <Flowers project={project} tm={tm} selTrip={selTrip} s={s} />
            {ballsAt(sim, t, field).map((b, i) => <Ball key={i} at={b} d={field.ballDiameter} s={s} />)}
            <Label x={40} y={field.size - 100 - 6 / s} s={s}>Garden</Label>
            {!placing && <g style={{ color: "var(--text-3)" }}><Robot ghost {...project.start} size={project.robot} s={s} /></g>}
            {ghosts.map((d, i) => <path key={i} className="ghostpath" d={d} strokeDasharray={`${4 / s} ${4 / s}`} style={{ strokeWidth: 1.25 / s }} />)}
            {unrun.map(l => <path key={l.id} d={l.d} fill="none" strokeLinecap="round" strokeLinejoin="round" style={{ stroke: tripColor(project, tm.get(l.id) ?? null), strokeOpacity: "var(--trip-quiet)", strokeWidth: 2 / s }} />)}
            <Trips project={project} sim={sim} tm={tm} selTrip={selTrip} s={s} />
            {!placing && <Park project={project} sim={sim} s={s} />}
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
          <button key={b.tool} type="button" className={b.tool === tool ? "tool on" : "tool"} aria-pressed={b.tool === tool} aria-label={b.label} disabled={placing && b.tool === "draw"} title={b.label} onClick={() => setTool(b.tool)}><Icon name={b.icon} /></button>
        ))}
      </div>
      <div className="zoom" role="group" aria-label="View">
        <button type="button" className="tool" aria-label="Zoom in" title="Zoom in" onClick={() => zoomBy(ZOOM_STEP)}><Icon name="plus" /></button>
        <button type="button" className="num" title="Fit the field" onClick={() => setView(fit)}>{zoomLabel(view, fit)}</button>
        <button type="button" className="tool" aria-label="Zoom out" title="Zoom out" onClick={() => zoomBy(1 / ZOOM_STEP)}><Icon name="minus" /></button>
        <span className="sep" />
        <button type="button" className={grid ? "tool on" : "tool"} aria-pressed={grid} aria-label="Grid lines" title="Grid lines" onClick={toggleGrid}><Icon name="grid" /></button>
      </div>
      {fork && shown && (
        <div className="legend">
          <div style={{ color: tripColor(project, selTrip ?? null) }}><span>{sideName(fork, shown)} side, editing</span></div>
          <div className="other"><span>{sideName(fork, otherSide(shown))} side{ghosts.length === 0 && ", no paths"}</span></div>
        </div>
      )}
      {allRoutes && ghosts.length > 0 && <div className="legend"><div className="other"><span>Other outcomes</span></div></div>}
      {cursor && <div className="readout num">{cursor} mm</div>}
    </>
  );
}

type Layer = { project: Project; sim: SimResult; tm: Map<string, number | null>; selTrip: number | null | undefined; s: number };

const Label = ({ x, y, s, color = "var(--text-3)", strong, children }: { x: number; y: number; s: number; color?: string; strong?: boolean; children: ReactNode }) =>
  <text x={x} y={y} fontSize={13 / s} fontWeight={strong ? 500 : 400} style={{ fill: color }}>{children}</text>;

/** Everything that never moves: mat, tiles, tape, wall, axes, HIVE frame and the other alliance's Cells. */
const Mat = memo(function Mat({ field, s, grid }: { field: FieldParams; s: number; grid: boolean }) {
  const { size, midlineX, hiveFrame: h, hiveLegs, loadingZone, cellA, cellB } = field;
  const turned = `rotate(180 ${size / 2} ${size / 2})`; // the other alliance's side
  const midY = (h.y0 + h.y1) / 2;
  return (
    <>
      <rect x={-TAPE / 2} y={-TAPE / 2} width={size + TAPE} height={size + TAPE} rx={TAPE / 4} style={{ fill: "var(--field)", stroke: "var(--field-wall)", strokeWidth: TAPE }} />
      {grid && <path d={axisTicks(size).slice(1, -1).map(k => `M${k.at},0V${size}M0,${k.at}H${size}`).join("")} fill="none" style={{ stroke: "var(--field-seam)", strokeWidth: 1 / s }} />}
      <line x1={midlineX} x2={midlineX} y1={0} y2={size} strokeDasharray={`${6 / s} ${6 / s}`} style={{ stroke: "var(--field-wall)", strokeWidth: 1 / s }} />
      <Tape zone={loadingZone} size={size} color={OWN} />
      <g transform={turned}><Tape zone={loadingZone} size={size} color={OTHER} /></g>
      <Axes size={size} s={s} />
      <g style={{ fill: "var(--hive-leg)" }}>
        {hiveLegs.map((l, i) => <rect key={i} x={l.x0} y={l.y0} width={l.x1 - l.x0} height={l.y1 - l.y0} />)}
        <rect x={h.x0} y={midY - CROSSBAR / 2} width={h.x1 - h.x0} height={CROSSBAR} />
      </g>
      <g transform={turned}>
        {[cellA, cellB].map((at, i) => <CellShape key={i} at={at} color={`color-mix(in srgb, ${OTHER} 45%, var(--field))`} fill="var(--field)" />)}
      </g>
    </>
  );
});

function Tape({ zone: z, size, color }: { zone: Rect; size: number; color: string }) {
  return (
    <>
      <rect x={z.x0 + TAPE / 2} y={z.y0 + TAPE / 2} width={z.x1 - z.x0 - TAPE} height={z.y1 - z.y0 - TAPE} style={{ fill: color, fillOpacity: "var(--zone-tint)", stroke: color, strokeWidth: TAPE }} />
      <rect y={size - GARDEN.width} width={GARDEN.length} height={GARDEN.width} style={{ fill: color }} />
    </>
  );
}

/** Ticks and labels hang on the outside of the wall at a constant screen size; the origin is the top left corner. */
function Axes({ size, s }: { size: number; s: number }) {
  const px = (v: number) => v / s, edge = -TAPE, mid = size / 12; // the direction marks sit halfway along the first tile
  const ticks = axisTicks(size), arrow = `M${px(4)},0H${px(16)}m${px(-4)},${px(-3)}l${px(4)},${px(3)}l${px(-4)},${px(3)}`;
  return (
    <g fontSize={px(13)} style={{ fill: "var(--text-3)", stroke: "none", fontFamily: "var(--mono)", fontVariantNumeric: "tabular-nums" }}>
      <path d={ticks.map(k => `M${k.at},${edge}v${px(-4)}M${edge},${k.at}h${px(-4)}`).join("")} fill="none" style={{ stroke: "var(--text-3)", strokeWidth: px(1) }} />
      {ticks.slice(1).map(k => <text key={k.label} x={k.at} y={edge - px(8)} textAnchor="middle">{k.label}</text>)}
      {ticks.slice(1).map(k => <text key={k.label} x={edge - px(8)} y={k.at + px(4.5)} textAnchor="end">{k.label}</text>)}
      <text x={edge - px(8)} y={edge - px(8)} textAnchor="end">0</text>
      <g fill="none" strokeLinecap="round" strokeLinejoin="round" style={{ stroke: "var(--text-3)", strokeWidth: px(1.25) }}>
        {mid * s > 40 && <path d={arrow} transform={`translate(${mid} ${edge - px(12.5)})`} />}
        <path d={arrow} transform={`translate(${edge - px(12.5)} ${mid}) rotate(90)`} />
      </g>
      <text x={mid} y={edge - px(8)} textAnchor="end">+x</text>
      <text x={edge - px(8)} y={mid} textAnchor="end">+y</text>
    </g>
  );
}

/** The Cell outline: a pentagon with a chevron under its roof. */
function CellShape({ at, color, fill }: { at: Vec; color: string; fill: string }) {
  const { w, h } = CELL, x = w / 2 - TAPE / 2, top = -h / 2 + TAPE / 2, roof = top + h * 0.17, bottom = h / 2 - TAPE / 2, fold = h * 0.2;
  return (
    <g transform={`translate(${at.x} ${at.y})`} fill="none" strokeLinejoin="round" style={{ stroke: color, strokeWidth: TAPE }}>
      <path d={`M${-x},${roof}L0,${top}L${x},${roof}V${bottom}H${-x}Z`} style={{ fill }} />
      <path d={`M${-x},${fold}L0,${fold - (roof - top)}L${x},${fold}`} />
    </g>
  );
}

/** Up (`lift` 1): full colour and a count. Down (0): faded and marked Down. Between them, mid-tip. A small Cell keeps only what fits. */
function Cell({ at, name, lift, n, of, s }: { at: Vec; name: "A" | "B"; lift: number; n: number; of: number; s: number }) {
  const small = CELL.w * s < 64, up = lift >= 0.5;
  return (
    <g textAnchor="middle" fontSize={13 / s}>
      <CellShape at={at} color={`color-mix(in srgb, ${OWN} ${35 + 65 * lift}%, var(--cell-down))`} fill={`color-mix(in srgb, var(--cell-up) ${100 * lift}%, var(--cell-down))`} />
      <text x={at.x} y={at.y - CELL.h * 0.17 + 4.5 / s} fontWeight={500} opacity={Math.abs(2 * lift - 1)} style={{ fill: up ? "var(--text)" : "var(--text-2)" }}>
        {up ? <>{!small && "Up "}<tspan style={{ fontFamily: "var(--mono)" }}>{n}/{of}</tspan></> : "Down"}
      </text>
      <text x={at.x} y={at.y + CELL.h * 0.31 + 4.5 / s} style={{ fill: "var(--text-2)" }}>{small ? name : `Cell ${name}`}</text>
    </g>
  );
}

function Ball({ at, d, s, opacity }: { at: Vec; d: number; s: number; opacity?: number }) {
  return <circle cx={at.x} cy={at.y} r={d / 2} opacity={opacity} style={{ fill: "var(--ball)", stroke: "var(--ball-edge)", strokeWidth: 1.25 / s }} />;
}

/** Balls between the robot and the HIVE. */
function Shots({ sim, t, field, s }: { sim: SimResult; t: number; field: FieldParams; s: number }) {
  return sim.launches.map(l => {
    const b = launchAt(l, t, field);
    if (!b) return null;
    const left = b.x < (l.cell === "A" ? field.cellA : field.cellB).x;
    return (
      <Fragment key={`${l.stepId}${l.ball}`}>
        <Ball at={b} d={field.ballDiameter * b.scale} s={s} opacity={b.opacity} />
        {l.result === "miss" && t >= l.landT && (
          <g opacity={b.opacity} textAnchor={left ? "end" : "start"}><Label x={b.x + (left ? -1 : 1) * (field.ballDiameter / 2 + 6 / s)} y={b.y + 4.5 / s} s={s} color="var(--text-2)">Miss</Label></g>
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
        <line {...line} style={{ stroke: "var(--field)", strokeWidth: 4 / s }} />{/* hides a shot's dotted line from the same spot */}
        <line {...line} strokeDasharray={`${8 / s} ${6 / s}`} style={{ stroke: "var(--text-3)", strokeWidth: 1.5 / s }} />
        {word && <text x={(from.x + to.x) / 2} y={(from.y + to.y) / 2 + 4.5 / s} fontSize={13 / s} fontWeight={500} paintOrder="stroke" strokeLinejoin="round"
          style={{ fill: "var(--text)", stroke: "var(--field)", strokeWidth: 8 / s }}>{word}</text>}
      </g>
    );
  });
}

/** Wall-mounted, facing in. A flower the selected trip visits takes the trip's colour. */
function Flowers({ project, tm, selTrip, s }: Omit<Layer, "sim">) {
  const { flowers, flowerSize: w, size } = project.field;
  const clear = project.robot.width / 2; // labels sit beside the robot that takes the flower, not under it
  const visited = new Set<number>();
  walk(project.steps, st => { if (st.kind === "flower" && tm.get(st.id) === selTrip) visited.add(st.params.flower); });
  return flowers.map(({ id, p }) => {
    const m = wallMount(p, size), on = visited.has(id), color = on ? tripColor(project, selTrip!) : "var(--flower)";
    return (
      <g key={id}>
        <g transform={`translate(${m.x} ${m.y}) rotate(${m.deg})`}>
          <path d={`M${-w * 0.5},0L${-w * 0.42},${w * 0.72}L${-w * 0.23},${w}H${w * 0.23}L${w * 0.42},${w * 0.72}L${w * 0.5},0Z`} strokeLinejoin="round"
            style={{ fill: "var(--flower-fill)", stroke: color, strokeWidth: (on ? 2 : 1.25) / s }} />
          <circle cy={w / 2} r={w * 0.22} style={{ fill: "var(--flower)" }} />
        </g>
        {id <= 2 && <Label x={m.deg === 0 ? m.x + clear + 8 / s : 8 / s} y={m.deg === 0 ? 18 / s : m.y - clear - 8 / s} s={s} color={on ? color : undefined} strong={on}>Flower {id}</Label>}
      </g>
    );
  });
}

/** Trip lines, then shot marks; the selected trip comes last in both, with its swept band and chevrons. */
const Trips = memo(function Trips({ project, sim, tm, selTrip, s }: Layer) {
  const { field, robot } = project;
  const paths = useMemo(() => tripPaths(project, sim, tm).map(p => ({ ...p, d: polyD(p.pts) })), [project, sim, tm]);
  const last = <T extends { trip: number | null }>(list: T[]) => [...list.filter(p => p.trip !== selTrip), ...list.filter(p => p.trip === selTrip)];
  const line = { fill: "none", strokeLinecap: "round", strokeLinejoin: "round" } as const;
  const chosen = paths.filter(p => p.trip === selTrip);
  const tag = 20 / s;
  // Shots from the same spot line their tags up instead of stacking them.
  const shots = shotMarks(project, sim, tm).map((m, i, all) => ({ ...m, shift: all.slice(0, i).filter(o => Math.hypot(o.at.x - m.at.x, o.at.y - m.at.y) < tag).length * 24 / s }));
  return (
    <>
      {/* One path for the whole band, so it doesn't darken where steps meet. */}
      {chosen.length > 0 && <path d={chosen.map(p => p.d).join(" ")} {...line} style={{ stroke: tripColor(project, selTrip!), strokeOpacity: "var(--trip-band)", strokeWidth: robot.width }} />}
      {last(paths).map(p => {
        const on = p.trip === selTrip;
        return <path key={p.stepId} d={p.d} {...line} style={{ stroke: tripColor(project, p.trip), strokeOpacity: on ? 1 : "var(--trip-quiet)", strokeWidth: (on ? 3.5 : 2) / s }} />;
      })}
      {chosen.flatMap(p => chevrons(p.pts, 64 / s, 20 / s).map((c, i) => (
        <path key={`${p.stepId}${i}`} d={`M${-5 / s},${-5 / s}L0,0L${-5 / s},${5 / s}`} transform={`translate(${c.x} ${c.y}) rotate(${c.deg})`} {...line} style={{ stroke: tripColor(project, p.trip), strokeWidth: 2.25 / s }} />
      )))}
      {last(shots).map(({ stepId, trip, at, cell, shift }) => {
        const on = trip === selTrip, color = tripColor(project, trip), to = cell === "A" ? field.cellA : field.cellB;
        const edge = cellEdge(at, to);
        return (
          <g key={stepId}>
            <line x1={at.x} y1={at.y} x2={edge.x} y2={edge.y} strokeDasharray={`${2 / s} ${4 / s}`} style={{ stroke: color, strokeWidth: (on ? 1.5 : 1.25) / s }} />
            <circle cx={at.x} cy={at.y} r={(on ? 7 : 5) / s} style={{ fill: "var(--mark-fill)", stroke: color, strokeOpacity: on ? 1 : "var(--trip-quiet)", strokeWidth: (on ? 2 : 1.5) / s }} />
            <g transform={`translate(${at.x + 200 + shift} ${at.y - 200})`}>
              <rect width={tag} height={tag} rx={5 / s} style={{ fill: color }} />
              <text x={tag / 2} y={tag / 2 + 4.6 / s} fontSize={13 / s} fontWeight={500} textAnchor="middle" style={{ fill: "var(--on-trip)" }}>{trip}</text>
            </g>
          </g>
        );
      })}
    </>
  );
});

/** Where the robot will be when the step being added starts. */
function NewStep({ at, t, project, s }: { at: Pose; t: number; project: Project; s: number }) {
  const left = at.x > project.field.size * 0.6; // keep the chip over the field
  return (
    <g style={{ color: "var(--ink)", pointerEvents: "none" }}>
      <Robot ghost {...at} size={project.robot} s={s} />
      <foreignObject width={240} height={24} transform={`translate(${at.x + (left ? -320 : 320)} ${at.y - 120}) scale(${1 / s})`} x={left ? -240 : 0} style={{ textAlign: left ? "right" : "left" }}>
        <span className="chip ink-chip">New step starts here <span className="num">{(t / 1000).toFixed(1)} s</span></span>
      </foreignObject>
    </g>
  );
}

/** Where the robot goes when time runs out. */
function Park({ project: { park, robot }, sim, s }: Pick<Layer, "project" | "sim" | "s">) {
  const trail = sim.trails.get("forcePark");
  return (
    <>
      {trail && <path d={polyD(trail)} fill="none" strokeLinecap="round" strokeDasharray={`${1 / s} ${5 / s}`} style={{ stroke: "var(--park)", strokeWidth: 2 / s }} />}
      <g style={{ color: "var(--park)" }}><Robot ghost {...park} size={robot} s={s} /></g>
      <Label x={park.x - 230} y={park.y + robot.width / 2 + 18 / s} s={s}>Park</Label>
    </>
  );
}
