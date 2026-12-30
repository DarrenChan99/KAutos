import { useMemo, useRef, useState, type ReactNode } from "react";
import { driveTimeoutMs, limitOf, nextShot } from "../export/values";
import { samePose } from "../export/fmt";
import { exportDrive } from "../export/java";
import { wrapDeg } from "../field/geom";
import { addsLoop, branchNames, INTAKE_MS, isDefaultPose, LIMITS, LOOK_TIMEOUT_MS, overBefore, poseProblem, posesOf, updateStep, findStep, MAX_BENDS, moved, shapePoint, validateBranchName, validateProjectName, validateStepName } from "../model/project";
import { neighbours, resolveDeps, parkedIn } from "../model/deps";
import { withCause, withMiss, without, PLAN, type Cause, type Outcome } from "../sim/outcomes";
import type { After, Branching, NamedPose, Pose, Project, Step, Waypoint } from "../model/types";
import { DEFAULT_INTAKE_POSE, viaPose } from "../sim/build";
import { isShaped, planPath } from "../sim/pursuit";
import type { SimResult } from "../sim/simulate";
import { poseAt } from "./fieldGeom";
import { plural, sideCondition } from "../sim/words";
import { sideName } from "./labels";
import { fmtNum, fmtS, pathLength, type Range } from "./format";
import { pickReason, startPose, swapKind, swapProblem } from "./branch";
import { putDown } from "./session";
import { Icon } from "./Icon";
import { NumField, TextField, TitleField } from "./NumField";
import { problemsIn, type Problem } from "./problems";
import type { Sel } from "./session";
import { newBend } from "./snap";
import { Dot, iconOf } from "./Deck";
import { shownSide, startOf } from "./tree";
import { Button, Seg, Stepper } from "./ui";
import { useSession } from "./useSession";

const MS: Range = LIMITS.ms;
const CELLS = [{ value: "A", label: "Cell A" }, { value: "B", label: "Cell B" }] as const;
const CURVES = [{ value: "line", label: "Straight" }, { value: "bezier", label: "Bézier" }, { value: "spline", label: "Spline" }] as const;
const SIDES = [{ value: "front", label: "Front" }, { value: "back", label: "Back" }] as const;

interface Edit { project: Project; sim: SimResult; list: Outcome[]; apply: (fn: (p: Project) => Project) => void; select: (s: Sel) => void; showSide: (s: Branching, side: "a" | "b" | null) => void; test: Cause[] | null; startTest: (cause: Cause[]) => void; problems: Problem[] }
type Of<K extends Step["kind"]> = Extract<Step, { kind: K }>;

/** What the card in front shows while something is selected: a step, with its points if it is a drive, or the start. */
export function Editor() {
  const { project, sim, sel, save, apply, select, showSide, tool, test, startTest, problems, outcomes, fresh } = useSession();
  const nameError = typeof save === "object" && save.rename ? save.error : null;
  // Kept as one element, so playing doesn't redraw it. `apply` and `select` work on current state.
  return useMemo(() => {
    const edit: Edit = { project, sim, list: fresh ? outcomes!.list : [], apply, select, showSide, test, startTest, problems };
    const step = sel.kind === "step" || sel.kind === "waypoint" ? findStep(project, sel.id)?.step : undefined;
    if (step) return <StepPanel key={step.id} {...edit} step={step} point={sel.kind === "waypoint" ? sel.index : undefined} drawing={tool === "draw"} />;
    return <StartPanel {...edit} nameError={nameError} />;
  }, [project, sim, sel, nameError, tool, test, problems, outcomes, fresh]);
}

// ---- pieces

/** A name on the left, and what goes with it. */
const Line = ({ label, children, className = "" }: { label: ReactNode; children: ReactNode; className?: string }) => <div className={`line ${className}`}><span className="l">{label}</span><div className="v">{children}</div></div>;
const Fld = Line, Kv = Line;
const Num = ({ children }: { children: ReactNode }) => <span className="num">{children}</span>;

