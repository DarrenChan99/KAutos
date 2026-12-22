import { useMemo, type CSSProperties, type ReactNode } from "react";
import { driveTimeoutMs, limitOf } from "../export/values";
import { samePose } from "../export/fmt";
import { wrapDeg } from "../field/geom";
import { addsLoop, INTAKE_MS, LIMITS, LOOK_TIMEOUT_MS, overBefore, posesOf, updateStep, findStep, validateProjectName, validateStepName } from "../model/project";
import { neighbours, resolveDeps } from "../model/deps";
import { withCause, withMiss, without, PLAN, type Cause, type Outcome } from "../sim/outcomes";
import { trips } from "../model/trips";
import type { After, Branching, Pose, Project, Step, Waypoint } from "../model/types";
import { DEFAULT_INTAKE_POSE } from "../sim/build";
import type { SimResult } from "../sim/simulate";
import { frameAt, poseAt, tripColor } from "./fieldGeom";
import { plural, sideCondition } from "../sim/words";
import { sideName } from "./labels";
import { fmtMm, fmtNum, fmtS, pathLength, type Range } from "./format";
import { pickReason, startPose, swapKind, swapProblem } from "./branch";
import { Checklist } from "./FirstRun";
import { putDown } from "./session";
import { Icon } from "./Icon";
import { NumField, TextField } from "./NumField";
import { problemsIn, type Problem } from "./problems";
import type { Sel } from "./session";
import { placeInTrip, shownSide, startOf } from "./tree";
import { Button, Disclosure, Seg, Stepper } from "./ui";
import { END_MS, useSession } from "./useSession";

const MS: Range = LIMITS.ms;
const CELLS = [{ value: "A", label: "Cell A" }, { value: "B", label: "Cell B" }] as const;
const SIDES = [{ value: "front", label: "Front" }, { value: "back", label: "Back" }] as const;

interface Edit { project: Project; sim: SimResult; list: Outcome[]; apply: (fn: (p: Project) => Project) => void; select: (s: Sel) => void; showSide: (s: Branching, side: "a" | "b" | null) => void; test: Cause[] | null; startTest: (cause: Cause[]) => void; problems: Problem[] }
type Of<K extends Step["kind"]> = Extract<Step, { kind: K }>;

export function Inspector() {
  const { project, sim, sel, save, t, apply, select, showSide, tool, test, startTest, problems, outcomes, fresh, placing } = useSession();
  const nameError = typeof save === "object" && save.rename ? save.error : null;
  // Kept as one element, so playing doesn't redraw it. `apply` and `select` work on current state.
  const panel = useMemo(() => {
    const edit: Edit = { project, sim, list: fresh ? outcomes!.list : [], apply, select, showSide, test, startTest, problems };
    if (sel.kind === "start") return <StartPanel {...edit} />;
    const step = sel.kind === "none" ? undefined : findStep(project, sel.id)?.step;
    if (step?.kind === "drive" && sel.kind === "waypoint") return <PointPanel key={`${step.id}:${sel.index}`} {...edit} step={step} index={sel.index} />;
    if (step) return <StepPanel key={step.id} {...edit} step={step} drawing={tool === "draw"} />;
    return (
      <>
        <Head title={project.name}>Select a step to edit it</Head>
        <Sect><TextField key={project.id} label="Name" value={project.name} check={validateProjectName} error={nameError} onCommit={name => apply(p => ({ ...p, name }))} /></Sect>
        <Checklist />
      </>
    );
  }, [project, sim, sel, nameError, tool, test, problems, outcomes, fresh]);
  return (
    <aside className="right" aria-label="Inspector">
      <div className="scroll">{placing ? <Checklist /> : <>{panel}<Readouts project={project} sim={sim} t={t} /></>}</div>
    </aside>
  );
}

// ---- pieces

const Head = ({ title, color, children }: { title: string; color?: string; children: ReactNode }) => (
  <div className="insp-h">
    <h2 className="title" title={title}>{title}</h2>
    <div className="meta">{color && <span className="swatch" style={{ background: color }} />}<span>{children}</span></div>
  </div>
);
export const Sect = ({ title, children }: { title?: string; children: ReactNode }) => <section className="sect">{title && <h3>{title}</h3>}{children}</section>;
const Fld = ({ label, children }: { label: string; children: ReactNode }) => <div className="fld"><span className="l">{label}</span>{children}</div>;
const Kv = ({ label, children }: { label: string; children: ReactNode }) => <div className="kv"><span>{label}</span>{children}</div>;
const Num = ({ children }: { children: ReactNode }) => <span className="num">{children}</span>;

