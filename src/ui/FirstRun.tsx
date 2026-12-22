import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { flushSync } from "react-dom";
import type { Vec } from "../field/geom";
import type { Pose } from "../model/types";
import { listAutos } from "../store/library";
import { useFieldSpace } from "./Field";
import { frameAt, robotState, turretDeg } from "./fieldGeom";
import { Icon } from "./Icon";
import { Robot } from "./Robot";
import { CHECKLIST, placeStart, reachOf, startPresets } from "./start";
import { Button, Key, Seg } from "./ui";
import { store, useSession } from "./useSession";

const SLOP = 3;             // px: a press that moves less is a click
const GAP = 12, CHIP = { width: 224, height: 24 }; // px, from the robot to its label, and the label at its widest

/** What is asked of a new auto, above the field. */
export const Ask = () => <div className="ask"><h1>Where does the robot start?</h1><p>Click a start spot, or drag the robot along your wall</p></div>;

/** In place of the steps, until the robot is on the field. */
export function FirstSteps() {
  const { project, apply } = useSession();
  return (
    <aside className="left">
      <div className="pad first">
        <h2>Alliance</h2>
        <Seg label="Alliance" value={project.alliance} onChange={alliance => apply(p => ({ ...p, alliance }))}
          options={[{ value: "RED", label: <><span className="swatch" style={{ background: "var(--tape-red)" }} />Red</> }, { value: "BLUE", label: <><span className="swatch" style={{ background: "var(--tape-blue)" }} />Blue</> }]} />
        <h2>Start pose</h2>
        <div className="unplaced"><Icon name="pin" />Not placed</div>
        <h2>Steps<span className="num">0.0 s</span></h2>
        <p>Steps appear here once the robot is on the field</p>
      </div>
      <div className="addbar">
        <Button className="lg" disabled><Icon name="plus" />Add step<Key>A</Key></Button>
        <div className="hint">Place the robot first</div>
      </div>
    </aside>
  );
}

/** What is left to do on an auto made just now. */
export function Checklist() {
  const { project, guide, placing, libraryVersion } = useSession();
  const others = useMemo(() => listAutos(store).some(a => a.id !== project.id), [project.id, libraryVersion]);
  if (!guide) return null;
  const now = guide.indexOf(false);
  return (
    <>
      <section className="sect guide">
        <h3>{others ? "New auto" : "Your first auto"}</h3>
        <ol>{CHECKLIST.map((label, i) => (
          <li key={label} className={guide[i] ? "done" : i === now ? "now" : undefined} aria-current={i === now ? "step" : undefined}>
            <span className="dot" role="img" aria-label={guide[i] ? "Done" : "To do"}>{guide[i] && <Icon name="check" size={14} />}</span>{label}
          </li>
        ))}</ol>
      </section>
      {placing && (
        <section className="sect">
          <h3>Placing</h3>
          <div className="kv"><span>Rotate 90°</span><Key>R</Key></div>
          <div className="kv"><span>Snap off</span><Key>Shift</Key></div>
          <p className="aside">The two spots are only places to begin, not official positions. You can type exact numbers afterwards.</p>
        </section>
      )}
    </>
  );
}

interface Drag { pointer: number; from: Vec; grab: Vec; was: number; moved: boolean }

