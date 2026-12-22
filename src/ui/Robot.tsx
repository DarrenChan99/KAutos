import { useId } from "react";
import { wrapDeg } from "../field/geom";
import { TEAM_NUMBER } from "../field/robot";
import type { RobotState } from "./fieldGeom";

type Props = { x: number; y: number; deg: number; size: { length: number; width: number }; s: number } & ({ ghost: true } | { ghost?: false; state: RobotState; turret: number });

const c = (name: string) => `var(--robot-${name})`;
const MIN_TEXT_PX = 9;

/**
 * Top view in mm, ported from design v4 `KF.robot()`. Local frame: +x = front (intake A, heading notch), −x = back
 * (intake B and flower arm). Drawn for a 504 × 337 footprint and stretched to `size`, except the turret, which must point true. `s` is px per mm.
 * A ghost is only the dashed footprint, in the parent's `color`.
 */
export function Robot(props: Props) {
  const { x, y, deg, size, s } = props, sx = size.length / 504, sy = size.width / 337, k = Math.min(sx, sy);
  return (
    <g transform={`translate(${x} ${y}) rotate(${deg}) scale(${sx} ${sy})`}>
      {props.ghost
        ? <rect x={-252} y={-168.5} width={504} height={337} rx={34} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth={1} strokeDasharray="4 3" />
        : <Body state={props.state} turret={props.turret} even={`scale(${k / sx} ${k / sy})`} s={s} upsideDown={Math.abs(wrapDeg(deg)) > 90} />}
    </g>
  );
}

/** `even` undoes the uneven part of the stretch. */
function Body({ state, turret, even, s, upsideDown }: { state: RobotState; turret: number; even: string; s: number; upsideDown: boolean }) {
  const id = useId();
  const px = (v: number) => v / s; // screen px → mm, for detail that must stay visible at any zoom
  const rim = { stroke: c("rim"), strokeWidth: px(1) };
  return (
    <>
      <defs>
        <filter id={`${id}a`} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation={Math.max(6, px(2))} /></filter>
        <filter id={`${id}b`} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation={Math.max(3, px(0.6))} /></filter>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" style={{ stopColor: c("plate") }} /><stop offset="1" style={{ stopColor: c("chassis") }} /></linearGradient>
      </defs>
      <g filter={`url(#${id}a)`} transform="translate(14 22)"><rect x={-200} y={-168.5} width={400} height={337} rx={34} style={{ fill: c("shadow") }} /></g>
      <Intake front down={state.front === "down"} px={px} />
      <Intake down={state.back === "down"} px={px} />
      <rect x={-186} y={-168.5} width={372} height={337} rx={34} style={{ fill: c("chassis") }} />
      <rect x={-172} y={-138} width={344} height={276} rx={22} fill={`url(#${id}g)`} style={rim} />
      {[-1, 1].map(side => <NumberPlate key={side} cy={side * 151.5} s={s} upsideDown={upsideDown} />)}
      <path d="M178,0 L146,-26 L146,26 Z" style={{ fill: c("metal") }} />
      <g transform={`translate(5.6 0) ${even}`}>
        <circle r={66} style={{ fill: c("housing"), stroke: c("metal-2"), strokeWidth: px(1) }} />
        <line x2={104} transform={`rotate(${turret})`} style={{ stroke: c("metal"), strokeWidth: Math.max(22, px(3)) }} strokeLinecap="round" />
        <circle r={28} style={{ fill: c("metal") }} />
      </g>
      <FlowerArm pos={state.arm} px={px} shadow={`url(#${id}b)`} />
    </>
  );
}

/** The number is dropped once it would be too small to read. */
function NumberPlate({ cy, s, upsideDown }: { cy: number; s: number; upsideDown: boolean }) {
  const h = 34, size = 32;
  return (
    <g transform={`translate(0 ${cy})`}>
      <rect x={-120} y={-h / 2} width={240} height={h} rx={6} style={{ fill: c("plate-accent") }} />
      {size * s >= MIN_TEXT_PX && (
        <text transform={upsideDown ? "rotate(180)" : undefined} y={size * 0.36} textAnchor="middle" fontSize={size} fontWeight={600} letterSpacing={3} style={{ fill: c("housing") }}>{TEAM_NUMBER}</text>
      )}
    </g>
  );
}

type Px = (v: number) => number;

/** Lowered: a dark housing out to the envelope edge, with rollers. Raised: a hollow outline, pulled in. */
function Intake({ front = false, down, px }: { front?: boolean; down: boolean; px: Px }) {
  if (!down) return <rect x={front ? 188 : -226} y={-150} width={38} height={300} rx={14} fill="none" style={{ stroke: c("metal-2"), strokeWidth: Math.max(9, px(1.5)) }} />;
  const u0 = front ? 190 : -252, w = 62;
  return (
    <>
      <rect x={u0} y={-160} width={w} height={320} rx={18} style={{ fill: c("housing"), stroke: c("rim"), strokeWidth: px(1) }} />
      {[0.3, 0.7].map(k => <line key={k} x1={u0 + w * k} x2={u0 + w * k} y1={-138} y2={138} strokeLinecap="round" opacity={0.85} style={{ stroke: c("metal"), strokeWidth: Math.max(10, px(1.25)) }} />)}
    </>
  );
}

/** Up: stowed flat across the plate. Hover: hollow paddle with a shadow, off the floor. Down: solid paddle and a contact bar. */
function FlowerArm({ pos, px, shadow }: { pos: RobotState["arm"]; px: Px; shadow: string }) {
  const metal = { fill: c("metal") }, shaded = { fill: c("metal-2") };
  const pivot = -128, h = Math.max(26, px(3.5));
  const link = (from: number) => <rect x={from} y={-h / 2} width={pivot - from} height={h} rx={h / 2} style={shaded} />;
  const paddle = { x: -232, y: -84, width: 48, height: 168, rx: 14 };
  return (
    <>
      {pos === "up" && <rect x={-160} y={-84} width={30} height={168} rx={12} style={shaded} />}
      {pos === "hover" && <>
        <g filter={shadow} transform="translate(20 22)"><rect {...paddle} style={{ fill: c("shadow") }} /></g>
        {link(-206)}
        <rect {...paddle} style={{ fill: c("housing"), stroke: c("metal"), strokeWidth: Math.max(14, px(2)) }} />
      </>}
      {pos === "down" && <>
        {link(-226)}
        <rect x={-252} y={-84} width={50} height={168} rx={12} style={metal} />
        <rect x={-252} y={-150} width={Math.max(14, px(2))} height={300} rx={6} style={metal} />
      </>}
      <circle cx={pivot} r={18} style={metal} />
    </>
  );
}