/** An optional number: empty means the default, which it shows. */
const OptMs = ({ label, value, fallback, range = MS, onChange }: { label: string; value: number | undefined; fallback?: number; range?: Range; onChange: (n: number | undefined) => void }) =>
  <Kv label={label}><NumField label={label} value={value} placeholder={fallback} unit="ms" range={range} onCommit={onChange} onClear={() => onChange(undefined)} /></Kv>;

function PoseFields({ name = "", value, size, onChange }: { name?: string; value: Pose; size: number; onChange: (p: Pose) => void }) {
  const mm = { unit: "mm", range: { min: 0, max: size }, fmt: fmtMm };
  return (
    <div className="fields">
      <Fld label="X"><NumField label={`${name} X`} value={value.x} {...mm} onCommit={x => onChange({ ...value, x })} /></Fld>
      <Fld label="Y"><NumField label={`${name} Y`} value={value.y} {...mm} onCommit={y => onChange({ ...value, y })} /></Fld>
      <Fld label="Heading"><NumField label={`${name} heading`} value={value.deg} unit="°" fmt={n => fmtNum(n, 1)} onCommit={n => onChange({ ...value, deg: wrapDeg(n) })} /></Fld>
    </div>
  );
}

/** A pose that is worked out unless the step sets its own, which starts from `fallback`. */
const OptPose = ({ label, auto, value, fallback, size, onChange }: { label: string; auto: string; value: Pose | undefined; fallback: Pose; size: number; onChange: (p: Pose | undefined) => void }) => (
  <Fld label={label}>
    <Seg label={label} value={value ? "set" : "auto"} options={[{ value: "auto", label: auto }, { value: "set", label: "Set pose" }]} onChange={v => onChange(v === "set" ? value ?? fallback : undefined)} />
    {value && <PoseFields name={label} value={value} size={size} onChange={onChange} />}
  </Fld>
);

const setter = <S extends Step>(apply: Edit["apply"], step: S) => (params: Partial<S["params"]>) =>
  apply(p => updateStep(p, step.id, s => ({ ...s, params: { ...s.params, ...params } }) as Step));

// ---- a step

function StepHead({ project, step, children }: { project: Project; step: Step; children?: ReactNode }) {
  const tm = trips(project), trip = tm.get(step.id) ?? null, { at, of } = placeInTrip(project, tm, step.id);
  return <Head title={step.name} color={tripColor(project, trip)}>{trip === null ? "Not in a trip" : `Trip ${trip}`}{children ?? (trip !== null && ` · step ${at} of ${of}`)}</Head>;
}

function StepPanel({ step, drawing, ...edit }: Edit & { step: Step; drawing: boolean }) {
  const { project, apply } = edit, { list, parent } = findStep(project, step.id)!, i = list.indexOf(step);
  const start = (after: After) => apply(p => updateStep(p, step.id, s => ({ ...s, after })));
  const { mode } = step.after, custom = mode === "custom" || mode === "none";
  const loops = (after: After) => addsLoop(list, { ...step, after }) ? "The step before waits for this one" : null;
  const more = advanced({ step, ...edit });
  return (
    <>
      <StepHead project={project} step={step}>{drawing ? " · drawing" : undefined}</StepHead>
      <Sect>
        <TextField label="Name" value={step.name} check={name => validateStepName(project, step.id, name)} onCommit={name => apply(p => updateStep(p, step.id, s => ({ ...s, name })))} />
        {i === 0 && !custom ? <Kv label="Starts"><span>{parent ? "Right away" : "At the start"}</span></Kv> : (
          <Fld label="Starts">
            <Seg label="Starts" value={custom ? "custom" : mode} onChange={v => { if (v !== "custom") start({ mode: v }); }}
              options={[{ value: "prev", label: "After previous", off: loops({ mode: "prev" }) }, { value: "withPrev", label: "With previous", off: loops({ mode: "withPrev" }) }, ...(custom ? [{ value: "custom" as const, label: "Custom" }] : [])]} />
          </Fld>
        )}
        <Links list={list} step={step} parent={parent} select={edit.select} />
      </Sect>
      <KindFields step={step} {...edit} />
      {(more || list.length > 1) && (
        <Sect><Disclosure label="Advanced">
          <div className="more">
            {list.length > 1 && <WaitsFor list={list} step={step} onChange={start} />}
            {more}
          </div>
        </Disclosure></Sect>
      )}
    </>
  );
}