/** The start spots, and the robot to drag to a place of its own. A child of `Field`. */
export function PlaceStart() {
  const { project, sim, tool, turn, place } = useSession(), { field, robot } = project;
  const { s, toField } = useFieldSpace(), px = (v: number) => v / s;
  const presets = useMemo(() => startPresets(field, robot, turn), [field, robot, turn]);
  const [at, setAt] = useState<number | Vec>(0); // the spot the robot shows at, or where it is being dragged
  const [free, setFree] = useState(false), [near, setNear] = useState(false);
  const drag = useRef<Drag | null>(null);
  const poseOf = (to: number | Vec, loose = free): Pose => typeof to === "number" ? presets[to]!.pose : placeStart(to, turn, field, robot, !loose);
  const pose = poseOf(at), reach = reachOf(turn, robot);

  const target = (e: PointerEvent, { grab }: Drag): Vec => { const p = toField({ x: e.clientX, y: e.clientY }); return { x: p.x + grab.x, y: p.y + grab.y }; };
  const cancel = () => { if (drag.current) { setAt(drag.current.was); drag.current = null; } };
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || drag.current || typeof at !== "number") return;
    const p = toField({ x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointer: e.pointerId, from: { x: e.clientX, y: e.clientY }, grab: { x: pose.x - p.x, y: pose.y - p.y }, was: at, moved: false };
  };
  const mine = (fn: (e: PointerEvent, d: Drag) => void) => (e: PointerEvent) => { const d = drag.current; if (d && d.pointer === e.pointerId) fn(e, d); };
  const grip = {
    onPointerDown: onDown,
    onPointerMove: mine((e, d) => {
      if (!(e.buttons & 1)) return cancel(); // the release was lost
      if (!d.moved && Math.hypot(e.clientX - d.from.x, e.clientY - d.from.y) < SLOP) return;
      d.moved = true;
      setFree(e.shiftKey);
      setAt(target(e, d));
    }),
    onPointerUp: mine((e, d) => { drag.current = null; place(d.moved ? poseOf(target(e, d), e.shiftKey) : pose); }),
    onLostPointerCapture: mine(cancel),
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Shift") setFree(e.type === "keydown");
      if (e.key === "Escape" && drag.current) { e.preventDefault(); cancel(); }
    };
    addEventListener("keydown", onKey, true);
    addEventListener("keyup", onKey, true);
    return () => { removeEventListener("keydown", onKey, true); removeEventListener("keyup", onKey, true); };
  });

  /** Beside a pose, on the side of it that has room: the y of a label's top. */
  const beside = (p: Pose) => p.y - reach.y < px(CHIP.height + 2 * GAP) ? p.y + reach.y + px(GAP) : p.y - reach.y - px(GAP + CHIP.height);
  const box = (grow: number) => ({ x: -robot.length / 2 - grow, y: -robot.width / 2 - grow, width: robot.length + 2 * grow, height: robot.width + 2 * grow, rx: 34 + grow });
  const label = presets.find(q => q.pose.x === pose.x && q.pose.y === pose.y)?.label ?? "Start";
  return (
    <g pointerEvents={tool === "select" ? undefined : "none"}>
      <rect className="veil" x={field.midlineX} width={field.size - field.midlineX} height={field.size} />
      {presets.map(({ label, pose: p }, i) => (
        <g key={label} role="button" tabIndex={0} aria-label={`Start spot: ${label}`} className="spot"
          // Hover and Tab bring the robot here, at once; a finger or a pen only taps. During a press it would come between the press and its click, and Chrome sends a mouse's enter during a pen's.
          onPointerEnter={e => { if (!e.buttons && e.pointerType === "mouse") flushSync(() => setAt(i)); }} onClick={() => place(p)}
          onFocus={e => { if (e.currentTarget.matches(":focus-visible")) { setAt(i); setNear(true); } }} onBlur={() => setNear(false)}
          onKeyDown={e => {
            if ((e.key !== "Enter" && e.key !== " ") || e.repeat) return;
            e.preventDefault();
            place(p);
            setTimeout(() => document.querySelector<HTMLElement>(".addbar .btn")?.focus()); // this spot is gone: on to the next thing to do
          }}>
          <g transform={`translate(${p.x} ${p.y}) rotate(${p.deg})`}><rect {...box(0)} strokeDasharray={`${px(5)} ${px(4)}`} style={{ strokeWidth: px(1.25) }} /></g>
          {at !== i && <text x={p.x} y={beside(p) + px(16.5)} fontSize={px(13)} textAnchor="middle">{label}</text>}
        </g>
      ))}
      <g className="mover" {...grip} onPointerEnter={() => setNear(true)} onPointerLeave={() => setNear(false)}>
        <Robot {...pose} size={robot} state={robotState(frameAt(sim, 0))} turret={turretDeg(pose, pose.y > field.size / 2 ? field.cellA : field.cellB)} s={s} />
        {(near || typeof at !== "number") && <g transform={`translate(${pose.x} ${pose.y}) rotate(${pose.deg})`}><rect {...box(px(2.5))} fill="none" style={{ stroke: "var(--ink)", strokeWidth: px(1.5) }} /></g>}
      </g>
      <foreignObject className="start-chip" {...CHIP} x={-CHIP.width / 2} transform={`translate(${Math.max(pose.x, px(CHIP.width / 2))} ${beside(pose)}) scale(${1 / s})`}>
        <span className="chip ink-chip">{label}<span className="num">{Math.round(pose.x)}, {Math.round(pose.y)} · {pose.deg}°</span></span>
      </foreignObject>
    </g>
  );
}
