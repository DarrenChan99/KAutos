import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { Vec } from "../field/geom";
import { addPollen, movePollen, removePollen } from "../model/project";
import { useFieldSpace } from "./Field";
import { useSession } from "./useSession";

// On screen, in px.
const HIT = 24;  // across a ball, at least
const SLOP = 4;  // a press that moves less is a click

/** `i`: the ball that was pressed, or null for the empty field. `fast`: the second click of a double-click. */
interface Press { pointer: number; i: number | null; from: Vec; grab: Vec; moved: boolean; fast: boolean }

/** A click adds pollen, a drag moves it and a click on it takes it away. A child of `Field`, while its tool is on. */
export function PollenEditor() {
  const { project, apply, commit, discard } = useSession();
  const { s, toField } = useFieldSpace(), { size, ballDiameter } = project.field;
  const pollen = project.pollen ?? [], r = Math.max(ballDiameter / 2 + 4 / s, HIT / 2 / s);
  const press = useRef<Press | null>(null), root = useRef<SVGGElement>(null), last = useRef({ t: 0, x: 0, y: 0 });
  const [held, setHeld] = useState<number | null>(null);

  const client = (e: PointerEvent): Vec => ({ x: e.clientX, y: e.clientY });
  const onDown = (e: PointerEvent, i: number | null) => {
    if (e.button !== 0 || press.current) return;
    e.stopPropagation();
    const from = client(e), p = toField(from), ball = i === null ? p : pollen[i]!, was = last.current;
    root.current!.setPointerCapture(e.pointerId);
    press.current = { pointer: e.pointerId, i, from, grab: { x: ball.x - p.x, y: ball.y - p.y }, moved: false, fast: e.timeStamp - was.t < 400 && Math.hypot(from.x - was.x, from.y - was.y) < HIT };
    last.current = { t: e.timeStamp, ...from };
    setHeld(i);
  };
  const letGo = () => { press.current = null; setHeld(null); };
  const onMove = (e: PointerEvent) => {
    const d = press.current;
    if (!d || d.pointer !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.from.x, e.clientY - d.from.y) < SLOP) return;
    d.moved = true;
    const { i, grab } = d, p = toField(client(e));
    if (i !== null && pollen[i]) apply(q => movePollen(q, i, { x: p.x + grab.x, y: p.y + grab.y }), "live");
  };
  const onUp = (e: PointerEvent) => {
    const d = press.current;
    if (!d || d.pointer !== e.pointerId) return;
    if (d.i !== null && d.moved) commit();
    else if (d.i === null) { const at = toField(d.from); if (at.x >= 0 && at.y >= 0 && at.x <= size && at.y <= size) apply(q => addPollen(q, at)); }
    else if (!d.fast) apply(q => removePollen(q, d.i!)); // a double-click must not take away what it just added
    letGo();
  };

  // Esc puts back what is being dragged.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && press.current) { e.preventDefault(); e.stopImmediatePropagation(); letGo(); discard(); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  });

  return (
    <g ref={root} data-overlay={held === null ? undefined : "" /* a drag owns the keys */} onPointerMove={onMove} onPointerUp={onUp} onLostPointerCapture={() => { if (press.current) { commit(); letGo(); } }}>
      <rect className="drawpad" x={-5 * size} y={-5 * size} width={11 * size} height={11 * size} fill="transparent" onPointerDown={e => onDown(e, null)} />
      {pollen.map((b, i) => (
        <g key={i} className={i === held ? "pollen on" : "pollen"} onPointerDown={e => onDown(e, i)}>
          <circle cx={b.x} cy={b.y} r={r} fill="transparent" />
          <circle cx={b.x} cy={b.y} r={ballDiameter / 2} style={{ fill: "var(--ball)", stroke: "var(--text)", strokeWidth: 1.5 / s }} />
        </g>
      ))}
    </g>
  );
}
