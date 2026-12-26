import type { RobotState } from "./fieldGeom";

type Props = { x: number; y: number; deg: number; size: { length: number; width: number }; s: number } & ({ ghost: true } | { ghost?: false; state: RobotState; turret: number });

const c = (name: string) => `var(--robot-${name})`;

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
        ? <rect x={-252} y={-168.5} width={504} height={337} rx={34} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth={1.25} strokeLinecap="round" strokeDasharray="3 5" />
        : <Body state={props.state} turret={props.turret} even={`scale(${k / sx} ${k / sy})`} s={s} />}
    </g>
  );
}

/** `even` undoes the uneven part of the stretch. */
function Body({ state, turret, even, s }: { state: RobotState; turret: number; even: string; s: number }) {
  const px = (v: number) => v / s; // screen px → mm, for detail that must stay visible at any zoom
  return (
    <>
      <Intake front down={state.front === "down"} px={px} />
      <Intake down={state.back === "down"} px={px} />
      <rect x={-190} y={-168.5} width={380} height={337} rx={40} style={{ fill: c("chassis") }} />
      {[-1, 1].map(side => <rect key={side} x={-120} y={side * 153.5 - 15} width={240} height={30} rx={15} style={{ fill: c("accent") }} />)}
      <path d="M172,0 L148,-20 L148,20 Z" strokeLinejoin="round" style={{ fill: c("metal"), stroke: c("metal"), strokeWidth: 8 }} />
      <g transform={`translate(5.6 0) ${even}`}>
        <circle r={66} style={{ fill: c("turret") }} />
        <line x2={96} transform={`rotate(${turret})`} style={{ stroke: c("metal"), strokeWidth: Math.max(20, px(3)) }} strokeLinecap="round" />
        <circle r={27} style={{ fill: c("metal") }} />
      </g>
      <FlowerArm pos={state.arm} px={px} />
    </>
  );
}

type Px = (v: number) => number;

/** Lowered: a dark housing out to the envelope edge, with rollers. Raised: a hollow outline, pulled in. */
function Intake({ front = false, down, px }: { front?: boolean; down: boolean; px: Px }) {
  if (!down) return <rect x={front ? 188 : -226} y={-150} width={38} height={300} rx={14} fill="none" style={{ stroke: c("metal-2"), strokeWidth: Math.max(9, px(1.5)) }} />;
  const u0 = front ? 193 : -249, w = 56;
  return (
    <>
      <rect x={u0} y={-157} width={w} height={314} rx={18} style={{ fill: c("housing"), stroke: c("rim"), strokeWidth: px(1.25) }} />
      {[0.32, 0.68].map(k => <line key={k} x1={u0 + w * k} x2={u0 + w * k} y1={-128} y2={128} strokeLinecap="round" style={{ stroke: c("rim"), strokeWidth: Math.max(7, px(1.25)) }} />)}
    </>
  );
}

/** Up: stowed flat across the plate. Hover: hollow paddle, off the floor. Down: solid paddle. */
function FlowerArm({ pos, px }: { pos: RobotState["arm"]; px: Px }) {
  const metal = { fill: c("metal") }, shaded = { fill: c("metal-2") };
  const pivot = -128, h = Math.max(22, px(3.5));
  const link = (from: number) => <rect x={from} y={-h / 2} width={pivot - from} height={h} rx={h / 2} style={shaded} />;
  const paddle = { x: -232, y: -84, width: 48, height: 168, rx: 14 };
  return (
    <>
      {pos === "up" && <rect x={-160} y={-84} width={30} height={168} rx={12} style={shaded} />}
      {pos === "hover" && <>
        {link(-206)}
        <rect {...paddle} style={{ fill: c("housing"), stroke: c("metal"), strokeWidth: Math.max(14, px(2)) }} />
      </>}
      {pos === "down" && <>
        {link(-226)}
        <rect x={-248} y={-84} width={36} height={168} rx={14} style={metal} />
      </>}
    </>
  );
}