/** What this step waits for and what waits for it, each a way there. The first steps inside another wait for that one. */
function Links({ list, step, parent, select }: { list: Step[]; step: Step; parent: Step | null; select: Edit["select"] }) {
  const { waits, starts } = neighbours(list, step.id);
  const row = (label: string, to: Step[]) => to.length > 0 && (
    <div className="links"><span>{label}</span><div>{to.map(s => <button key={s.id} type="button" className="link" title={s.name} onClick={() => select({ kind: "step", id: s.id })}>{s.name}</button>)}</div></div>
  );
  return <>{row("Waits for", waits.length || !parent ? waits : [parent])}{row("Then starts", starts)}</>;
}

/** Any siblings this step waits for. Ticking one turns the start into a custom one. */
function WaitsFor({ list, step, onChange }: { list: Step[]; step: Step; onChange: (a: After) => void }) {
  const ids = resolveDeps(list).get(step.id)!;
  return (
    <Fld label="Waits for">
      <div className="checks" role="group" aria-label="Waits for">
        {list.filter(o => o !== step).map(o => {
          const on = ids.includes(o.id), off = !on && addsLoop(list, { ...step, after: { mode: "custom", ids: [o.id] } });
          const toggle = () => { const next = on ? ids.filter(x => x !== o.id) : [...ids, o.id]; onChange(next.length ? { mode: "custom", ids: next } : { mode: "none" }); };
          return (
            <label key={o.id} className={off ? "check off" : "check"} title={o.name}>
              <input type="checkbox" checked={on} disabled={off} onChange={toggle} /><span className="lbl">{o.name}</span>
              {off && <span className="sec">{o.kind === "intake" && o.params.stopAfter === step.id ? "runs until this ends" : "waits for this"}</span>}
            </label>
          );
        })}
      </div>
    </Fld>
  );
}

function KindFields({ step, ...edit }: Edit & { step: Step }) {
  const { project, sim, apply, test, startTest } = edit;
  switch (step.kind) {
    case "drive": return <><Points step={step} {...edit} /><DriveEnd step={step} project={project} sim={sim} />
      <Sect><Fld label="Follower"><Seg label="Follower" value={step.params.follower} options={[{ value: "adaptive", label: "Adaptive" }, { value: "legacy", label: "Legacy" }]} onChange={follower => setter(apply, step)({ follower })} /></Fld></Sect></>;
    case "shoot": {
      const { target } = step.params, shot = target === "auto" && sim.events.find(e => e.type === "shot" && e.stepId === step.id);
      const fired = sim.launches.filter(l => l.stepId === step.id).length, missed = test?.find(c => c.kind === "miss" && c.stepId === step.id), n = missed?.kind === "miss" ? missed.balls : 0;
      return (
        <>
          <Sect>
            <Fld label="Target"><Seg label="Target" value={target} options={[{ value: "auto", label: "Auto" }, ...CELLS]} onChange={v => setter(apply, step)({ target: v })} /></Fld>
            {shot && <Kv label="Auto picks"><span>Cell {shot.cell}</span></Kv>}
          </Sect>
          <Sect title="Test">
            {fired > 0 ? <Kv label="If it misses"><Stepper label="Balls that miss" value={n} max={fired} of={n === 1 ? "ball" : "balls"} onChange={to => startTest(withMiss(test ?? PLAN, step.id, to))} /></Kv>
              : <p className="sec">{startOf(sim, step.id) === null ? "The run doesn't get to this shot" : "It has no balls to miss"}</p>}
          </Sect>
        </>
      );
    }
    case "intake": return <IntakeFields step={step} {...edit} />;
    case "pivot": {
      const set = setter(apply, step);
      return (
        <Sect>
          <Fld label="Intake"><Seg label="Intake" value={step.params.side} options={[...SIDES]} onChange={side => set({ side })} /></Fld>
          <Fld label="Move"><Seg label="Move" value={step.params.pos} options={[{ value: "up", label: "Up" }, { value: "down", label: "Down" }]} onChange={pos => set({ pos })} /></Fld>
        </Sect>
      );
    }
    case "flower": {
      const set = setter(apply, step);
      return (
        <Sect>
          <Fld label="Flower"><Seg label="Flower" value={step.params.flower} options={[{ value: 1, label: "Flower 1" }, { value: 2, label: "Flower 2" }]} onChange={flower => set({ flower })} /></Fld>
          <Kv label="Intake time"><NumField label="Intake time" value={step.params.intakeTimeMs} unit="ms" range={MS} onCommit={intakeTimeMs => set({ intakeTimeMs })} /></Kv>
        </Sect>
      );
    }
    case "wait": return <Sect><Kv label="Wait for"><NumField label="Wait for" value={step.params.ms} unit="ms" range={MS} onCommit={ms => setter(apply, step)({ ms })} /></Kv></Sect>;
    case "arm": return <Sect><Fld label="Flower arm"><Seg label="Flower arm" value={step.params.pos} options={[{ value: "UP", label: "Up" }, { value: "HOVER", label: "Hover" }, { value: "DOWN", label: "Down" }]} onChange={pos => setter(apply, step)({ pos })} /></Fld></Sect>;
    case "look": return <LookFields step={step} {...edit} />;
    case "section": return <Sect><TextField label="Description" value={step.params.description ?? ""} placeholder="Shown above its Java method" onCommit={text => setter(apply, step)({ description: text.trim() || undefined })} /></Sect>;
    case "pickByHive":
    case "pickBySide": return <BranchFields step={step} {...edit} />;
  }
}