/** An optional number: empty means the default, which it shows. */
const OptMs = ({ label, value, fallback, range = MS, onChange }: { label: string; value: number | undefined; fallback?: number; range?: Range; onChange: (n: number | undefined) => void }) =>
  <Kv label={label}><NumField label={label} value={value} placeholder={fallback} unit="ms" range={range} onCommit={onChange} onClear={() => onChange(undefined)} /></Kv>;

function PoseFields({ name = "", value, size, turns = true, onChange }: { name?: string; turns?: boolean; value: Pose; size: number; onChange: (p: Pose) => void }) {
  const mm = { unit: "mm", range: { min: 0, max: size }, fmt: (n: number) => fmtNum(n, 1) };
  return (
    <div className="fields">
      <NumField tag="X" label={`${name} X`} value={value.x} {...mm} onCommit={x => onChange({ ...value, x })} />
      <NumField tag="Y" label={`${name} Y`} value={value.y} {...mm} onCommit={y => onChange({ ...value, y })} />
      {turns && <NumField tag="Heading" label={`${name} heading`} value={value.deg} unit="°" fmt={n => fmtNum(n, 1)} onCommit={n => onChange({ ...value, deg: wrapDeg(n) })} />}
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

/** Its name, which can be typed over, where it is in its trip, and the ways out. */
function StepHead({ step, drawing }: { step: Step; drawing: boolean }) {
  const { project, cards, trip, apply, openStep, closeEditor } = useSession();
  const card = cards.find(c => c.ids.includes(step.id)), all = cards.flatMap(c => c.ids), at = all.indexOf(step.id);
  const to = (by: 1 | -1) => <Button className="ghost icon" aria-label={by > 0 ? "Next step" : "Previous step"} title={by > 0 ? "Next step" : "Previous step"} disabled={!all[at + by]} onClick={() => openStep(all[at + by]!)}><Icon name="right" /></Button>;
  return (
    <header>
      <Icon name={iconOf(step)} size={22} />
      <TitleField label="Name" value={step.name} check={name => validateStepName(project, step.id, name)} onCommit={name => apply(p => updateStep(p, step.id, s => ({ ...s, name })))} />
      <span className="sec where">{drawing ? "Drawing" : card && trip === card.trip ? `Step ${card.ids.indexOf(step.id) + 1} of ${card.ids.length}` : ""}</span>
      <span className="pager">{to(-1)}{to(1)}</span>
      <Button className="ghost icon" aria-label="Close" title="Close (Esc)" onClick={closeEditor}><Icon name="x" size={18} /></Button>
    </header>
  );
}

function StepPanel({ step, point, drawing, ...edit }: Edit & { step: Step; point?: number; drawing: boolean }) {
  const { duplicateSelected } = useSession(), [open, setOpen] = useState(false), foot = useRef<HTMLElement>(null);
  const { project, apply } = edit, { list, parent } = findStep(project, step.id)!, i = list.indexOf(step);
  const start = (after: After) => apply(p => updateStep(p, step.id, s => ({ ...s, after })));
  const { mode } = step.after, custom = mode === "custom" || mode === "none";
  const loops = (after: After) => addsLoop(list, { ...step, after }) ? "The step before waits for this one" : null;
  const more = advanced({ step, ...edit }), own = edit.problems.filter(q => q.stepId === step.id);
  return (
    <>
      <StepHead step={step} drawing={drawing} />
      <div className="scroll">
        <Wrong list={own} />
        <Fld label="Starts">{i === 0 && !custom ? (parent ? "Right away" : "At the start")
          : <Seg label="Starts" value={custom ? "custom" : mode} onChange={v => { if (v !== "custom") start({ mode: v }); }}
              options={[{ value: "prev", label: "After previous", off: loops({ mode: "prev" }) }, { value: "withPrev", label: "With previous", off: loops({ mode: "withPrev" }) }, ...(custom ? [{ value: "custom" as const, label: "Custom" }] : [])]} />}
        </Fld>
        <Links list={list} step={step} parent={parent} select={edit.select} />
        <KindFields step={step} point={point} {...edit} />
        {(more || list.length > 1) && (
          <div className={open ? "fold open" : "fold"} inert={!open}><div>
            {more}
            {list.length > 1 && <WaitsFor list={list} step={step} onChange={start} />}
          </div></div>
        )}
      </div>
      <footer ref={foot}>
        {(more || list.length > 1) && <button type="button" className="quiet" aria-expanded={open} onClick={() => {
          setOpen(!open);
          if (!open) setTimeout(() => { const s = foot.current?.previousElementSibling; s?.scrollTo({ top: s.scrollHeight, behavior: "smooth" }); }, 120); // once it has begun to unfold
        }}>Advanced<span className={open ? "chev open" : "chev"}><Icon name="chev" size={14} /></span></button>}
        <span className="spacer" />
        {step.kind === "drive" && step.params.waypoints.length > 0 && <CopyDrive step={step} project={project} list={edit.list} />}
        <button type="button" className="quiet" onClick={duplicateSelected}><Icon name="dup" />Duplicate</button>
        <DeleteStep step={step} />
      </footer>
    </>
  );
}

function DeleteStep({ step }: { step: Step }) {
  const { deleteStep } = useSession();
  return <button type="button" className="quiet" onClick={() => deleteStep(step.id)}><Icon name="trash" />Delete</button>;
}

/** What goes wrong at this step. */
function Wrong({ list }: { list: Problem[] }) {
  const { showProblem, lookBefore } = useSession(), few = list.slice(0, 3);
  if (!list.length) return null;
  return (
    <div className="wrong">
      {few.map(q => {
        const said = `${q.title.replace(/^"[^"]*" /, "").replace(/^./, c => c.toUpperCase())}. ${q.detail}`;
        return <div key={q.key}><Dot of={[q]} />{q.t === undefined && !q.cause ? <p>{said}</p> : <button type="button" title="Show it on the field" onClick={() => showProblem(q)}>{said}</button>}
          {q.fix === "look" && <button type="button" className="link" onClick={() => lookBefore(q.stepId!)}>Add a look</button>}</div>;
      })}
      {list.length > few.length && <div><span /><p className="sec">And {plural(list.length - few.length, "more")}</p></div>}
    </div>
  );
}

/** What this step waits for and what waits for it, each a way there. The first steps inside another wait for that one. */
function Links({ list, step, parent, select }: { list: Step[]; step: Step; parent: Step | null; select: Edit["select"] }) {
  const { waits, starts } = neighbours(list, step.id);
  const names = (to: Step[]) => to.map(s => <button key={s.id} type="button" className="link" title={s.name} onClick={() => select({ kind: "step", id: s.id })}>{s.name}</button>);
  const from = waits.length || !parent ? waits : [parent];
  if (!from.length && !starts.length) return null;
  return <Line label={from.length ? "Waits for" : "Then starts"} className="links">{names(from)}{from.length > 0 && starts.length > 0 && <><span className="sec">Then starts</span>{names(starts)}</>}{!from.length && names(starts)}</Line>;
}

/** Any siblings this step waits for. Ticking one turns the start into a custom one. */
function WaitsFor({ list, step, onChange }: { list: Step[]; step: Step; onChange: (a: After) => void }) {
  const ids = resolveDeps(list).get(step.id)!;
  return (
    <Fld label="Waits for" className="tall">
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

function KindFields({ step, point, ...edit }: Edit & { step: Step; point?: number }) {
  const { project, sim, apply, test, startTest } = edit;
  switch (step.kind) {
    case "drive": return <><Points step={step} at={point} {...edit} />
      <Fld label="Follower"><Seg label="Follower" value={step.params.follower} options={[{ value: "adaptive", label: "Adaptive", off: onlyFollow(step) }, { value: "legacy", label: "Legacy", off: onlyFollow(step) }, { value: "followPath", label: "Follow path" }]} onChange={follower => setter(apply, step)({ follower })} /></Fld><DriveEnd step={step} project={project} sim={sim} /></>;
    case "shoot": {
      const { target } = step.params, shot = target === "auto" && sim.events.find(e => e.type === "shot" && e.stepId === step.id);
      const fired = sim.launches.filter(l => l.stepId === step.id).length, missed = test?.find(c => c.kind === "miss" && c.stepId === step.id), n = missed?.kind === "miss" ? missed.balls : 0;
      return (
        <>
          <>
            <Fld label="Target"><Seg label="Target" value={target} options={[{ value: "auto", label: "Auto" }, ...CELLS]} onChange={v => setter(apply, step)({ target: v })} /></Fld>
            {shot && <Kv label="Auto picks"><span>Cell {shot.cell}</span></Kv>}
          </>
            {fired > 0 ? <Kv label="Test a miss"><Stepper label="Balls that miss" value={n} max={fired} of={n === 1 ? "ball" : "balls"} onChange={to => startTest(withMiss(test ?? PLAN, step.id, to))} /></Kv>
              : <Kv label="Test a miss"><span className="sec">{startOf(sim, step.id) === null ? "The run doesn't get to this shot" : "It has no balls to miss"}</span></Kv>}
        </>
      );
    }
    case "spinUp": {
      const set = setter(apply, step), { cell, pose } = step.params;
      return (
        <>
          <Fld label="For Cell"><Seg label="For Cell" value={cell} options={[...CELLS]} onChange={v => set({ cell: v })} /></Fld>
          <OptPose label="Shot from" auto="Next shot" value={pose} fallback={nextShot(sim, step.id) ?? project.start} size={project.field.size} onChange={pose => set({ pose })} />
        </>
      );
    }
    case "intake": return <IntakeFields step={step} {...edit} />;
    case "pivot": {
      const set = setter(apply, step);
      return (
        <>
          <Fld label="Intake"><Seg label="Intake" value={step.params.side} options={[...SIDES]} onChange={side => set({ side })} /></Fld>
          <Fld label="Move"><Seg label="Move" value={step.params.pos} options={[{ value: "up", label: "Up" }, { value: "down", label: "Down" }]} onChange={pos => set({ pos })} /></Fld>
        </>
      );
    }
    case "flower": {
      const set = setter(apply, step);
      return (
        <>
          <Fld label="Flower"><Seg label="Flower" value={step.params.flower} options={[{ value: 1, label: "Flower 1" }, { value: 2, label: "Flower 2" }]} onChange={flower => set({ flower })} /></Fld>
          <Fld label="Follower"><Seg label="Follower" value={step.params.follower ?? "adaptive"} options={[{ value: "adaptive", label: "Adaptive" }, { value: "followPath", label: "Follow path" }]} onChange={f => set({ follower: f === "followPath" ? f : undefined })} /></Fld>
          <Kv label="Intake time"><NumField label="Intake time" value={step.params.intakeTimeMs} unit="ms" range={MS} onCommit={intakeTimeMs => set({ intakeTimeMs })} /></Kv>
        </>
      );
    }
    case "wait": return <><Kv label="Wait for"><NumField label="Wait for" value={step.params.ms} unit="ms" range={MS} onCommit={ms => setter(apply, step)({ ms })} /></Kv></>;
    case "arm": return <><Fld label="Flower arm"><Seg label="Flower arm" value={step.params.pos} options={[{ value: "UP", label: "Up" }, { value: "HOVER", label: "Hover" }, { value: "DOWN", label: "Down" }]} onChange={pos => setter(apply, step)({ pos })} /></Fld></>;
    case "look": return <LookFields step={step} {...edit} />;
    case "section": return <Fld label="Description"><TextField label="Description" value={step.params.description ?? ""} placeholder="Shown above its Java method" onCommit={text => setter(apply, step)({ description: text.trim() || undefined })} /></Fld>;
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
      <>
        <Fld label="Branch on"><Seg label="Branch on" value={kind} onChange={to => { if (to !== kind) apply(p => updateStep(p, step.id, s => swapKind(s as Branching, to))); }}
          options={[{ value: "pickByHive", label: "HIVE", off: kind === "pickByHive" ? null : off }, { value: "pickBySide", label: "Side", off: kind === "pickBySide" ? null : off }]} /></Fld>
        {step.kind === "pickByHive" && <Fld label="Cell"><Seg label="Cell" value={step.params.cell} options={[...CELLS]} onChange={cell => setter(apply, step)({ cell })} /></Fld>}
      </>
      <Line label="Sides" className="tall">
        <div className="sides">{card("a")}{card("b")}</div>
        {!reason && <p className="sec">The run doesn't get to this branch</p>}
        {reason?.clash && <p className="why">Showing {sideName(step, shown)}. {reason.clash}.</p>}
        {step.params.force && <Button onClick={() => showSide(step, null)}>Follow the sim</Button>}
      </Line>
      {(["a", "b"] as const).map(side => {
        const is = sideCondition(step, side), key = `${side}Name` as const;
        return <TextField key={side} label={`Java method when ${is}`} value={step.params[key] ?? ""} placeholder={branchNames({ kind, name: step.name })[side]}
          check={t => t.trim() ? validateBranchName(project, step, side, t.trim()) : null} onCommit={t => setter(apply, step)({ [key]: t.trim() || undefined })} />;
      })}
      {(blind || look) && reason && (
        <Line label="Test">
          <label className="check"><input type="checkbox" checked={blind} onChange={() => startTest(blind ? without(test!, "blind", step.id) : withCause(test ?? PLAN, { kind: "blind", stepId: step.id, look: look! }))} /><span className="lbl">Camera can't see</span></label>
        </Line>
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
    <>
      <Fld label="Intake"><Seg label="Intake" value={side} options={[...SIDES, { value: "both", label: "Both" }]} onChange={v => set({ side: v })} /></Fld>
      <Fld label="Stop when">
        <span className="pick"><select className="input" aria-label="Stop when" title={list.find(o => o.id === stopAfter)?.name} value={stopAfter ?? ""} onChange={e => set(e.target.value ? { stopAfter: e.target.value, timeMs: undefined } : { stopAfter: undefined, timeMs: timeMs ?? INTAKE_MS })}>
          <option value="">Its time is up</option>
          {list.filter(o => o !== step).map(o => { const no = why(o); return <option key={o.id} value={o.id} disabled={no !== null}>{no ? `${o.name} (${no})` : `${o.name} ends`}</option>; })}
        </select><Icon name="chev" /></span>
      </Fld>
      {!stopAfter && <Kv label="Run for"><NumField label="Run for" value={timeMs} unit="ms" range={MS} onCommit={n => set({ timeMs: n })} /></Kv>}
    </>
  );
}

function LookFields({ step, project, sim, apply }: Edit & { step: Of<"look"> }) {
  const { cell, timeoutMs, whileParked } = step.params, set = setter(apply, step), start = startOf(sim, step.id), max = project.robot.hiveLookMaxMm;
  const from = start === null ? null : poseAt(sim, start), to = cell === "A" ? project.field.cellA : project.field.cellB;
  const mm = from && Math.hypot(to.x - from.x, to.y - from.y);
  const { list } = findStep(project, step.id)!, inFlower = parkedIn(list, { ...step, params: { ...step.params, whileParked: true } }).length > 0;
  return (
    <>
      <Fld label="Look at"><Seg label="Look at" value={cell} options={[...CELLS]} onChange={v => set({ cell: v })} /></Fld>
      <OptMs label="Give up after" value={timeoutMs} fallback={LOOK_TIMEOUT_MS} onChange={n => set({ timeoutMs: n })} />
      {inFlower && <Line label="Flower"><label className="check"><input type="checkbox" checked={!!whileParked} onChange={e => set({ whileParked: e.target.checked || undefined })} /><span className="lbl">Look while picking up</span></label></Line>}
      <Kv label="Distance">{mm === null ? <span className="sec">Not reached</span> : <Num>{Math.round(mm)} mm</Num>}</Kv>
      {mm !== null && mm > max && <p className="why">Too far to trust: the camera can judge the HIVE from {fmtNum(max)} mm or closer.</p>}
    </>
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
          {q.follower === "followPath" && <Kv label="Speed"><NumField label="Speed" value={q.speed === undefined ? undefined : q.speed * 100} placeholder={100} unit="%" range={{ min: LIMITS.speed.min * 100, max: LIMITS.speed.max * 100 }} onCommit={n => set({ speed: n === 100 ? undefined : n / 100 })} onClear={() => set({ speed: undefined })} /></Kv>}
          {(q.afterFeed || neighbours(findStep(project, step.id)!.list, step.id).waits.some(x => x.kind === "shoot")) && <Line label="Shot"><label className="check"><input type="checkbox" checked={!!q.afterFeed} onChange={e => set({ afterFeed: e.target.checked || undefined })} /><span className="lbl">Leave as the feed ends</span></label></Line>}
          {q.follower !== "followPath" && <><Kv label="Close enough"><NumField label="Close enough" value={q.finalRadiusMm} unit="mm" range={LIMITS.finalRadiusMm} onCommit={finalRadiusMm => set({ finalRadiusMm })} /></Kv>
          <Kv label="Heading within"><NumField label="Heading within" value={q.angleLockDeg} unit="°" range={LIMITS.angleLockDeg} onCommit={angleLockDeg => set({ angleLockDeg })} /></Kv>
          {planned(step, set)}</>}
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
          <Fld label="Raise intakes"><Seg label="Raise intakes" value={q.raise ?? "none"} options={[{ value: "none", label: "None" }, ...SIDES, { value: "both", label: "Both" }]} onChange={v => set({ raise: v === "none" ? undefined : v })} /></Fld>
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
          {q.follower ? <OptPose label="Drive through" auto="Default" value={q.via} fallback={viaPose({ ...step, params: { ...q, via: undefined } })} size={size} onChange={via => set({ via })} /> : planned(step, set)}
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

/** Each point with its numbers. The selected one, which is lit on the field, can also be put on a saved position. */
function Points({ step, at, ...edit }: Edit & { step: Of<"drive">; at?: number }) {
  const { project, apply, select } = edit, { waypoints } = step.params;
  const set = (points: Waypoint[]) => setter(apply, step)({ waypoints: points });
  if (!waypoints.length) return <Line label="Points"><span className="sec">No points yet. Draw them with the pen on the left</span></Line>;
  return waypoints.map((w, i) => {
    const on = i === at, pose = snapped(project, w), name = `Point ${i + 1}`, put = (to: Waypoint) => set(waypoints.map((o, j) => j === i ? moved(o, to) : o));
    return (
      <div key={i} className={on ? "point on" : "point"}>
        <Line label={<button type="button" aria-pressed={on} title={on ? "Hide its position" : "Select this point"} onClick={() => select(on ? { kind: "step", id: step.id } : { kind: "waypoint", id: step.id, index: i })}>{name}</button>}>
          <PoseFields name={name} value={w} size={project.field.size} turns={w.heading !== "tangent" && w.heading !== "reverse"} onChange={({ x, y, deg }) => put({ x, y, deg })} />
          {!on && waypoints.length > 1 && <button type="button" className="quiet" title="Change the curve and the heading" onClick={() => select({ kind: "waypoint", id: step.id, index: i })}>{CURVES.find(c => c.value === (w.curve ?? "line"))!.label}<Icon name="chev" size={14} /></button>}
        </Line>
        {(on || waypoints.length === 1) && <Shape step={step} at={i} {...edit} />}
        {on && <Line label="Position" className="use">
          <UsePosition project={project} at={pose} onPick={q => put({ x: q.x, y: q.y, deg: q.deg, pose: q.name })} />
          {!pose && <SavePosition project={project} at={w} onSaved={saved => set(waypoints.map((o, j) => j === i ? { ...o, pose: saved } : o))} />}
          <button type="button" className="quiet" onClick={() => { set(waypoints.filter((_, j) => j !== i)); select({ kind: "step", id: step.id }); }}><Icon name="trash" />Delete point</button>
        </Line>}
      </div>
    );
  });
}

const onlyFollow = (s: Of<"drive">): string | null => s.params.waypoints.some(isShaped) ? "Only Follow path can drive a curve, or a heading that isn't linear" : null;

/** How the robot gets to a point: the line it drives, and the way it faces meanwhile. */
function Shape({ step, at, project, sim, apply }: Edit & { step: Of<"drive">; at: number }) {
  const { waypoints } = step.params, w = waypoints[at]!, { size } = project.field, start = startPose(project, sim, step.id), from = waypoints[at - 1] ?? start;
  const bends = w.bends ?? [], what = w.curve === "spline" ? "Through" : "Control", facing = w.heading === "reverse" ? "tangent" : w.heading ?? "linear";
  const shape = (change: Pick<Waypoint, "curve" | "bends" | "heading">) => apply(p => shapePoint(p, step.id, at, change));
  const more = () => newBend(bends.at(-1) ?? from, w, size);
  const end = facing === "tangent" ? planPath(start, waypoints)[at]!.at(-1)!.deg : 0;
  return (
    <>
      <Line label="Curve">
        <Seg label="Curve" value={w.curve ?? "line"} options={[...CURVES]}
          onChange={curve => shape(curve === "line" ? { curve: undefined, bends: undefined } : { curve, bends: bends.length ? bends : [more()] })} />
        {w.curve && <button type="button" className="quiet" disabled={bends.length >= MAX_BENDS} onClick={() => shape({ bends: [...bends, more()] })}><Icon name="plus" />{what} point</button>}
      </Line>
      <Line label="Heading">
        <Seg label="Heading" value={facing} options={[{ value: "linear", label: "Linear" }, { value: "constant", label: "Constant" }, { value: "tangent", label: "Tangential" }]}
          onChange={to => shape({ heading: to === "linear" ? undefined : to })} />
        {facing === "tangent" && <label className="check"><input type="checkbox" checked={w.heading === "reverse"} onChange={e => shape({ heading: e.target.checked ? "reverse" : "tangent" })} /><span className="lbl">Drive backward</span></label>}
        <span className="sec">{facing === "linear" ? "Turns evenly on the way" : facing === "constant" ? `Faces ${fmtNum(w.deg, 1)}° all the way` : `Follows the path, ends at ${fmtNum(end, 1)}°`}</span>
      </Line>
      {w.curve && bends.map((b, j) => {
        const name = `${what} ${j + 1}`, mm = { unit: "mm", range: { min: 0, max: size }, fmt: (n: number) => fmtNum(n, 1) }, to = (next: Partial<typeof b>) => shape({ bends: bends.with(j, { ...b, ...next }) });
        return (
          <Line key={j} label={name}>
            <div className="fields">
              <NumField tag="X" label={`${name} X`} value={b.x} {...mm} onCommit={x => to({ x })} />
              <NumField tag="Y" label={`${name} Y`} value={b.y} {...mm} onCommit={y => to({ y })} />
              <Button className="ghost icon" aria-label={`Delete ${name}`} title="Delete" onClick={() => shape({ bends: bends.toSpliced(j, 1) })}><Icon name="trash" /></Button>
            </div>
          </Line>
        );
      })}
    </>
  );
}

/** Copies the Java of this drive alone. */
function CopyDrive({ step, project, list }: { step: Of<"drive">; project: Project; list: Outcome[] }) {
  const { showToast } = useSession();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(exportDrive(project, step.id, list));
      showToast({ text: `Copied the Java of ${step.name}`, brief: true });
    } catch (e) { showToast({ text: `Couldn't copy: ${e instanceof Error ? e.message : String(e)}` }); }
  };
  return <button type="button" className="quiet" title="Copy the Java of this drive, to paste into any auto" onClick={copy}><Icon name="copy" />Copy Java</button>;
}

function DriveEnd({ step, project, sim }: { step: Of<"drive">; project: Project; sim: SimResult }) {
  const { waypoints } = step.params, last = waypoints.at(-1), span = sim.spans.get(step.id);
  if (!last) return null;
  const ms = span && !span.disabled ? (span.end ?? sim.forceParkT) - span.start : null, cut = span?.timedOut ? "timed out" : span?.cut ? "cut off" : null;
  const start = startPose(project, sim, step.id), path = waypoints.some(isShaped) ? planPath(start, waypoints).flat() : waypoints;
  return <Line label="Drive"><span>{Math.round(pathLength(start, path))} mm{ms !== null && `, about ${fmtS(ms)}`}{cut && <span className="bad-ink">, {cut}</span>}</span></Line>;
}

/** The saved pose a point is on. A tag whose pose has moved away no longer counts, as in the export. */
function snapped(p: Project, w: Waypoint): string | null {
  const at = posesOf(p).find(q => q.name === w.pose);
  return at && samePose(at, w) ? w.pose! : null;
}

// ---- positions

/** Puts a point on a saved position. */
const UsePosition = ({ project, at, onPick }: { project: Project; at: string | null; onPick: (q: NamedPose) => void }) => (
    <span className="pick"><select className="input" aria-label="Position" title={at ?? undefined} value={at ?? ""} onChange={e => { const q = posesOf(project).find(o => o.name === e.target.value); if (q) onPick(q); }}>
      <option value="" disabled>Not a saved position</option>
      {posesOf(project).map(q => <option key={q.name} value={q.name}>{q.name}</option>)}
    </select><Icon name="chev" /></span>
);

/** Asks for a name, then saves where a point is under it. */
function SavePosition({ project, at, onSaved }: { project: Project; at: Pose; onSaved: (name: string) => void }) {
  const { savePosition } = useSession(), [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className="quiet" onClick={() => setAsking(true)}><Icon name="save" />Save position</button>;
  return <TextField label="Position name" value="" placeholder="LIKE_THIS" focus check={name => poseProblem(project, name)}
    onCommit={name => { savePosition({ name, x: at.x, y: at.y, deg: at.deg }); onSaved(name); }} />;
}

/** The ones you saved, which can go again. */
function Positions({ project }: { project: Project }) {
  const { removePosition } = useSession(), own = project.poses.filter(q => !isDefaultPose(q.name));
  if (!own.length) return null;
  return (
    <Line label="Saved positions" className="tall">
      {own.map(q => (
        <div key={q.name} className="saved">
          <span title={q.name}>{q.name}</span><span className="num sec">{fmtNum(q.x, 1)}, {fmtNum(q.y, 1)}, {fmtNum(q.deg, 1)}°</span>
          <Button className="ghost icon" aria-label={`Delete ${q.name}`} title="Delete" onClick={() => removePosition(q.name)}><Icon name="trash" /></Button>
        </div>
      ))}
    </Line>
  );
}

// ---- the start

function StartPanel({ project, apply, nameError, problems }: Edit & { nameError: string | null }) {
  const { closeEditor } = useSession();
  const { alliance, start, park, forceParkMsLeft, startDelayMs, field } = project, set = (part: Partial<Project>) => apply(p => ({ ...p, ...part }));
  return (
    <>
      <header>
        <Icon name="pin" size={22} />
        <TitleField key={project.id} label="Name" value={project.name} check={validateProjectName} error={nameError} onCommit={name => set({ name })} />
        <span className="sec where">Auto</span>
        <Button className="ghost icon" aria-label="Close" title="Close (Esc)" onClick={closeEditor}><Icon name="x" size={18} /></Button>
      </header>
      <div className="scroll">
        <Wrong list={problems.filter(q => q.at)} />
        <Fld label="Alliance"><Seg label="Alliance" value={alliance} options={[{ value: "RED", label: "Red" }, { value: "BLUE", label: "Blue" }]} onChange={v => set({ alliance: v })} /></Fld>
        <Fld label="Start pose"><PoseFields name="Start" value={start} size={field.size} onChange={v => apply(p => putDown(p, v))} /></Fld>
        <Fld label="Park pose"><PoseFields name="Park" value={park} size={field.size} onChange={v => set({ park: v })} /></Fld>
        <Kv label="Start delay"><NumField label="Start delay" value={startDelayMs} unit="ms" range={MS} onCommit={n => set({ startDelayMs: n })} /></Kv>
        <Kv label="Force park"><NumField label="Force park with" value={forceParkMsLeft} unit="ms left" range={MS} onCommit={n => set({ forceParkMsLeft: n })} /></Kv>
        <Positions project={project} />
      </div>
    </>
  );
}