function BranchFields({ step, project, sim, apply, showSide, test, startTest, problems }: Edit & { step: Branching }) {
  const { kind } = step, shown = shownSide(step, sim), reason = pickReason(project, sim, step), span = sim.spans.get(step.id);
  const off = swapProblem(project, step, kind === "pickByHive" ? "pickBySide" : "pickByHive");
  const blind = !!test?.some(c => c.kind === "blind" && c.stepId === step.id), look = sim.picks.get(step.id)?.look;
  const card = (side: "a" | "b") => {
    const on = side === shown, ran = reason && side === sim.chosen.get(step.id), is = sideCondition(step, side), bad = problemsIn(problems, step.branches[side]).length;
    return (
      <button type="button" className={on ? "side on" : "side"} aria-pressed={on} onClick={() => showSide(step, side)}>
        <span className="radio" />
        <span className="t">
          <span>{is[0]!.toUpperCase() + is.slice(1)}</span>
          <span>{plural(step.branches[side].length, "step")}{ran && span?.end != null && ` · ${span.cut ? "cut off" : "ends"} at ${fmtS(span.end)}`}{bad > 0 && <> · <span className="bad-ink">{plural(bad, "problem")}</span></>}</span>
          {ran && <span>{reason.why}</span>}
        </span>
      </button>
    );
  };
  return (
    <>
      <Sect>
        <Fld label="Branch on"><Seg label="Branch on" value={kind} onChange={to => { if (to !== kind) apply(p => updateStep(p, step.id, s => swapKind(s as Branching, to))); }}
          options={[{ value: "pickByHive", label: "HIVE", off: kind === "pickByHive" ? null : off }, { value: "pickBySide", label: "Side", off: kind === "pickBySide" ? null : off }]} /></Fld>
        {step.kind === "pickByHive" && <Fld label="Cell"><Seg label="Cell" value={step.params.cell} options={[...CELLS]} onChange={cell => setter(apply, step)({ cell })} /></Fld>}
      </Sect>
      <Sect title="Sides">
        <div className="sides">{card("a")}{card("b")}</div>
        {!reason && <p className="sec">The run doesn't get to this branch</p>}
        {reason?.clash && <p className="why">Showing {sideName(step, shown)}. {reason.clash}.</p>}
        {step.params.force && <Button className="wide" onClick={() => showSide(step, null)}>Follow the sim</Button>}
      </Sect>
      {(blind || look) && reason && (
        <Sect title="Test">
          <label className="check"><input type="checkbox" checked={blind} onChange={() => startTest(blind ? without(test!, "blind", step.id) : withCause(test ?? PLAN, { kind: "blind", stepId: step.id, look: look! }))} /><span className="lbl">Camera can't see</span></label>
        </Sect>
      )}
    </>
  );
}

function IntakeFields({ step, project, apply }: Edit & { step: Of<"intake"> }) {
  const { list } = findStep(project, step.id)!, { side, stopAfter, timeMs } = step.params, set = setter(apply, step);
  const before = overBefore(list, step);
  const why = (o: Step) => before.has(o.id) ? "ends before this starts"
    : addsLoop(list, { ...step, params: { side, stopAfter: o.id } }) ? "waits for this" : null;
  return (
    <Sect>
      <Fld label="Intake"><Seg label="Intake" value={side} options={[...SIDES, { value: "both", label: "Both" }]} onChange={v => set({ side: v })} /></Fld>
      <Fld label="Stop when">
        <span className="pick"><select className="input" aria-label="Stop when" title={list.find(o => o.id === stopAfter)?.name} value={stopAfter ?? ""} onChange={e => set(e.target.value ? { stopAfter: e.target.value, timeMs: undefined } : { stopAfter: undefined, timeMs: timeMs ?? INTAKE_MS })}>
          <option value="">Its time is up</option>
          {list.filter(o => o !== step).map(o => { const no = why(o); return <option key={o.id} value={o.id} disabled={no !== null}>{no ? `${o.name} (${no})` : `${o.name} ends`}</option>; })}
        </select><Icon name="chev" /></span>
      </Fld>
      {!stopAfter && <Kv label="Run for"><NumField label="Run for" value={timeMs} unit="ms" range={MS} onCommit={n => set({ timeMs: n })} /></Kv>}
    </Sect>
  );
}

function LookFields({ step, project, sim, apply }: Edit & { step: Of<"look"> }) {
  const { cell, timeoutMs } = step.params, set = setter(apply, step), start = startOf(sim, step.id), max = project.robot.hiveLookMaxMm;
  const from = start === null ? null : poseAt(sim, start), to = cell === "A" ? project.field.cellA : project.field.cellB;
  const mm = from && Math.hypot(to.x - from.x, to.y - from.y);
  return (
    <Sect>
      <Fld label="Look at"><Seg label="Look at" value={cell} options={[...CELLS]} onChange={v => set({ cell: v })} /></Fld>
      <OptMs label="Give up after" value={timeoutMs} fallback={LOOK_TIMEOUT_MS} onChange={n => set({ timeoutMs: n })} />
      <Kv label="Distance">{mm === null ? <span className="sec">Not reached</span> : <Num>{Math.round(mm)} mm</Num>}</Kv>
      {mm !== null && mm > max && <p className="why">Too far to trust: the camera can judge the HIVE from {fmtNum(max)} mm or closer.</p>}
    </Sect>
  );
}

/** The rarer fields of a kind, or null when it has none. */
function advanced({ step, project, sim, list, apply }: Edit & { step: Step }): ReactNode {
  const { size } = project.field, { robot } = project;
  const planned = (s: Of<"drive" | "flower">, set: (p: { planStart: Pose | undefined }) => void) => (
    <OptPose label="Plan path from" auto="Simulation" value={s.params.planStart} fallback={startPose(project, sim, s.id)} size={size} onChange={planStart => set({ planStart })} />
  );
  switch (step.kind) {
    case "drive": {
      const set = setter(apply, step), q = step.params, span = sim.spans.get(step.id);
      const limit = limitOf(list, step.id)?.ms ?? (span?.end != null && !span.disabled ? driveTimeoutMs(span.end - span.start) : 15000); // what the Java gets
      return (
        <>
          <OptMs label="Time limit" value={q.timeoutMs} fallback={limit} onChange={n => set({ timeoutMs: n })} />
          <Kv label="Close enough"><NumField label="Close enough" value={q.finalRadiusMm} unit="mm" range={LIMITS.finalRadiusMm} onCommit={finalRadiusMm => set({ finalRadiusMm })} /></Kv>
          <Kv label="Heading within"><NumField label="Heading within" value={q.angleLockDeg} unit="°" range={LIMITS.angleLockDeg} onCommit={angleLockDeg => set({ angleLockDeg })} /></Kv>
          {planned(step, set)}
        </>
      );
    }
    case "shoot": {
      const set = setter(apply, step), q = step.params, ready = q.readyTimeoutMs ?? 1000;
      return (
        <>
          <OptMs label="Wait for shooter" value={q.readyTimeoutMs} fallback={1000} onChange={n => set({ readyTimeoutMs: n })} />
          <OptMs label="Feed time" value={q.shootTimeMs} fallback={robot.shotFeedMs} onChange={n => set({ shootTimeMs: n })} />
          <OptMs label="Shooter ready in" value={q.gateMs} fallback={Math.min(ready, robot.shotGateMs)} range={{ min: 0, max: ready }} onChange={n => set({ gateMs: n })} />
        </>
      );
    }
    case "intake": return step.params.stopAfter ? <OptMs label="At most" value={step.params.timeMs} onChange={n => setter(apply, step)({ timeMs: n })} /> : null;
    case "flower": {
      const set = setter(apply, step), q = step.params;
      return (
        <>
          <Fld label="Lower"><Seg label="Lower" value={q.flowerSideOnly ? "one" : "both"} options={[{ value: "one", label: "Flower side" }, { value: "both", label: "Both intakes" }]} onChange={v => set({ flowerSideOnly: v === "one" })} /></Fld>
          <OptPose label="Intake pose" auto="Default" value={q.intakePose} fallback={DEFAULT_INTAKE_POSE[q.flower]} size={size} onChange={intakePose => set({ intakePose })} />
          {planned(step, set)}
        </>
      );
    }
    case "arm": {
      const set = setter(apply, step);
      return (
        <>
          <OptMs label="Wait before" value={step.params.waitBeforeMs} fallback={0} onChange={n => set({ waitBeforeMs: n })} />
          <OptMs label="Wait after" value={step.params.waitAfterMs} fallback={0} onChange={n => set({ waitAfterMs: n })} />
        </>
      );
    }
    default: return null;
  }
}

// ---- a drive's points

function Points({ step, project, select, at }: Edit & { step: Of<"drive">; at?: number }) {
  const { waypoints } = step.params, color = tripColor(project, trips(project).get(step.id) ?? null);
  return (
    <Sect title="Points">
      {waypoints.length === 0 ? <p className="sec">No points yet</p> : (
        <div className="pts" style={{ "--c": color } as CSSProperties}>
          <div className="head"><span /><span>X mm</span><span>Y mm</span></div>
          {waypoints.map((w, i) => (
            <button key={i} type="button" className={i === at ? "on" : ""} aria-pressed={i === at} aria-label={`Point ${i + 1}: ${fmtMm(w.x)}, ${fmtMm(w.y)}`}
              onClick={() => select(i === at ? { kind: "step", id: step.id } : { kind: "waypoint", id: step.id, index: i })}>
              <span>{i + 1}</span><span>{fmtMm(w.x)}</span><span>{fmtMm(w.y)}</span>
            </button>
          ))}
        </div>
      )}
    </Sect>
  );
}

function DriveEnd({ step, project, sim }: { step: Of<"drive">; project: Project; sim: SimResult }) {
  const { waypoints } = step.params, last = waypoints.at(-1), span = sim.spans.get(step.id);
  if (!last) return null;
  const ms = span && !span.disabled ? (span.end ?? sim.forceParkT) - span.start : null, cut = span?.timedOut ? "timed out" : span?.cut ? "cut off" : null;
  return (
    <Sect title="End">
      <Kv label="Heading"><Num>{fmtNum(last.deg, 1)}°</Num></Kv>
      <Kv label="Length"><Num>{Math.round(pathLength(startPose(project, sim, step.id), waypoints))} mm</Num></Kv>
      <Kv label="Drive time"><span className={cut ? "bad-ink" : undefined}><Num>{ms === null ? "—" : `≈ ${fmtS(ms)}`}</Num>{cut && `, ${cut}`}</span></Kv>
    </Sect>
  );
}

/** The saved pose a point is on. A tag whose pose has moved away no longer counts, as in the export. */
function snapped(p: Project, w: Waypoint): string | null {
  const at = posesOf(p).find(q => q.name === w.pose);
  return at && samePose(at, w) ? w.pose! : null;
}

function PointPanel({ step, index, ...edit }: Edit & { step: Of<"drive">; index: number }) {
  const { project, apply, select } = edit, { waypoints } = step.params, w = waypoints[index]!, pose = snapped(project, w);
  const set = (points: Waypoint[]) => setter(apply, step)({ waypoints: points });
  return (
    <>
      <StepHead project={project} step={step}> · point {index + 1} of {waypoints.length}</StepHead>
      <Sect title={`Point ${index + 1}`}>
        <PoseFields name={`Point ${index + 1}`} value={w} size={project.field.size} onChange={({ x, y, deg }) => set(waypoints.map((o, i) => i === index ? { x, y, deg } : o))} />
        {pose && <Kv label="Snaps to"><span className="end" title={pose}>{pose}</span></Kv>}
        <Button className="wide" onClick={() => { set(waypoints.filter((_, i) => i !== index)); select({ kind: "step", id: step.id }); }}>Delete point</Button>
      </Sect>
      <Points step={step} at={index} {...edit} />
      <DriveEnd step={step} project={project} sim={edit.sim} />
    </>
  );
}

// ---- the start

function StartPanel({ project, apply }: Edit) {
  const { alliance, start, park, forceParkMsLeft, startDelayMs, field } = project, set = (part: Partial<Project>) => apply(p => ({ ...p, ...part }));
  return (
    <>
      <Head title="Start" color={alliance === "RED" ? "var(--tape-red)" : "var(--tape-blue)"}>{alliance === "RED" ? "Red alliance" : "Blue alliance"}</Head>
      <Sect><Fld label="Alliance"><Seg label="Alliance" value={alliance} options={[{ value: "RED", label: "Red" }, { value: "BLUE", label: "Blue" }]} onChange={v => set({ alliance: v })} /></Fld></Sect>
      <Sect title="Start pose"><PoseFields name="Start" value={start} size={field.size} onChange={v => apply(p => putDown(p, v))} /></Sect>
      <Sect title="Park pose"><PoseFields name="Park" value={park} size={field.size} onChange={v => set({ park: v })} /></Sect>
      <Sect title="Timing">
        <Kv label="Start delay"><NumField label="Start delay" value={startDelayMs} unit="ms" range={MS} onCommit={n => set({ startDelayMs: n })} /></Kv>
        <Kv label="Force park with"><NumField label="Force park with" value={forceParkMsLeft} unit="ms left" range={MS} onCommit={n => set({ forceParkMsLeft: n })} /></Kv>
      </Sect>
    </>
  );
}

// ---- at the playhead

const lowered = (m: { down: boolean; running: boolean }) => (m.down ? m.running ? "Lowered, running" : "Lowered" : "Raised");

function Readouts({ project, sim, t }: { project: Project; sim: SimResult; t: number }) {
  const f = frameAt(sim, t), { capacity, tipThreshold } = project.robot;
  const tip = sim.events.filter(e => e.type === "tip" && e.t <= t).at(-1);
  return (
    <>
      <Sect title={`Robot at ${fmtS(t)}`}>
        <Kv label="Back intake"><span className="state">{lowered(f.back)}</span></Kv>
        <Kv label="Front intake"><span className="state">{lowered(f.front)}</span></Kv>
        <Kv label="Flower arm"><span className="state">{{ UP: "Up", HOVER: "Hover", DOWN: "Down" }[f.arm]}</span></Kv>
        <Kv label="Balls"><span className="balls" role="img" aria-label={`${f.held} of ${capacity} balls`}>{Array.from({ length: capacity }, (_, i) => <span key={i} className={i < f.held ? "on" : ""} />)}</span></Kv>
      </Sect>
      <Sect title={`HIVE at ${fmtS(t)}`}>
        <div className="cells">
          {(["A", "B"] as const).map(c => (
            <div key={c} className={f.up === c ? "cellc" : "cellc down"}>
              <div className="n">Cell {c}</div>
              <div className="v">{f.up === c ? <>Up <span className="num">{f.count}/{tipThreshold}</span></> : "Down"}</div>
              {tip?.cell === c && <div className="s">Tipped at {fmtS(tip.t)}</div>}
            </div>
          ))}
        </div>
      </Sect>
    </>
  );
}
