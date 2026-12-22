# KAutos M1 (core) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A runnable 2D auto planner that builds an auto from steps with dependencies, simulates it (path, timing, balls, HIVE tips, score), saves it in a local library, and exports a whole `@Autonomous` OpMode or a section as Java that compiles in the robot repo.

**Architecture:** Pure TypeScript core (`src/field`, `src/model`, `src/sim`, `src/export`, `src/store`) with no DOM access, unit-tested with Vitest; a thin React UI (`src/ui`) over it with a Canvas 2D field. The sim re-runs on every edit and is the single source for drawing, readouts and the plan-start poses written into exported Java.

**Tech Stack:** Vite, React 19, TypeScript (strict), Vitest, Canvas 2D, plain CSS. Node 24 (installed), `engines: >=22`.

**Spec:** `docs/superpowers/specs/2026-12-21-kautos-auto-planner-design.md` (read it first). Robot framework reference: `docs/reference/auto-simulator-handoff.md` ("handoff"). Visual reference: `docs/reference/KalipScout-art-style-handoff.md`.

## Global Constraints

- Units: mm, ms. Headings are stored and shown in **degrees**; radians only inside sim math and in emitted `Math.toRadians(...)`.
- Frame: origin at the far-left field corner (audience view), +x toward blue along the far wall, +y toward the audience, θ = 0 faces +x and increases from +x toward +y. `FIELD_MM = 3606.8`, midline x = 1803.4.
- Sim tick: 20 ms, run from 0 to 30 000 ms. Force park at `30000 − forceParkMsLeft` (default 2700).
- Tip threshold: 8 balls. Capacity: 4. Preload: 4.
- Drive limits: v 2100 mm/s, a and d 4500 mm/s², ω 9.53 rad/s, lookahead 150 mm, final radius 50 mm, angle lock 5°.
- Runtime dependencies: `react`, `react-dom` only.
- Step names: lowerCamel Java identifiers (`/^[a-z][A-Za-z0-9]*$/`), unique, not Java keywords, not OpMode fields. Pose names: `/^[A-Z][A-Z0-9_]*$/`. Project name: `/^[A-Z][A-Za-z0-9]*$/`.
- Custom dependencies and Intake "stop when" may only reference **siblings in the same list** (spec §6).
- Colours and type: **superseded (2026-12-21)**. The UI follows the Linear design in `~/Updates/KAutos/design/v4/` (`system/tokens.css` for light and dark tokens, trip palette and robot; `flows/` for screens). Tasks 9–12 are rewritten against it. The old Scout values are gone.
- Numbers in Java: at most 2 decimals, trailing zeros stripped, `-0` prints `0`.
- Every command prefixed with `rtk` per the user's CLAUDE.md (e.g. `rtk npm test`).

## Review Focus

1. Deleting a step that other steps depend on (custom deps or an Intake's "stop when") → the references are removed, nothing crashes, and the dependents fall back to `none` (test in Task 2).
2. A Drive with no waypoints, or a single waypoint equal to the robot's pose → finishes on its first tick with no NaN and no hang (test in Task 4).
3. Corrupt or foreign JSON in localStorage → the library loads every valid auto, skips the bad ones, and the app still starts (test in Task 8).
4. Renaming a step to `intake`, `auto`, `class` or a sibling's name → rejected with a reason (test in Task 2).
5. A section or branch list with no children → the sim treats it as done on its first tick, and the export emits a valid empty builder method (tests in Tasks 3 and 6).
6. Typing `""`, `-`, `abc` or `1e9` into a mm or ms field → the field reverts to its previous value, and no NaN reaches the sim (test in Task 13).
7. Pressing Backspace or Delete while typing in a text or number field → it edits the text and never deletes the selected step or waypoint (test in Task 9).
8. An export that throws (for example, a duplicate Java identifier) → the export sheet and the banner show the reason, Copy and Save are disabled, and nothing crashes (test in Task 16).

---

## File map

| File | Responsibility |
|---|---|
| `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html` | Tooling |
| `src/field/geom.ts` | `Vec`, `Rect`, oriented-rect corners, rect overlap, point-to-segment distance, angle helpers |
| `src/field/field.ts` | `FieldParams`, `DEFAULT_FIELD`, flower list, loading zone, HIVE rects, default named poses |
| `src/field/robot.ts` | `RobotParams`, `DEFAULT_ROBOT` |
| `src/model/types.ts` | `Pose`, `NamedPose`, `After`, `Step` union, `Project` |
| `src/model/project.ts` | `newProject`, `newStep`, `validateStepName`, `validatePoseName`, tree helpers (`findStep`, `listOf`, `walk`), `removeStep`, `insertStep`, `updateStep` |
| `src/model/deps.ts` | `resolveDeps`, `findCycles` |
| `src/model/history.ts` | `History<T>` undo/redo |
| `src/sim/scheduler.ts` | `SimAction`, `SimSet`, `PickAction`, `DisableAction`, tick semantics of `KActionSet` |
| `src/sim/follower.ts` | `DriveFollower` pure-pursuit model |
| `src/sim/world.ts` | `World` state, ball pickup, shooting and tips, LEAVE / PARK |
| `src/sim/build.ts` | `Step` → `SimAction` (one function per kind) |
| `src/sim/simulate.ts` | `simulate(project, opts)` → `SimResult` |
| `src/export/fmt.ts` | number, pose and identifier formatting |
| `src/export/java.ts` | `exportOpMode`, `exportSection`, per-kind statement emitters |
| `src/export/template.ts` | OpMode skeleton text (copied from handoff §7) |
| `src/store/library.ts` | localStorage library, defaults, autosave helper |
| `tools/compile-check.mjs` | Copies a `.java` into the robot repo, runs gradle, removes it |
| `src/ui/tokens.css`, `src/ui/app.css` | v4 tokens (light and dark) and shell CSS, copied from `design/v4/system/tokens.css` and `design/v4/flows/flows.css` |
| `src/ui/session.ts`, `src/ui/useSession.tsx` | Pure session helpers (`openAuto`, `freshProject`, `Sel`); the provider with history, sim, autosave and flush, theme and tool |
| `src/ui/App.tsx`, `TopBar.tsx`, `ui.tsx`, `Icon.tsx` | Shell grid, top bar, small controls, and lucide icons from `design/v4/flows/icons.js` |
| `src/ui/view.ts`, `src/ui/fieldGeom.ts` | Pure: viewBox zoom/pan and client↔field; `rounded`, `chevrons`, trip colour, frame and ball lookup, robot-state adapter, trip paths and shots |
| `src/ui/Field.tsx`, `src/ui/Robot.tsx` | SVG field and robot sprite, ported from `design/v4/*/field.js` |
| `src/ui/snap.ts`, `src/ui/PathEditor.tsx` | Pure snapping and insert index; the draw and edit layer |
| `src/ui/timeline.ts`, `src/ui/Timeline.tsx` | Pure trip blocks and step starts; transport, ruler, lane, playback |
| `src/ui/labels.ts`, `src/ui/tree.ts`, `StepTree.tsx`, `AddStepMenu.tsx` | Pure labels, the row tree and insert target; the step list and Add step menu |
| `src/ui/format.ts`, `NumField.tsx`, `Inspector.tsx` | Pure number parsing and formatting; the inspector |
| `src/ui/branch.ts` | Pure ghost paths and side labels for branch editing |
| `src/ui/problems.ts`, `src/ui/Banner.tsx` | Pure `safeExport` and `problems`; the generic banner |
| `src/ui/ExportSheet.tsx`, `Library.tsx`, `ago.ts`, `start.ts`, `FirstRun.tsx` | Export sheet; library switcher and relative time; start placement, checklist and first run |
| `tests/**` | Vitest tests; `tests/fixtures/projects.ts` builds fixture projects |

---

### Task 1: Scaffold, geometry and field data

**Files:**
- Create: `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/main.tsx`, `src/ui/App.tsx` (placeholder `<div>KAutos</div>`), `src/ui/styles.css` (tokens only), `.gitignore` (`node_modules`, `dist`), `src/field/geom.ts`, `src/field/field.ts`, `src/field/robot.ts`
- Test: `tests/field.test.ts`

**Interfaces:**
- Produces:
  - `geom.ts`: `type Vec = {x:number;y:number}`; `type Rect = {x0:number;y0:number;x1:number;y1:number}`; `obbCorners(cx:number, cy:number, deg:number, length:number, width:number): Vec[]` (4 corners, length along heading); `obbOverlapsRect(corners:Vec[], r:Rect): boolean` (separating-axis); `pointInRect(p:Vec, r:Rect): boolean`; `distPointSeg(p:Vec, a:Vec, b:Vec): number`; `wrapDeg(d:number): number` → (−180, 180]; `toRad(deg)`, `toDeg(rad)`.
  - `field.ts`: `interface FieldParams { size:number; midlineX:number; hiveFrame:Rect; hiveLegs:[Rect,Rect]; hiveClearance:number; cellA:Vec; cellB:Vec; flowers:{id:1|2|3|4; p:Vec; placeholder:boolean}[]; flowerSize:number; gardenBalls:Vec[]; loadingZone:Rect; ballDiameter:number }`; `DEFAULT_FIELD: FieldParams`; `DEFAULT_POSES: NamedPose[]`; `flowerRect(f, size): Rect`.
  - `robot.ts`: `interface RobotParams { length:number; width:number; stowedLength:number; height:number; mouthOffset:number; mouthWidth:number; captureReach:number; capacity:number; vMax:number; aMax:number; omegaMax:number; lookahead:number; servoMs:number; pivotMs:number; shotGateMs:number; shotFeedMs:number; hiveLookMs:number; tipThreshold:number }`; `DEFAULT_ROBOT: RobotParams`.

- [ ] **Step 1: Scaffold the app**

Run: `rtk npm init -y`, then `rtk npm i react react-dom` and `rtk npm i -D vite @vitejs/plugin-react typescript vitest @types/react @types/react-dom`. Scripts: `"dev": "vite"`, `"build": "tsc --noEmit && vite build"`, `"test": "vitest run"`, `"lint": "tsc --noEmit"`, `"compile-check": "node tools/compile-check.mjs"`. `tsconfig.json`: `strict`, `noUncheckedIndexedAccess`, `jsx: react-jsx`, `module: ESNext`, `moduleResolution: bundler`, `include: ["src","tests"]`. `index.html` loads Lexend (500–800) and Figtree (400–700) from Google Fonts.

- [ ] **Step 2: Write the failing tests**

```ts
// tests/field.test.ts
import { DEFAULT_FIELD as F, DEFAULT_POSES } from "../src/field/field";
import { DEFAULT_ROBOT as R } from "../src/field/robot";
import { obbCorners, obbOverlapsRect, wrapDeg, distPointSeg } from "../src/field/geom";

test("field values from the spec", () => {
  expect(F.size).toBe(3606.8); expect(F.midlineX).toBe(1803.4);
  expect(F.hiveFrame).toEqual({ x0: 1175.3, y0: 1308.7, x1: 2431.5, y1: 2298.1 });
  expect(F.hiveLegs[0]).toEqual({ x0: 1175.3, y0: 1308.7, x1: 1326.1, y1: 2298.1 });
  expect(F.hiveLegs[1]).toEqual({ x0: 2280.7, y0: 1308.7, x1: 2431.5, y1: 2298.1 });
  expect(F.hiveClearance).toBe(777);
  expect(F.cellA).toEqual({ x: 1456.92, y: 2114.93 }); expect(F.cellB).toEqual({ x: 1456.92, y: 1504.55 });
  expect(F.loadingZone).toEqual({ x0: 0, y0: 601.1, x1: 279.4, y1: 1202.3 });
  expect(F.gardenBalls.map(b => b.x)).toEqual([36, 107, 178, 249]);
  expect(F.gardenBalls.every(b => b.y === 3571.3)).toBe(true);
});
test("flowers 3 and 4 are flowers 1 and 2 rotated 180° about the centre", () => {
  const f = (id: number) => F.flowers.find(x => x.id === id)!;
  expect(f(1).p).toEqual({ x: 1200.15, y: 30 }); expect(f(2).p).toEqual({ x: 63.5, y: 2400.3 });
  expect(f(3).p.x).toBeCloseTo(2406.65, 2); expect(f(3).p.y).toBeCloseTo(3576.8, 2); expect(f(3).placeholder).toBe(true);
  expect(f(4).p.x).toBeCloseTo(3543.3, 2); expect(f(4).p.y).toBeCloseTo(1206.5, 2); expect(f(4).placeholder).toBe(true);
});
test("default poses", () => {
  expect(DEFAULT_POSES.find(p => p.name === "ROBOT_START_POS")).toEqual({ name: "ROBOT_START_POS", x: 787, y: 3417.5, deg: 0 });
  expect(DEFAULT_POSES.find(p => p.name === "PARK_POSITION")).toEqual({ name: "PARK_POSITION", x: 309.12, y: 1271.89, deg: 180 });
  expect(DEFAULT_POSES.map(p => p.name)).toEqual(expect.arrayContaining(["GARDEN_POS", "B_SHOOT_POS", "CORNER_ZERO_POSITION", "FAR_CORNER_ZERO_POSITION", "FAR_Y_CORNER_ZERO_POSITION"]));
});
test("robot defaults", () => {
  expect([R.length, R.width, R.capacity, R.tipThreshold, R.vMax, R.aMax, R.lookahead]).toEqual([504, 337, 4, 8, 2100, 4500, 150]);
  expect(R.omegaMax).toBeCloseTo(9.53); expect(R.shotFeedMs).toBe(1200); expect(R.pivotMs).toBe(400);
});
test("oriented rect corners follow heading (length along heading)", () => {
  const c = obbCorners(0, 0, 90, 504, 337);
  expect(Math.max(...c.map(p => p.y))).toBeCloseTo(252); expect(Math.max(...c.map(p => p.x))).toBeCloseTo(168.5);
});
test("SAT overlap: rotated rect near a box corner", () => {
  const box = { x0: 0, y0: 0, x1: 100, y1: 100 };
  expect(obbOverlapsRect(obbCorners(150, 150, 45, 100, 100), box)).toBe(false); // diagonal gap
  expect(obbOverlapsRect(obbCorners(130, 130, 45, 100, 100), box)).toBe(true);
});
test("wrapDeg and distPointSeg", () => {
  expect(wrapDeg(-180)).toBe(180); expect(wrapDeg(270)).toBe(-90);
  expect(distPointSeg({ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
  expect(distPointSeg({ x: -3, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
});
```

- [ ] **Step 3: Run to verify failure** — `rtk npm test` → FAIL (modules not found).

- [ ] **Step 4: Implement `geom.ts`, `field.ts`, `robot.ts`**

Values come from spec §4 and §5. Default poses (spec §4): `ROBOT_START_POS (787, 3417.5, 0)`, `GARDEN_POS (259.12, 3401.89, 0)`, `B_SHOOT_POS (722.72, 321.89, 90)`, `PARK_POSITION (309.12, 1271.89, 180)`, `CORNER_ZERO_POSITION (212.72, 188, 0)`, `FAR_CORNER_ZERO_POSITION (3315, 193, 0)`, `FAR_Y_CORNER_ZERO_POSITION (212.72, 3417.5, 0)`. Robot extras not in the test: `stowedLength 457`, `height 457`, `mouthOffset 212`, `mouthWidth 300`, `captureReach 60`, `servoMs 300`, `shotGateMs 800`, `hiveLookMs 300`, `flowerSize 127`, `ballDiameter 71`. `styles.css` holds the Global Constraints colours as CSS variables.

- [ ] **Step 5: Verify** — `rtk npm test` → PASS; `rtk npm run build` → succeeds.

- [ ] **Step 6: Commit** — `git add -A && git commit -m "Scaffold KAutos; field, robot and geometry"`

---

### Task 2: Project model, names, dependencies, undo

**Files:**
- Create: `src/model/types.ts`, `src/model/project.ts`, `src/model/deps.ts`, `src/model/history.ts`
- Test: `tests/model.test.ts`

**Interfaces:**
- Consumes: `FieldParams`, `RobotParams`, `DEFAULT_FIELD`, `DEFAULT_ROBOT`, `DEFAULT_POSES` (Task 1).
- Produces (`types.ts`):
```ts
export interface Pose { x: number; y: number; deg: number }
export interface NamedPose extends Pose { name: string }
export interface Waypoint extends Pose { pose?: string }            // pose = NamedPose name when snapped
export type After = { mode: "prev" } | { mode: "withPrev" } | { mode: "custom"; ids: string[] } | { mode: "none" };
interface Base { id: string; name: string; after: After; color?: string; note?: string; collapsed?: boolean }
export type Step =
  | Base & { kind: "drive"; params: { waypoints: Waypoint[]; follower: "adaptive" | "legacy"; timeoutMs?: number; finalRadiusMm: number; angleLockDeg: number; planStart?: Pose } }
  | Base & { kind: "shoot"; params: { target: "auto" | "A" | "B"; readyTimeoutMs?: number; shootTimeMs?: number; gateMs?: number } }
  | Base & { kind: "intake"; params: { side: "front" | "back" | "both"; stopAfter?: string; timeMs?: number } }
  | Base & { kind: "flower"; params: { flower: 1 | 2; intakeTimeMs: number; intakePose?: Pose; flowerSideOnly: boolean; planStart?: Pose } }
  | Base & { kind: "wait"; params: { ms: number } }
  | Base & { kind: "arm"; params: { pos: "UP" | "HOVER" | "DOWN"; waitBeforeMs?: number; waitAfterMs?: number } }
  | Base & { kind: "section"; params: { description?: string }; children: Step[] }
  | Base & { kind: "pickByHive"; params: { cell: "A" | "B"; force?: "a" | "b" }; branches: { a: Step[]; b: Step[] } }   // a = whenUp, b = whenDown
  | Base & { kind: "pickBySide"; params: { force?: "a" | "b" }; branches: { a: Step[]; b: Step[] } };                // a = lowY, b = highY
export type StepKind = Step["kind"];
export interface Project { version: 1; id: string; name: string; alliance: "RED" | "BLUE"; start: Pose; park: Pose; forceParkMsLeft: number; startDelayMs: number; field: FieldParams; robot: RobotParams; poses: NamedPose[]; steps: Step[]; updatedAt: number }
```
- Produces (`project.ts`): `newProject(name?: string): Project` (name `"NewAuto"`, RED, start = `ROBOT_START_POS`, park = `PARK_POSITION`, 2700, 0, copies of defaults, poses = `DEFAULT_POSES`); `newStep(p: Project, kind: StepKind): Step` (name `<kind><n>` with the smallest unused n, `after: {mode:"prev"}`, drive and flower get the next path colour, defaults: drive `follower "adaptive", finalRadiusMm 50, angleLockDeg 5, waypoints []`; shoot `target "auto"`; intake `side "back"`; flower `flower 1, intakeTimeMs 1000, flowerSideOnly true`; wait `ms 500`; arm `pos "DOWN"`; branches and sections with empty lists); `validateStepName(p, id, name): string | null` (null = ok, else a reason); `validatePoseName(name): string | null`; `validateProjectName(name): string | null`; `walk(steps, fn(step, list, parent|null))`; `findStep(p, id): {step, list, parent} | null`; `insertStep(p, listOwnerId: string | null, branch: "a" | "b" | null, index: number, s: Step): Project`; `removeStep(p, id): Project`; `updateStep(p, id, patch: (s: Step) => Step): Project`; `moveStep(p, id, listOwnerId, branch, index): Project`. All return new objects (no mutation).
- Produces (`deps.ts`): `resolveDeps(list: Step[]): Map<string, string[]>` (per list; `prev` → previous sibling's id or `[]`; `withPrev` → previous sibling's resolved deps; `custom` → ids filtered to existing siblings; `none` → `[]`); `findCycles(list: Step[]): Set<string>` (ids on a cycle).
- Produces (`history.ts`): `class History<T> { constructor(initial: T, cap = 100); get current(): T; push(v: T): void; undo(): T; redo(): T; canUndo: boolean; canRedo: boolean }`.

Reserved step names: Java keywords plus `driveTrain shooter intake stopper turret flowerMech turretAutoAlign ballVision shooterRun opModeUtilities auto delayBeforeStart forcePark setAutoDelayAction matchTimer forceParking telemetry hardwareMap gamepad1 gamepad2 allianceColor imuModule`. Reserved pose names: `ROBOT_START_POS`, `PARK_POSITION` are allowed only as the system poses.

- [ ] **Step 1: Write the failing tests** (`tests/model.test.ts`)
  - `newStep names` — on an empty project: `newStep(p,"drive").name === "drive1"`; after inserting it, the next is `"drive2"`; a shoot is `"shoot1"`; drive colours advance `#C7B8FF` then `#5FE0CF`.
  - `validateStepName` — `"intake"`, `"auto"`, `"class"`, `"Drive"`, `"2x"` and an existing sibling's name each return a non-null string; `"trip1GoToGarden"` returns null; renaming a step to its own current name returns null.
  - `resolveDeps` — list `[a(prev), b(prev), c(withPrev), d(custom [a, missing]), e(none)]` → `a:[]`, `b:[a]`, `c:[a]`, `d:[a]`, `e:[]`.
  - `findCycles` — `x custom [y]`, `y custom [x]`, `z prev` → `{x, y}` and `z` is not in it.
  - `removeStep cleans references` (Review Focus 1) — removing `a` where `d` is `custom [a]` and intake `i` has `stopAfter: a.id`: `d.after` becomes `{mode:"none"}`, `i.params.stopAfter` is undefined; removing a section removes its children.
  - `insertStep / moveStep into branches` — insert into `pickByHive` branch `"b"` at 0; `findStep` returns that branch list as `list`.
  - `History` — push 3, undo twice → first value; redo → second; push after undo drops the redo stack; cap 100 keeps the last 100.
- [ ] **Step 2: Run** `rtk npm test` → FAIL.
- [ ] **Step 3: Implement** the four files to the interfaces above. Ids: `crypto.randomUUID()`.
- [ ] **Step 4: Run** `rtk npm test` → PASS.
- [ ] **Step 5: Commit** — `git commit -am "Project model, names, dependencies, undo"`

---

### Task 3: Scheduler with KActionSet semantics

**Files:**
- Create: `src/sim/scheduler.ts`
- Test: `tests/scheduler.test.ts`

**Interfaces:**
- Produces:
```ts
export interface SimCtx { t: number; dt: number }                 // ms
export abstract class SimAction {
  id: string; deps: SimAction[] = []; done = false; disabled = false; started = false; startT = -1; endT = -1;
  constructor(id: string);
  /** Java updateCheckDone(): done → true; blocked (any dep not done) or disabled → false; else first tick sets started/startT, calls update(), and when it reports done sets endT = ctx.t. */
  tick(ctx: SimCtx): boolean;
  protected abstract update(ctx: SimCtx): boolean;               // returns done
  onStop?(ctx: SimCtx): void;                                    // force-park cut
}
export class SimSet extends SimAction { children: SimAction[]; }  // update(): spreadDisabled → tick children in order → spreadDisabled; done when every non-disabled child is done
export class PickAction extends SimAction { constructor(id: string, choose: (ctx: SimCtx) => "a" | "b", a: SimSet, b: SimSet); chosen?: "a" | "b" }  // first tick chooses, then ticks the chosen set itself; done when it is done
export class WaitSim extends SimAction { constructor(id: string, ms: number) }  // done when ctx.t − startT ≥ ms
export class DisableAction extends SimAction { constructor(id: string, target: SimAction) } // sets target.disabled = true; done at once (used only in tests now; DecideBranch later)
export function spreadDisabled(children: SimAction[]): void;     // any child depending (transitively) on a disabled action becomes disabled
```

- [ ] **Step 1: Write the failing tests** (each builds a `SimSet` and ticks it with `t += 20` from 0)
  - `parallel` — two `WaitSim(…, 100)` with no deps both have `startT === 0`.
  - `same-pass unblocking follows add order` — `a = WaitSim(0)`, `b` depends on `a`: added `[a, b]` → `b.startT === 0`; added `[b, a]` → `b.startT === 20`.
  - `disabled spreads transitively and is ignored by done` — `x`, `y` dep `x`, `z` dep `y`, `w` independent `WaitSim(40)`, plus `DisableAction(x)` added first: `y` and `z` become disabled, never start; the set is done when `w` is done (`endT === 40`).
  - `PickAction runs only the chosen set` — `choose` returns `"b"`; set `a`'s child never starts, set `b`'s child does; the pick is done when `b` is done. Its sets are **not** added to the parent.
  - `empty set is done on its first tick` (Review Focus 5) — `new SimSet("s", [])` ticked once returns true, `endT === 0`; same for a `PickAction` whose chosen set is empty.
  - `a done action stays done` — ticking again keeps `endT` unchanged.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `scheduler.ts`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -am "Sim scheduler mirroring KActionSet"`

---

### Task 4: Drive follower

**Files:**
- Create: `src/sim/follower.ts`
- Test: `tests/follower.test.ts`

**Interfaces:**
- Consumes: `Vec`, `wrapDeg`, `toRad` (Task 1), `RobotParams`.
- Produces:
```ts
export interface RobotPose { x: number; y: number; theta: number }   // theta in radians
export class DriveFollower {
  constructor(start: RobotPose, waypoints: { x: number; y: number; deg: number }[], r: RobotParams, opts: { finalRadiusMm: number; angleLockDeg: number; timeoutMs: number; straight?: boolean });
  step(pose: RobotPose, dtMs: number): { pose: RobotPose; done: boolean; timedOut: boolean };
  readonly trail: Vec[];          // poses driven, one per step
  readonly plannedStart: RobotPose;
}
```

Algorithm (not determined by the tests, so fixed here). The polyline is `start` followed by the waypoints. Keep `s`, the arc-length of the robot's projection onto the polyline; it never decreases. Each step:
1. **Target point:** the point at arc-length `min(s + lookahead, L)`.
2. **Remaining distance:** `rem = (L − s) + |pose − projection|`.
3. **Speed:** `v = min(vMax, vPrev + aMax·dt, sqrt(2·aMax·max(rem − finalRadius/2, 0)))`.
4. **Move:** toward the target by `v·dt`, without passing the final point when the target is the final point.
5. **Target heading:** the `deg` of the waypoint that ends the current segment.
6. **Turn:** toward the target heading by at most `omegaMax·dt`.
7. **Finish:** done when the distance to the final point ≤ `finalRadiusMm` and the heading error ≤ `angleLockDeg`.
8. **Timeout:** `timedOut` when elapsed ≥ `timeoutMs`; this also sets done.

`straight: true` is used for `MoveStraightPID`-like moves and has the same profile.

- [ ] **Step 1: Write the failing tests**
  - `straight 2000 mm from rest matches the trapezoid` — start `(0,0,0)`, waypoint `(2000,0,0)`, tick 20 ms until done: elapsed is within 1380–1480 ms (trapezoid formula 1419 ms); final x ≥ 1950; no NaN in the trail.
  - `cuts corners` — waypoints `(1000,0,0)` then `(1000,1000,90)`: the closest trail point to `(1000,0)` is ≥ 40 mm away, and the run finishes within 50 mm of `(1000,1000)` with a heading within 5° of 90°.
  - `turns in place at the angular limit` — waypoint `(0,0,180)` from `(0,0,0)`: finishes in 320–400 ms (π / 9.53 rad/s ≈ 330 ms).
  - `timeout` — `timeoutMs 500` on a 3000 mm path: done and `timedOut` at 500 ms ± 20.
  - `zero-length and empty paths finish on the first step` (Review Focus 2) — waypoints `[]`, and `[(0,0,0)]` from `(0,0,0)`: the first `step` returns done, with pose finite.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `follower.ts`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -am "Pure-pursuit drive follower"`

---

### Task 5: World model and `simulate()`

**Files:**
- Create: `src/sim/world.ts`, `src/sim/build.ts`, `src/sim/simulate.ts`
- Test: `tests/simulate.test.ts`, `tests/fixtures/projects.ts`

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces (`world.ts`):
```ts
export interface Ball { id: string; x: number; y: number; source: "garden"; taken: boolean }
export class World {
  constructor(p: Project);
  pose: RobotPose; held: number; balls: Ball[]; flowerBalls: Record<1 | 2 | 3 | 4, number>;  // 4 each
  hive: { up: "A" | "B"; count: number; tips: number };                                      // A up at start
  events: SimEvent[];
  intakeRunning: Set<"front" | "back">;
  collect(t: number, stepId: string): void;            // every garden ball within captureReach of a running mouth segment (centre mouthOffset ahead/behind, mouthWidth across), until capacity
  shoot(t: number, stepId: string, cell: "A" | "B"): void; // moves all held balls; tips per threshold; balls into the down cell are wasted
  takeFlower(t: number, stepId: string, flower: 1 | 2): void;
  resolveTarget(target: "auto" | "A" | "B"): "A" | "B";   // auto: A when pose.y > size / 2, else B
  score(): { tips: number; leave: number; park: number; total: number };  // leave 3 if no footprint corner within 10 mm of a wall; park 5 if footprint overlaps loadingZone
}
export interface SimEvent { t: number; stepId: string; type: "shot" | "tip" | "collect" | "flower"; cell?: "A" | "B"; balls?: number; ballId?: string; wasted?: number }
```
- Produces (`simulate.ts`):
```ts
export interface Frame { t: number; x: number; y: number; deg: number; held: number; up: "A" | "B"; count: number; tips: number }
export interface Span { stepId: string; start: number; end: number | null; timedOut?: boolean; cut?: boolean; disabled?: boolean }
export interface SimResult {
  frames: Frame[];                      // one per tick, t = 0, 20, …, 30000
  spans: Map<string, Span>;             // every step and generated id that started
  events: SimEvent[];
  driveStarts: Map<string, Pose>;       // drive and flower step id → pose where its path starts (deg)
  trails: Map<string, Vec[]>;           // drive and flower step id → driven points
  chosen: Map<string, "a" | "b">;       // branch step id → chosen side
  mainDoneT: number | null; forceParkT: number; score: ReturnType<World["score"]>;
}
export function simulate(p: Project, opts?: { force?: Record<string, "a" | "b"> }): SimResult;
```
- `build.ts` maps each `Step` to `SimAction`s using `resolveDeps` per list:
  - **Top level:** steps with no deps depend on a `delayBeforeStart` `WaitSim(startDelayMs)`.
  - **drive:** a `DriveFollower` from the world pose at its first tick. The timeout is `timeoutMs ?? 15000`. `legacy` uses the same model.
  - **shoot:**
    1. Wait `gateMs ?? robot.shotGateMs`, capped at `readyTimeoutMs ?? 1000` only when the cap is lower.
    2. Feed for `shootTimeMs ?? 1200`.
    3. `world.shoot` with `resolveTarget` taken at its first tick.
  - **intake:**
    - The run action adds its side(s) to `intakeRunning` on its first tick (no pivot delay in M1). Its end is set by the stop action, or by `timeMs`.
    - The stop action has id `<id>:stop`, depends on `stopAfter`, and on its tick marks the run action done and clears the sides.
    - Without `stopAfter` and without `timeMs`, the run action never finishes.
  - **flower:**
    1. Drive to `intakePose ?? default` via `(x, y+100)`. Default intake pose: flower 1 → `(1200.15, 430, 90)`, flower 2 → `(463.5, 2400.3, 0)`. The timeout is 5000, the radius 75, the angle lock 15.
    2. A straight move of −300 mm along the heading, with a 1000 ms timeout.
    3. Wait `intakeTimeMs`.
    4. `takeFlower`.
  - **wait:** `ms`.
  - **arm:** `waitBeforeMs + robot.servoMs + waitAfterMs`.
  - **section:** a `SimSet`.
  - **pickByHive:** `PickAction`. It chooses `a` when `world.hive.up === cell`, unless `force` or `opts.force` says otherwise.
  - **pickBySide:** `PickAction`. It chooses `a` when `pose.y < size / 2`.
  - Steps on a cycle (`findCycles`) are disabled.
- **simulate loop:**
  1. Every 20 ms tick the main set and call `world.collect`.
  2. At `t ≥ 30000 − forceParkMsLeft`, stop the main set. Spans still running get `cut: true`, and `intakeRunning` is cleared.
  3. From then on, run a `forcePark` `DriveFollower` to `park` with a 3000 ms timeout.
  4. Score at t = 30000.

- [ ] **Step 1: Write fixture builders** (`tests/fixtures/projects.ts`):
  - `shootOnly()`: start at `ROBOT_START_POS`, then `shoot(A)`.
  - `tipOnce()`: `shoot(A)`, then a drive to the garden, then a shoot.
    - The drive goes to `GARDEN_POS` (snapped, `pose: "GARDEN_POS"`). Heading 0, so the back mouth leads and sweeps the garden balls.
    - An `intake back` runs with `withPrev` on the drive, with `stopAfter` the drive.
    - The second `shoot(A)` comes after the drive.
  - `longWait()`: `wait 30000`.
  - `branchAfterTip()`: `tipOnce()` followed by `pickByHive(A)`.
    - Branch a holds `wait 100` named `upWait`.
    - Branch b holds `wait 100` named `downWait`.

  Fixtures use `newProject`, `newStep` and `insertStep` only. Project names: `ShootOnly`, `TipOnce`, `LongWait`, `BranchAfterTip`.
- [ ] **Step 2: Write the failing tests**
  - `shootOnly`:
    - the span runs 0 → 2000 ms (800 gate + 1200 feed), `held` ends at 0, and the up-Cell count is 4;
    - the score is 0 tips, LEAVE 3 (the start pose sits 20.8 mm off the wall and never moves), PARK 0.
  - `tipOnce`:
    - the second shot brings the count to 8, giving exactly one `tip` event, `hive.up === "B"`, `count === 0` and `score.tips === 20`;
    - the intake collected 4 garden balls (`collect` events) and never more than 4 held in any frame.
  - `auto target`: a shoot at the start pose (y 3417.5) resolves to A; at `B_SHOOT_POS` (y 321.89) it resolves to B.
  - `capture reach` (a `World` unit test): with the back side running, a ball 200 mm from the back mouth segment is not collected, one 40 mm away is, and a 5th ball is never collected when 4 are held.
  - `force park`:
    - `longWait` has its wait span `cut: true` at 27300;
    - the final frame is within 50 mm of `PARK_POSITION`, and `score.park === 5`.
  - `branch follows the sim's HIVE`: in `branchAfterTip`, `chosen.get(pick) === "b"`, `downWait` has a span and `upWait` does not.
  - `forcing a branch`: with `opts.force = {[pick]: "a"}`, `upWait` runs instead.
  - `driveStarts`: in `tipOnce` the drive starts at the start pose (the shoot doesn't move the robot).
  - `empty section is done at once` (Review Focus 5): an empty section followed by `wait 100` with `prev` gives the wait `start === 0`.
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Implement** `world.ts`, `build.ts`, `simulate.ts`.
- [ ] **Step 5: Run** → PASS. Also check a run is fast: `simulate(tipOnce())` takes < 50 ms (`performance.now()` assertion).
- [ ] **Step 6: Commit** — `git commit -am "World model and simulate()"`

---

### Task 6: Java export (whole OpMode and section)

**Files:**
- Create: `src/export/fmt.ts`, `src/export/template.ts`, `src/export/java.ts`
- Test: `tests/export.test.ts`, golden files under `tests/__golden__/`

**Interfaces:**
- Consumes: `Project`, `Step`, `resolveDeps` (Task 2), `simulate`, `SimResult` (Task 5).
- Produces: `num(n: number): string`; `posExpr(p: Pose, poses: NamedPose[]): string` (the pose name if it matches within 1 mm and 0.1°, else `new Position(x, y, Math.toRadians(deg))`); `exportOpMode(p: Project, sim?: SimResult): string`; `exportSection(p: Project, sectionId: string, sim?: SimResult): { method: string; callLines: string }`; `errorHeader(n: number): string` → `// KAutos: N errors, see checks before running` (M1 counts dependency cycles only; M2 widens it).

**What `exportOpMode` writes:**
- Start from the handoff §7 class with these substitutions (`template.ts` holds the fixed text):
  - **Class.** The class name and `@Autonomous(name = "<Name>", group = "Auto")`.
  - **Static fields.** Keep only `AUTO_LENGTH_MS = 30000`, `USE_LIMELIGHT = true` and `FORCE_PARK_MS_LEFT = <project>`. Drop `USE_HIVE_CHECK`, `LOOK_MS`, the flower constants and the `START_SHIFT_*` constants.
  - **Poses.** Emit `public static final Position ROBOT_START_POS`, `static final Position PARK_POSITION`, and one `static final Position` per named pose the auto uses.
  - **Robot set.** Rename the set field to `auto`.
  - **Alliance.** Set `initializeRobotConfig` to `AllianceColor.<alliance>`.
  - **Verbatim.** Copy `initializeRobot` with `auto`. Copy the init loop and main loop with `auto` in place of `redThreeTipSoloAuto`. Copy `initLoop()` and `stopEverythingButDrive()`. Keep the full import block, and add `PickBySideAction` when it is used.
- `runOpMode` body, in order:
  1. `initializeRobot()`.
  2. `delayBeforeStart`.
  3. `shooterRun`, exactly as handoff §7 lines 376–380.
  4. The top-level steps.
  5. `forcePark` to `PARK_POSITION`, with a 3000 ms timeout.
  6. The init loop and the main loop.
- After `runOpMode`, one `private KActionSet build<Cap(name)>()` per section, plus `build<Cap(name)>Up/Down` for `pickByHive` and `build<Cap(name)>Low/High` for `pickBySide`, in tree order.

**Statement emitters.** Every step is written in the same order: `new`, then `setName`, then the setters, then `setDependentActions` (left out when there are no deps), then `<list>.addAction`. At top level, steps with no deps get `setDependentActions(delayBeforeStart)`.

| Kind | Lines |
|---|---|
| **drive** | `IPurePursuitAction n = new AdaptivePurePursuitAction(driveTrain);` (or `PurePursuitAction`); `n.setPlanStartPosition(<planStart ?? sim.driveStarts>)`; one `addPosition` per waypoint (`addPosition(NAME)` if snapped, else `addPosition(x, y, deg)`); `setMaxTimeOutMS(<timeoutMs ?? ceil(simDuration*1.5/100)*100>)`; `setFinalSearchRadiusMM`; `setFinalAngleLockingThresholdDeg` |
| **shoot** | `new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign)`; `setTargetPoint(ShooterConfig.TARGET_POINT_1)` for A or `_2` for B. For `auto`, resolve with the sim's shot event and add the comment `// auto target, resolved from the sim`. Then `setShooterReadyTimeoutMs` and `setShootTimeMs` when set |
| **intake** | `new IntakeFullAction(stopper, intake.getModule(IntakeSide.BACK), 1_000_000, IntakeConfig.intakePower)` (`FRONT`; `intake` for both). With `timeMs`, that value replaces `1_000_000`. With `stopAfter`, add `IntakeStop <n>Stop = new IntakeStop(<n>)`, its name, `setDependentActions(<stopAfter name>)` and `addAction` |
| **flower** | `new FullFlowerAction(stopper, intake, <ms>, IntakeConfig.intakePower, flowerMech, driveTrain, <posExpr(intakePose)>, <flowerSideOnly>)`, then `n.getGoToFlower().setPlanStartPosition(<start>)` |
| **wait** | `new WaitAction(ms)` |
| **arm** | `new KServoAutoAction(flowerMech.getServo(), FlowerMech.<POS>_POS)`. Use the 4-argument form when waits are set |
| **section** | `KActionSet n = build<Cap>();` then deps then `addAction`. The builder does `new KActionSet()` and `setName` |
| **pickByHive** | `new PickByHiveAction(Cell.A, buildNUp(), buildNDown())`. The branch lists are never added to the parent |
| **pickBySide** | `new PickBySideAction(buildNLow(), buildNHigh())` |

- [ ] **Step 1: Write the failing tests**
  - `num` — `num(787) === "787"`, `num(3417.5) === "3417.5"`, `num(1.005) === "1.01"`, `num(-0) === "0"`, `num(259.120) === "259.12"`.
  - `posExpr` — the start pose gives `"ROBOT_START_POS"`; `(1,2,90)` gives `"new Position(1, 2, Math.toRadians(90))"`.
  - `golden OpMode` — `exportOpMode(tipOnce())` matches `tests/__golden__/TipOnce.java` via `expect(..).toMatchFileSnapshot(...)`. It also contains:
    - `public class TipOnce extends KOpMode`;
    - `setDependentActions(delayBeforeStart)` for the first shoot;
    - `.setPlanStartPosition(ROBOT_START_POS)` and `.addPosition(GARDEN_POS)` on the drive;
    - an `IntakeStop` whose dependency is the drive;
    - `AllianceColor.RED`;
    - no `START_SHIFT`;
    - balanced braces.
  - `branches are passed, not added` — `exportOpMode(branchAfterTip())` contains `new PickByHiveAction(Cell.A, build<Pick>Up(), build<Pick>Down())`. It never contains `auto.addAction(upWait)`. Inside `build<Pick>Up()` it has `.addAction(upWait)`.
  - `section export` — `exportSection` on a section holding `wait 100` returns a method that starts with `private KActionSet build`. Its `callLines` hold exactly 3 lines: build, setDependentActions or a comment, addAction.
  - `empty builder is valid` (Review Focus 5) — an empty section exports `KActionSet s = new KActionSet(); s.setName("s"); return s;` with nothing else inside.
  - `blue alliance` — with `alliance: "BLUE"` the output has `AllianceColor.BLUE` and the same numbers.
  - `deterministic` — two exports of the same project are byte-identical.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**. The first run writes the golden file. **Read `TipOnce.java` against handoff §7 and §8 before accepting it**: deps, plan start, timeouts and names.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -am "Java export: OpMode and section"`

---

### Task 7: Compile check against the robot repo

**Files:**
- Create: `tools/compile-check.mjs`, `tools/export-fixture.ts` (writes `exportOpMode(tipOnce())` and `exportOpMode(branchAfterTip())` to `$CLAUDE_JOB_DIR/tmp` or `os.tmpdir()`, run via `node --experimental-strip-types`)

**Interfaces:**
- Produces: `npm run compile-check -- <File.java> [...]`.
  1. Read `ROBOT_REPO`, defaulting to `~/Robotics/FtcRobotController`.
  2. For each file, refuse if `TeamCode/src/main/java/org/firstinspires/ftc/teamcode/kalipsorobotics/biobuzz/<File.java>` already exists.
  3. Copy the files in.
  4. Run `./gradlew :TeamCode:compileDebugJavaWithJavac -q` with `cwd = ROBOT_REPO`.
  5. Delete the copied files in `finally`.
  6. Print `compile-check: OK` or the gradle error lines, and exit with the gradle code.
  - Nothing else in that repo is touched. Before running, check `git -C $ROBOT_REPO status --porcelain`, and print it afterwards to show it is unchanged.

- [ ] **Step 1:** Write `tools/compile-check.mjs` and `tools/export-fixture.ts`.
- [ ] **Step 2: Verify the guard.** Run `rtk npm run compile-check -- TwoTipSoloAuto.java` against a file named like an existing auto. Expected: it refuses with "exists", exits non-zero, and the robot repo `git status` is unchanged.
- [ ] **Step 3: Verify the real compile.** Run `node --experimental-strip-types tools/export-fixture.ts`, then `rtk npm run compile-check -- <tmp>/TipOnce.java <tmp>/BranchAfterTip.java`. Expected: `compile-check: OK`. If gradle can't run on this machine (no SDK), record the exact error in the task report and continue; it does not block M1.
- [ ] **Step 4: Commit** — `git commit -am "compile-check tool"`

---

### Task 8: Library storage and autosave

**Files:**
- Create: `src/store/library.ts`
- Test: `tests/library.test.ts`

**Interfaces:**
- Consumes: `Project`, `newProject`, `validateProjectName`.
- Produces: `type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">`; `KEYS = { autos: "kautos.v1.autos", poses: "kautos.v1.poses", defaults: "kautos.v1.defaults", open: "kautos.v1.open" }`; `listAutos(st): { id, name, updatedAt }[]` (newest first); `loadAuto(st, id): Project | null`; `saveAuto(st, p): { ok: true } | { ok: false; reason: string }` (sets `updatedAt`); `deleteAuto(st, id)`; `duplicateAuto(st, id): Project` (new id, name `<Name>Copy`, with a number suffix if taken); `renameAuto(st, id, name): string | null`; `isProject(v: unknown): v is Project` (a structural check of the required fields); `debounce<T extends unknown[]>(fn: (...a: T) => void, ms: number): (...a: T) => void`.

- [ ] **Step 1: Write the failing tests** (using an in-memory `Store` object)
  - Save, then list, then load: you get the same project back.
  - `duplicateAuto` gives `"TipOnceCopy"`, then `"TipOnceCopy2"`.
  - `renameAuto` to `"bad name"` returns a reason, and to an existing name returns a reason.
  - `corrupt storage` (Review Focus 3):
    - `autos` holding `"{not json"` gives `listAutos` → `[]` without throwing;
    - an `autos` object with one valid and one `{foo:1}` entry lists only the valid one.
  - `quota error`: when `setItem` throws, `saveAuto` returns `{ ok: false }` and does not throw.
  - `debounce`: with fake timers, 3 calls within 500 ms run once, using the last arguments.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -am "Local library and autosave"`

---

### Task 8b: Pivot step and mechanism state

**Files:**
- Modify: `src/model/types.ts`, `src/model/project.ts` (`newStep` defaults), `src/sim/world.ts`, `src/sim/build.ts`, `src/sim/simulate.ts`, `src/export/java.ts`
- Modify: `tests/fixtures/projects.ts` (add `flowerTrip`)
- Test: `tests/mechanism.test.ts`, `tests/export.test.ts` (new golden `tests/__golden__/FlowerTrip.java`)

**Interfaces:**
- Consumes: the `Step` union, `World`, `build`, `Frame`, `exportOpMode`.
- Produces:
  - A new step kind `{ kind: "pivot"; params: { side: "front" | "back"; pos: "up" | "down" } }`. `newStep("pivot")` defaults to `{ side: "back", pos: "down" }`.
  - `World.mech: { front: { down: boolean; running: boolean }; back: { down: boolean; running: boolean }; arm: "UP" | "HOVER" | "DOWN" }`. It replaces `intakeRunning` (keep `collect` reading `mech.<side>.running`).
  - `Frame` gains `front`, `back` (each `{ down, running }`) and `arm`, copied from `world.mech` every tick.

- [ ] **Step 1: Write the failing tests** in `tests/mechanism.test.ts` (spec §8.2 "Mechanism state"):
  - `starts stowed`: frame 0 has `front.down === false`, `back.down === false`, `arm === "UP"`, and nothing running.
  - `intake lowers and runs`: an Intake `side: "back"` step gives `back.down && back.running` while it runs. After its `IntakeStop` (the `stopAfter` pair), `back.running === false` and `back.down === true`.
  - `pivot timing`: a lone Pivot `{ back, down }` lasts `robot.pivotMs` (400) and sets `back.down` when it finishes. A Pivot `{ back, up }` with the arm at DOWN lasts `servoMs + pivotMs` (700) and ends with `arm === "UP"` and `back.down === false`. A Pivot `{ front, up }` with the arm at DOWN lasts 400 and leaves the arm at DOWN.
  - `arm step sets arm`: Arm `HOVER` gives `arm === "HOVER"` once it finishes.
  - `flower leaves arm down`: after a Flower step, `arm === "DOWN"`, `back.down === true`, and `back.running === false`. HOVER appears in at least one frame during it.
- [ ] **Step 2: Run** `rtk npx vitest run tests/mechanism.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
  - **Model:** add the type and its default.
  - **World:** add `mech`.
  - **build.ts:**
    - The intake phase sets `down` and `running` for its sides; the stop clears `running`.
    - `arm` sets `mech.arm` when it finishes.
    - `pivot` is a `Seq` of an optional arm-up phase (when side is `back`, pos is `up` and the arm is not UP: `servoMs`, then `arm = "UP"`) followed by `wait(pivotMs)`, then it sets `down`.
    - `flower` sets `back.down` and `back.running` at its start, sets the arm to DOWN at push-in start, then HOVER for the middle third of push-in, then DOWN, and clears `back.running` at its end.
  - **simulate.ts:** copy `mech` into each `Frame`.
  - **java.ts:** `pivot` emits `IntakeModuleLower <v> = new IntakeModuleLower(intake.getModule(IntakeSide.BACK));` (or `IntakeModuleRaise`, or `FRONT`), plus `setName`.
- [ ] **Step 4: Fixture and golden.**
  - Add `flowerTrip()` to the fixtures: preload shoot A, then Pivot back down, then Arm DOWN, then Flower 2, then Arm UP, then a Drive back, then shoot (auto).
  - Add `FlowerTrip.java` to `export.test.ts` as a golden, generated once, read and checked by hand against handoff §6 constructors.
  - Don't edit the existing goldens. They must still match.
- [ ] **Step 5: Run** `rtk npm test` → all PASS, then `rtk npm run build`. Then `rtk npm run compile-check` with the FlowerTrip export, the same way as Task 7 → `compile-check: OK`.
- [ ] **Step 6: Commit**: `git commit -am "Pivot step and mechanism state in the sim"`

### Task 8c: Trips

**Files:**
- Create: `src/model/trips.ts`
- Modify: `src/model/types.ts` (`Project.tripColors?: Record<number, string>`)
- Test: `tests/trips.test.ts`

**Interfaces:**
- Consumes: `Project`, `Step`, `resolveDeps` (for `withPrev`).
- Produces: `trips(p: Project): Map<string, number | null>`, mapping every step id in the tree (including sections, branch containers and their children) to a 1-based trip index, or `null` after the last shot. Also `tripCount(p: Project): number`.

- [ ] **Step 1: Write the failing tests** (rules in spec §7 "Trip colours"):
  - `preload alone`: [shoot, drive, intake, shoot] → 1, 2, 2, 2.
  - `after last shot is null`: [shoot, drive(park)] → 1, null.
  - `withPrev joins its partner`: [shoot, drive, intake(withPrev), shoot] → the intake gets the drive's trip, 2. And [shoot, shoot, intake(withPrev)], where the intake runs alongside the second shot → 2, not null.
  - `section shares the walk`: [shoot, section[drive, shoot], drive, shoot] → section children 2, 2, and the last drive and shot 3. The section's own id gets the trip of its first child.
  - `branch lineage`: [shoot, pickByHive{a:[drive, shoot, drive, shoot], b:[drive, shoot]}, drive, shoot]. Arm a gives 2, 2, 3, 3 and arm b gives 2, 2. The trailing drive and shot get 4, which is max(a, b) + 1. The pick's own id gets 2.
  - `empty`: a project with no shoot maps every step to null, and `tripCount` is 0.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** as one recursive walk carrying the open trip index. **Step 4: Run** `rtk npm test` → PASS, then `rtk npm run build`.
- [ ] **Step 5: Commit**: `git commit -am "Trips derived from shots"`

---

### Task 9: App shell, theme, session and autosave

**UI decisions** (apply to Tasks 9–19; where they differ from spec §14 or the old Tasks 9–12, these win, per §14's pointer to v4):
1. **Visual source.** Design v4, `~/Updates/KAutos/design/v4/` (called `v4/` below). Port, don't re-derive: `system/tokens.css` is copied verbatim; `flows/flows.css` is copied with its selectors kept; `system/field.js`, `flows/field.js` and `flows/kit.js` functions are ported to TS/JSX as each task names them. Mock data in those files (`F`, `P`, `trips`, `park`, `upBlocks`, the hard-coded problem rect) is **not** ported; geometry comes from `project.field` / `project.robot`, data from the sim.
2. **The field is React SVG in mm, not Canvas 2D.** This supersedes "Canvas 2D" in the plan header. The SVG has a mm `viewBox`, and zoom and pan change the viewBox. Colours go in `style` props as `var(--token)`, because SVG presentation attributes don't resolve `var()`. The theme toggle then needs no re-render. Screen-constant widths use `w / s` as in `field.js`, where `s` is px per mm.
3. **Trip colour.** `--trip-((n−1) % 4 + 1)`. Steps after the last shot (`null`) use `--park`. `Project.tripColors[n]` overrides. `Step.color` (the old Scout palette from `newStep`) is ignored by the UI. Branch arms follow the trip *number* from `trips()`, so trip 3 is the same colour on both sides.
4. **Trip line = `sim.trails`.** The trails already cut corners. The selected trip draws last, at 3 px, with its swept band: `stroke-width = robot.width`, opacity `--trip-band`. Other trips are 2 px at `--trip-quiet`. The selected drive's waypoints draw as node squares joined by a thin `rounded()` polyline. Branch ghosts are `rounded()` waypoint polylines of the other arm, which needs no extra sim.
5. **v4 overrides of the old plan.**
   - No opponent-half hatch; only the first-run blue scrim dims the blue half.
   - No tip flash, because v4 bans pulsing. The timeline marks tips instead.
   - Double-click inserts a node (not Alt-click).
   - Heading snaps in 15° steps (not 5°).
   - Cells are 460 × 400 mm, ported from `cell()`.
   - Fonts are the system stack from `tokens.css`. Drop the Lexend/Figtree links from `index.html`.
   - Playback is 1× only. v4's transport has no speed control (After M1).
6. **Keys.**
   - `A` opens Add step (v4). Inside the menu, with an empty query: `D` Drive, `S` Shoot, `I` Intake, `P` Pivot, `F` Flower, `R` Flower arm (the `arm` kind), `W` Wait, `B` Branch on HIVE, `Y` Branch on side, `G` Group (section).
   - Global: `Space` play, `←`/`→` ±100 ms, `⌘Z`/`⇧⌘Z`, `Delete`/`Backspace`, `⌘E` export.
   - No direct-add letters outside the menu, and no `⌘N`/`⌘K`; the browser owns `⌘N`, and the full set is M4 (spec §17).
   - One owner: every global key goes through the pure `keyAction` (Task 9), with precedence typing target → open menu or sheet → draw tool → selected waypoint → selected step.
7. **Row labels.** A step row shows `step.name` (the Java identifier), plus a derived muted summary (`stepSummary`). Prose labels like "Lift back intake" are not M1. Trip groups are labelled `Trip n` plus `tripLabel`.
8. **Dependencies.** The row shows `depLabel` as its summary when the mode is not `prev`. The editor is a Starts segmented control in the inspector: After previous / With previous. Custom lives under ▸ Advanced.
9. **Branch side switch writes `params.force`.** It is undoable and autosaved. It does not reach Java (only the sim reads it), and it is the spec §8.4 "force branch" toggle. The inspector offers "Follow the sim" to clear it. Plan starts and default timeouts in exported Java follow the side the sim ran. The other side's drives already export with `// plan start not simulated` (checked: no NaN, no throw).
10. **First run is UI state, not model state.** The first-run screen shows while `steps.length === 0` and the start isn't confirmed in this session. Checklist ticks are derived.
11. **Problems.** M1 has no checks engine. The banner shows sim-derived problems and export failures (Task 16). Suggested fixes ("Move 50 mm") and the zoom-to-clash are deferred, because the core can't compute them yet.
12. **Fixture URLs (dev only).** Visual checks need data in a fresh headless profile. In `import.meta.env.DEV`:
    - `?fixture=<name>|all` dynamic-imports `tests/fixtures/projects.ts`. It saves the fixture as a normal auto (or opens the stored one of that name) and opens it. `all` saves every fixture.
    - `&select=<stepName>`, `&t=<ms>` and `&theme=light|dark` set the initial state.
    - Later tasks add `&open=add|export|library` and `&tool=draw`.
13. **Visual check procedure (V).** Each UI task ends with it.
    1. Run `rtk npm run dev -- --port 5173 --strictPort` in the background.
    2. Screenshot with the same Chrome flags as `/Users/darren/Updates/_tools/shot.sh`, plus `--virtual-time-budget=3000` so the fixture import and the sim finish first: `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --disable-gpu --hide-scrollbars --window-size=1440,900 --virtual-time-budget=3000 --screenshot=/tmp/kautos-<task>.png "http://localhost:5173/?<params>"`.
    3. Read the PNG and the named v4 PNG side by side. Compare layout, spacing, type, colour and states, not content (the fixtures aren't TwoTipSoloAuto).
    4. Fix every non-content difference, or list it in the task report.
    5. Stop the dev server.

**Files:**
- Create: `src/ui/tokens.css` (verbatim copy of `v4/system/tokens.css`), `src/ui/app.css` (copy of `v4/flows/flows.css`), `src/ui/Icon.tsx`, `src/ui/session.ts` (pure), `src/ui/useSession.tsx`, `src/ui/ui.tsx`, `src/ui/TopBar.tsx`
- Modify: `src/ui/App.tsx`, `src/main.tsx` (import `tokens.css` then `app.css`), `index.html` (drop font links), `src/store/library.ts` (`debounce` gains `flush`)
- Delete: `src/ui/styles.css`
- Test: `tests/session.test.ts`, `tests/library.test.ts` (add `flush`)

**Interfaces:**
- Consumes: `Store`, `KEYS`, `listAutos`, `loadAuto`, `saveAuto`, `debounce` (library); `newProject`, `findStep` (project); `History` (history); `simulate`, `SimResult` (sim).
- Produces:
  - `library.ts`: `debounce` now returns `((...a: T) => void) & { flush(): void; cancel(): void }`. `flush` runs a pending call at once with its last arguments; with nothing pending it does nothing.
  - `session.ts`:
    - `type Sel = { kind: "none" } | { kind: "start" } | { kind: "step"; id: string } | { kind: "waypoint"; id: string; index: number }`.
    - `type ThemePref = "system" | "light" | "dark"`; `THEME_KEY = "kautos.v1.theme"`.
    - `freshProject(st: Store, alliance?: "RED" | "BLUE"): Project` — `newProject` with the first free name of `NewAuto`, `NewAuto2`, …
    - `type KeyCmd = "play" | "back100" | "fwd100" | "undo" | "redo" | "export" | "addStep" | "deleteStep" | "deleteNode" | "drawUndoPoint" | "drawFinish" | "drawCancel"`.
    - `keyAction(e: { key: string; meta: boolean; shift: boolean; typing: boolean }, ctx: { tool: "select" | "draw" | "pan"; sel: Sel; overlay: boolean }): KeyCmd | null`:
      - `typing` (focus in an input, textarea or select) or `overlay` (a menu or sheet owns the keys) → `null`, including `⌘Z`/`⇧⌘Z`, so a field's own text undo works;
      - in the draw tool, `Backspace` → `drawUndoPoint`, `Enter` → `drawFinish`, `Escape` → `drawCancel`;
      - `Delete`/`Backspace` → `deleteNode` with a waypoint selected, `deleteStep` with a step selected, else `null`;
      - otherwise `Space`, `←`, `→`, `⌘Z`, `⇧⌘Z`, `⌘E` and `A` map to their commands.
      - One `keydown` listener in `App.tsx` dispatches the commands; later tasks implement them.
    - `openAuto(st: Store, id: string | null): { project: Project; error: string | null }` — `loadAuto`, then a trial `simulate`. If the id is missing, it returns a fresh project with `error: null`. If the load or the sim throws, it returns a fresh project and `error = Couldn't open "<name>": <message>`. It never writes.
  - `useSession.tsx`: `SessionProvider` and `useSession()`, returning:
    - project: `{ project, sim, apply(fn: (p: Project) => Project, mode?: "push" | "live"), undo(), redo(), canUndo, canRedo }`;
    - selection and time: `{ sel, select(s: Sel), t, setT(ms), playing, setPlaying(b) }`;
    - storage: `{ save: "saved" | "saving" | { error: string }, openId(id), newAuto(), libraryVersion }`;
    - first run, theme and tool: `{ startConfirmed, confirmStart(), theme: ThemePref, setTheme(t), tool: "select" | "draw" | "pan", setTool(t) }`.
    - `"live"` replaces the shown project without a history entry (drags). The next `"push"` commits once from the pre-drag state.
    - `sim = simulate(useDeferredValue(project))`.
    - Autosave is `debounce(saveAuto, 500)`. It flushes on `pagehide`, on `visibilitychange` to hidden, and before `openId` / `newAuto`. The open id goes under `KEYS.open`.
  - `ui.tsx`: `Button`, `Seg<T>({ options, value, onChange })`, `Key`, `Disclosure`, `Popover` (closes on Esc and on outside click), `Toast` (one at a time, with an optional Undo action). Classes come from `app.css` (`.btn`, `.seg`, `.key`, `.pop`).
  - `Icon.tsx`: `Icon({ name: IconName; size?: number })`. The paths come from `v4/flows/icons.js`, plus lucide `sun`, `moon` and `monitor`. It renders a 24-unit viewBox with `stroke="currentColor"` at stroke 1.5.

**Layout** (the `body` grid in `flows.css`):
- **Top bar** (`.top`): the wordmark, `/`, and the title button (the library, Task 18). The alliance swatch and label. Then the spacer, the save state (`Saved` / `Saving` / `Not saved: <reason>`), the theme button (cycles system → light → dark, with the `monitor` / `sun` / `moon` icons), and **Export Java** (`.btn.primary`, Task 17).
- **Grid areas:** `aside.left`, the `main .canvas`, the `.timeline`, and `aside.right`. Panes stay empty placeholders until their tasks land.
- **Theme:** `data-theme` on `<html>` comes from the pref, or from `matchMedia("(prefers-color-scheme: dark)")` with a change listener when the pref is `system`. `data-alliance` on `<html>` comes from `project.alliance`.

- [ ] **Step 1: Write the failing tests**
  - `debounce flush` (`tests/library.test.ts`, fake timers): two calls, then `flush()`, run `fn` once with the second call's arguments, and nothing runs after 500 ms more. `flush()` with nothing pending never calls `fn`.
  - `freshProject`: with `NewAuto` stored, the name is `"NewAuto2"`.
  - `keyAction never steals typing` (Review Focus 7): `Backspace` and `Delete` with `typing: true` give `null` for a selected step and for a selected waypoint. With `typing: false` they give `deleteStep` / `deleteNode`. In the draw tool `Backspace` gives `drawUndoPoint`, even with a step selected. `A` with `overlay: true` gives `null`.
  - `openAuto survives malformed steps`:
    - store a project that passes `isProject` but has `steps: [{ id: "x" }]`;
    - `openAuto(st, thatId)` returns `error` containing its name and a project with a new id and `steps: []`;
    - `st.getItem(KEYS.autos)` is byte-identical before and after.
  - `openAuto missing id`: it returns a fresh project and `error === null`.
- [ ] **Step 2: Run** `rtk npm test` → FAIL.
- [ ] **Step 3: Implement** the files above.
  - `App.tsx` reads the start-up order: fixture param (dev) → `KEYS.open` → `freshProject`.
  - An `openAuto` error shows as a `Toast` for now; Task 16 moves it into the banner.
- [ ] **Step 4: Verify.** `rtk npm test` → PASS; `rtk npm run build` → succeeds. In the dev server, open `?fixture=tipOnce`, then load `/` without the param: TipOnce reopens via `KEYS.open`.
- [ ] **Step 5: Visual check (V).** Use `?fixture=flowerTrip&theme=light` and `&theme=dark`. Compare the chrome only (top bar, column widths, surfaces, hairlines, save state) against `v4/system/app-light.png` and `app-dark.png`. The theme button cycles, and `system` follows the OS setting.
- [ ] **Step 6: Commit.** `git add -A && git commit -m "UI shell: v4 tokens, theme, session, autosave with flush"`

---

### Task 10: Field view, trip paths and robot sprite

**Files:**
- Create: `src/ui/view.ts` (pure), `src/ui/fieldGeom.ts` (pure), `src/ui/Field.tsx`, `src/ui/Robot.tsx`
- Test: `tests/view.test.ts`, `tests/fieldGeom.test.ts`

**Interfaces:**
- Consumes: `Project`, `SimResult`, `Frame`, `FieldParams`, `trips`, `Vec`, `toDeg`, `wrapDeg`; `useSession` (Task 9).
- Produces:
  - `view.ts`:
    - `type View = { x: number; y: number; w: number; h: number }` (the viewBox in mm);
    - `fitView(size: number, pad = 60): View` → `{ -pad, -pad, size + 2·pad, size + 2·pad }`, as in `field.js`;
    - `zoomAt(v: View, at: Vec, factor: number): View`, which keeps `at` fixed, clamped to 0.5–8× of fit;
    - `panBy(v, dx, dy): View`;
    - `clientToField(v: View, box: { left: number; top: number; width: number; height: number }, c: Vec): Vec`, which honours `preserveAspectRatio="xMidYMid meet"`;
    - `pxPerMm(v, box): number`;
    - `zoomLabel(v, fit): string`, giving `"Fit"` or `"150%"`.
  - `fieldGeom.ts`:
    - `rounded(pts: Vec[], r = 260): string` — ported from `KF.rounded`, with points as `Vec`. Zero-length segments get no fillet, so there is no NaN.
    - `polyD(pts: Vec[]): string`.
    - `chevrons(pts: Vec[], stepMm: number, endPadMm: number): { x: number; y: number; deg: number }[]` — replaces `KF.arrows` (`getTotalLength`). The first chevron is at `0.6 · step`, and none sits within `endPad` of the end.
    - `tripColor(p: Project, n: number | null): string`.
    - `frameAt(sim, t): Frame` (index `floor(t / 20)`, clamped).
    - `ballsAt(sim, t, field): Vec[]` — garden balls not yet collected by `t`.
    - `robotState(f: Frame): { front: "up" | "down"; back: "up" | "down"; arm: "up" | "hover" | "down"; balls: number }` — the adapter to `robot()`'s arguments.
    - `turretDeg(f: Frame, field: FieldParams): number` — the angle to the auto-resolved Cell (A when `y > size / 2`), relative to the heading.
    - `tripPaths(p, sim, tm: Map<string, number | null>): { stepId: string; trip: number | null; pts: Vec[] }[]` — one per drive or flower step with a trail, at any depth.
    - `shotMarks(p, sim, tm): { stepId: string; trip: number | null; at: Vec; cell: "A" | "B" }[]` — from `shot` events, at the frame pose at the event time.
  - `Robot.tsx`: `Robot({ x, y, deg, state, turret, s, ghost? })`. It is a JSX port of `KF.robot()` from `v4/system/field.js`, keeping the same local coordinates and encodings. Filter ids come from `useId()`. `ghost` draws only the dashed footprint, which Tasks 12 and 19 use.
  - `Field.tsx`: `Field({ tool, children? })`. `children` are extra SVG layers in mm, drawn above the paths and below the robot; Tasks 14, 15 and 19 pass them.

**Layers** (ported from `render()` in `v4/flows/field.js`, bottom to top):
1. The mat, tile seams, dashed midline, alliance tape and wall.
2. The HIVE frame and legs, and the inactive blue-side Cells.
3. Cells A and B via a JSX port of `cell()`, using `frame.up` and `frame.count` at `t`.
4. Flowers 1–4 via `flowerShape`. A flower is coloured when the selected trip contains a Flower step for it.
5. Remaining garden balls as 71 mm circles (`--mark-fill`, `--text-3` stroke). This one is not in v4.
6. The start ghost: a dashed footprint at `project.start`.
7. `children`.
8. Trip paths: quiet trips first, the selected trip (the trip of `sel`) last with its band and chevrons. Flower trails draw solid; v4's dashed push-in needs sub-step spans the sim doesn't expose.
9. Shot marks: the aim line, the ring, and the trip tag (offset +200, −200 mm).
10. The force-park path (`sim.trails.get("forcePark")`), dotted in `--park`, with a footprint ghost at `project.park`.
11. The robot at `frameAt(t)`.

Below the field:
- the tools rail (`.tools`: Select, Draw path, Pan; Draw is enabled in Task 14);
- the zoom control (`.zoom`: +, `zoomLabel`, −; clicking the label fits).

Controls:
- the wheel zooms at the cursor;
- with the Pan tool, or by dragging empty field with the middle button, it pans;
- the field box is tracked with a `ResizeObserver` to get `s`.

- [ ] **Step 1: Write the failing tests**
  - `view.test.ts`:
    - `clientToField` round-trips the 4 corners and the centre of `fitView(3606.8)` in an 800 × 600 box, letterboxed;
    - `zoomAt` keeps the point under the cursor fixed;
    - `zoomLabel(fit, fit) === "Fit"`, and at a view 1.5× smaller it gives `"150%"`.
  - `fieldGeom.test.ts`:
    - `rounded` of `[(0,0), (1000,0), (1000,1000)]` contains one `Q1000,0`;
    - `rounded` with a duplicated point contains no `NaN`;
    - `chevrons` on a 1000 mm straight line with step 200 and pad 50 gives x = 120, 320, 520, 720, 920, all at `deg 0`;
    - on a vertical line it gives `deg 90`;
    - `tripColor` gives `var(--trip-1)` for 5, `var(--park)` for `null`, and the override for `tripColors {2: "#123456"}`;
    - `robotState` maps `{ back: { down: true, running: true }, arm: "HOVER" }` to `back: "down", arm: "hover"`;
    - `turretDeg` for a frame at `(500, 2114.93, 90°)` (Cell A due +x) gives −90;
    - `frameAt(sim, 1234).t === 1220`;
    - `ballsAt` in `tipOnce` drops a ball after its `collect` event;
    - `tripPaths(flowerTrip)` has one entry per drive and flower step, with trips matching `trips()`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** the four files, and mount `Field` in `main .canvas`.
- [ ] **Step 4: Verify.** `rtk npm test` → PASS; `rtk npm run build` → succeeds.
- [ ] **Step 5: Visual check (V).** Use `?fixture=flowerTrip&select=drive1&t=4000` in both themes, against the field in `v4/system/app-light.png` / `app-dark.png`. Check the mat tone, the muted tape, the Cells, the band, the chevrons, and the robot reading as a machined part with the correct intake and arm state. Also compare the robot at fit zoom against `v4/system/robot.png`.
- [ ] **Step 6: Commit.** `git add -A && git commit -m "Field view: v4 drawing, trip paths, robot sprite from Frame"`

---

### Task 11: Timeline and playback

**Files:**
- Create: `src/ui/timeline.ts` (pure), `src/ui/labels.ts` (pure), `src/ui/Timeline.tsx`
- Test: `tests/timeline.test.ts`

**Interfaces:**
- Consumes: `trips`, `SimResult`, `Span`, `useSession`.
- Produces:
  - `labels.ts`: `tripLabel(steps: Step[]): string` for the steps of one trip group:
    - `"Flower n"` if it has a flower step;
    - otherwise `"Garden"` if it has an intake;
    - otherwise `"Preload"` if it has no drive;
    - otherwise `"Cell A"` / `"Cell B"` from its shoot target (`"Shoot"` for auto).
  - `timeline.ts`:
    - `type Block = { trip: number | null; label: string; a: number; b: number; stepIds: string[]; ticks: number[]; hit: [number, number] | null }` (ms);
    - `timelineBlocks(p, sim, tm): Block[]` — walk the run order (top level; section children inline; for a branch, the chosen side's steps inline). Merge **consecutive** steps with an equal trip index into one block, and never sort. `a` / `b` are the min start / max end of the members' spans (a null end counts as `forceParkT`). `ticks` are the later members' starts. `hit` spans the members' `cut` / `timedOut` spans. Labels are `Trip n · tripLabel` or, for `null`, the step's name.
    - `stepStarts(sim): number[]` (sorted, unique);
    - `nextStart(starts, t, dir: 1 | -1): number`;
    - `endT(sim): number` = `mainDoneT ?? forceParkT`.
- `Timeline.tsx`: a port of `Kit.timeline()` and `blocksHTML()` from `v4/flows/kit.js`, with the `.timeline .transport .ruler .lane .blk .playhead` CSS.
  - **Transport:** Play (`.btn.primary.lg`, toggling Pause); back / forward jump via `nextStart`; the clock reads `14.0 s of 28.4 s`; key hints sit at the right.
  - **Ruler:** 0–30 s. Block tints use `color-mix(in srgb, <tripColor> 14%|24%, var(--surface))` as in `Kit.tint`.
  - **Markers:** tip events (`"Cell A tips"` under the lane) and a 27.3 s force-park tick.
  - **Scrub:** a pointer on the ruler or lane sets `t`, snapped to 20 ms. Clicking a block selects its first step.
  - **Playback:** `requestAnimationFrame` at 1×, stopping at `endT`. `Space` toggles and `←`/`→` steps ±100 ms; keys are ignored while an input has focus.

- [ ] **Step 1: Write the failing tests**
  - `blocks merge consecutive trips` — in `tipOnce`:
    - 2 blocks: `Trip 1 · Preload`, then `Trip 2 · Garden` with the drive, the intake and the shoot;
    - block 2's `ticks` include the second shoot's start;
    - `a` of block 2 equals the drive span's start.
  - `never reorders` — `[shoot, section[drive, shoot, drive, shoot], intake(withPrev)]` (the withPrev-after-container case from the ledger) gives block trips `[1, 2, 3, 2]` in list order.
  - `cut shows as hit` — `longWait`'s block has `hit[0] === 27300`.
  - `branch follows chosen side` — `branchAfterTip` blocks contain `downWait` and not `upWait`.
  - `nextStart` — forward from 0 gives the second start; backward from the first gives 0.
  - `tripLabel` — `[flower(2)]` gives `"Flower 2"`; `[shoot]` gives `"Preload"`; `[drive, intake, shoot]` gives `"Garden"`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.**
- [ ] **Step 4: Verify.** Tests and build pass. In the dev server, Space plays, the robot and Cells move, and scrubbing works.
- [ ] **Step 5: Visual check (V).** Use `?fixture=flowerTrip&t=4000` against the timeline strip of `v4/system/app-light.png`.
- [ ] **Step 6: Commit.** `git add -A && git commit -m "Timeline blocks by trip, scrub and playback"`

---

### Task 12: Step tree and Add step menu

**Files:**
- Create: `src/ui/tree.ts` (pure), `src/ui/StepTree.tsx`, `src/ui/AddStepMenu.tsx`
- Modify: `src/ui/labels.ts` (`stepSummary`, `depLabel`), `src/ui/useSession.tsx` (`ghostAt: number | null`, the start time the Add step ghost previews), `src/ui/Field.tsx` (draws it)
- Test: `tests/tree.test.ts`

**Interfaces:**
- Consumes: `newStep`, `insertStep`, `removeStep`, `moveStep`, `findStep`, `resolveDeps`, `trips`, `tripLabel`, `Sel`, `useSession`, `Popover`, `Toast`, `Icon`.
- Produces:
  - `labels.ts`:
    - `depLabel(list: Step[], s: Step): string` gives `"after <prev>"`, `"with <prev>"`, `"after a, b"` or `"start"`;
    - `stepSummary(s: Step, p: Project): string` gives:
      - drive `"3 points"`;
      - shoot `"Cell A"` / `"auto"`;
      - intake `"back · until drive1"` / `"back · 800 ms"`;
      - pivot `"back down"`;
      - flower `"Flower 2"`;
      - wait `"0.5 s"`;
      - arm `"HOVER"`;
      - section `"4 steps"`;
      - branch `"Cell A"` / `"by side"`.
  - `tree.ts`:
    - `type Row = { type: "trip"; key: string; trip: number; label: string; depth: number; start: number | null; stepIds: string[] } | { type: "step"; step: Step; depth: number; start: number | null; trip: number | null; owner: string | null; branch: "a" | "b" | null; index: number } | { type: "branch"; step: Step; depth: number; side: "a" | "b" } | { type: "otherSide"; step: Step; depth: number; side: "a" | "b"; count: number }`.
    - `buildRows(p, sim, tm, open: Set<string>): Row[]`, flattened in list order:
      - per list, consecutive steps with an equal non-null trip get a trip row, with key `${owner}:${branch}:${index}`; their steps go one level deeper and show only when the key is in `open`;
      - `null`-trip steps get no group;
      - a section is a step row with its children nested (open by default; closed when `step.collapsed`);
      - a branch is a `branch` row, then the rows of `side = params.force ?? sim.chosen.get(id) ?? "a"`, then one `otherSide` row.
    - `insertTarget(p, sel: Sel, branchSide: (id: string) => "a" | "b"): { owner: string | null; branch: "a" | "b" | null; index: number; afterName: string | null }`:
      - after the selected step in its list;
      - for a selected branch, at the end of its shown side;
      - for a waypoint, after its drive;
      - otherwise at the end of the top level.
- **`StepTree.tsx`** (`aside.left`, ported from the `.row .trip .group .ind1 .rule .addbar` markup in `v4/system/app.html`):
  - **Top:** the Start pose card (`.start`, `x, y · deg`, with Edit selecting `{kind: "start"}`). Then a Steps header with `endT`.
  - **Rows:** the icon, the name, the muted summary (or `depLabel` when not `prev`), and the start time in mono from the span (`—` if it never ran). The selected row is `.row.now`.
  - **Trip groups:**
    - a trip row shows its swatch (`tripColor`), `Trip n` and `tripLabel`;
    - it opens automatically when it holds the selection.
  - **Icons per kind:**
    - `route` drive, `target` shoot, `intake` intake;
    - `down` / `up` for pivot and arm by position;
    - `push` flower, `wait` wait, `file` section, `branch` branches.
  - **Gaps:** hovering a gap between rows shows the ink insert line (`.rule`). Clicking it opens Add step at that gap.
  - **Moving:** native HTML drag and drop reorders within and between lists through `moveStep`.
  - **Deleting:** the `deleteStep` command (Task 9 `keyAction`) removes the selected step and shows the toast `Deleted "<name>" · Undo`, where Undo calls `undo()`.
  - **Selecting** a step sets `t` to its span start.
  - **Bottom bar** (`.addbar`): Add step with an `A` keycap, and the hint `Adds after "<afterName>" in trip n` (or `Adds to the end of the <Up|Down> side`).
- **`AddStepMenu.tsx`**: a port of the `.pop .search .mi` menu in `v4/flows/03-add-step.html`.
  - **Header:** `Insert after <name>`, plus the trip swatch and the start time.
  - **Filter:** a filter input; the keys are in decision 6.
  - **Navigation:** `↑`/`↓`/`↵`/`esc`.
  - **Placement:** it flips upward when there's no room below.
  - **Choosing** inserts via `newStep` + `insertStep`, selects the new step, and for a Drive sets the tool to Draw (Task 14).
  - **Field ghost:** while open, the field shows a `Robot ghost` at the frame where the new step would start (the previous step's span end), with the ink chip `New step starts here <t> s`.

- [ ] **Step 1: Write the failing tests** (`tests/tree.test.ts`)
  - `depLabel`:
    - `prev` after `drive1` gives `"after drive1"`;
    - `withPrev` gives `"with drive1"`;
    - the first step gives `"start"`;
    - `custom [a, b]` gives `"after a, b"`.
  - `groups consecutive trips` — `tipOnce` with everything open gives: trip 1 (shoot1), then trip 2 (drive1, intake1, shoot2) at depth 1.
  - `closed groups hide steps` — with `open` empty, only the 2 trip rows.
  - `null steps are ungrouped` — `[shoot, drive]`: the drive is a depth-0 step row with `trip: null`.
  - `withPrev after a container` — `[shoot, section[drive, shoot, drive, shoot], intake(withPrev)]`: the section and the intake share one trip-2 group, in list order.
  - `branch shows one side` — `branchAfterTip`: the branch row has `side "b"`, `downWait` is listed, and the `otherSide` row has `count 1`. With `params.force = "a"`, `upWait` is listed instead.
  - `insertTarget`:
    - with the intake selected in `tipOnce`, it gives `{ owner: null, index: 3, afterName: "intake1" }`;
    - with a branch selected, the end of its side;
    - with nothing selected, the end of the top level.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.**
- [ ] **Step 4: Verify.** Tests and build pass. In the dev server, rebuild `tipOnce` by hand with `A` and the menu letters, and drag a step into a section.
- [ ] **Step 5: Visual check (V).** Use `?fixture=flowerTrip&select=drive1` against the left column of `v4/system/app-light.png`, and `&open=add` against `v4/flows/03-add-step.png`.
- [ ] **Step 6: Commit.** `git add -A && git commit -m "Step tree with trip groups and Add step menu"`

---

### Task 12b: Shots you can see, misses, and looking at the HIVE

User (2026-12-21): "I want to see the robot shoot the balls actually", and "test other branches of autos (like ones that depend on if some shot misses and the hive doesnt tip then it detects and runs another branch)".

**Why Look:** the export writes `PickByHiveAction` but no `CheckHiveStateAction`. `PickByHiveAction` treats an unknown HIVE as up (`actions/autoActionsPath/PickByHiveAction.java`), so without a look the Down side depends on something else having set the reading. The real autos look first: `CheckHiveStateAction.untilKnown(Cell.A, LOOK_MS).setKnownEndsOnTip(false)` with 2000 ms, then pick.

**Sim** (`src/sim/world.ts`, `build.ts`, `simulate.ts`, `src/model/*`)
1. **Balls leave one at a time.** A Shoot releases its held balls evenly over the feed window (gate end to step end), and the last lands at the step's end. `held`, `hive.count` and tips change as each ball lands. Step timing doesn't change. New `SimResult.launches: { stepId; ball: number; leaveT; landT; cell; from: Vec; result: "in" | "miss" | "wasted" }[]`. Flight time is one named constant, a display assumption, and must fit inside the window. The `shot` event stays, one per step, with its totals plus `missed`.
2. **Misses are a test setting, never exported.** `simulate(p, { force, misses })`, where `misses: Record<stepId, number>` counts balls that miss, the last ones first. A missed ball leaves the robot and doesn't count.
3. **Look step:** new kind `look`, params `{ cell: "A" | "B"; timeoutMs?: number }` (default 2000). In the sim it takes `robot.hiveLookMs`, then stores what the camera saw. Java: `CheckHiveStateAction v = CheckHiveStateAction.untilKnown(Cell.A, 2000).setKnownEndsOnTip(false);` plus the usual name, dependencies and add. Check the factory's return type in the robot repo (`~/Robotics/FtcRobotController`, read-only).
4. **`pickByHive` uses the reading, as the robot does:** the latest reading, or up when there is none. `SimResult.picks: Map<id, { side; why: "reading" | "noReading" | "forced"; actual: "A" | "B" }>`. Option `blind: string[]` (branch ids where the camera saw nothing). Read `SharedData` in the robot repo to see what else sets the up Cell (it has a source and assumptions), match it where it is simple, and report the rest.
5. Adding a HIVE branch from the menu inserts a Look before it, as one undo step, unless the step before is already a Look at that Cell. `Look at the HIVE` is also in the menu, key `L`.

**Field**
- Each launch is a yellow ball (`--ball`) flying from the turret to the Cell between leaveT and landT. It is a pure function of `t`, so scrubbing works both ways. A slight size change suggests the arc. No trails or glow.
- In: it lands in the Cell and the count goes up. Miss: it lands just outside the Cell and fades, with a small `Miss` label. Wasted: it stops at the closed Cell and fades.
- The Cell eases between up and down over 200 ms of sim time at a tip. No pulsing.
- During a Look, a quiet dashed line runs from the robot to the Cell, with the result as a word when it ends.

**Tests:** ball by ball counts; step timing and exported Java unchanged for existing fixtures (goldens change only if a fixture gains a Look); 4 + 4 balls tip, and one miss leaves 7 and no tip; a miss then Look picks the other branch; no Look picks up even after a tip; `blind` picks up with `why: "noReading"`; launch position is right at start, middle and end; a compiled fixture with Look (`rtk npm run compile-check`, or its recorded no-SDK result).

**Commit:** `Shots ball by ball, misses, and looking at the HIVE`

---

### Task 13: Inspector

**Files:**
- Create: `src/ui/format.ts` (pure), `src/ui/Inspector.tsx`, `src/ui/NumField.tsx`
- Test: `tests/format.test.ts`

**Interfaces:**
- Consumes: `updateStep`, `validateStepName`, `validateProjectName`, `findStep`, `resolveDeps`, `wrapDeg`, `frameAt`, `tripColor`, `useSession`, `Seg`, `Disclosure`.
- Produces:
  - `format.ts`:
    - `parseNum(text: string, range?: { min?: number; max?: number }): number | null` — `null` for `""`, `"-"`, non-numeric or non-finite input, or out of range;
    - `fmtMm(n): string` (1 decimal, trailing `.0` kept);
    - `fmtS(ms): string` (`"14.0 s"`);
    - `pathLength(start: Vec, pts: Vec[]): number`.
  - `NumField({ value, unit?, range?, onCommit(n: number) })` commits on blur or Enter. A `null` parse reverts the text and never calls `onCommit`. Ranges: x/y `0…field.size`; ms `0…30000`; deg any value, stored as `wrapDeg`.
- **Layout:** `aside.right`, ported from the `.insp-h .sect .fields .fld .input .kv .cells .cellc` markup in `v4/system/app.html`.
  - **Header:** the title is the step name; the meta is the swatch plus `Trip n · step k of m` (k and m within its trip group).
  - **Step:**
    - name, validated live, with the reason in `--problem-ink`;
    - Starts: `Seg` After previous / With previous (it shows Custom when the mode is custom).
  - **Per kind** (the common fields of spec §7):
    - Drive: a points table (# / X mm / Y mm, as in `02-draw-path.png`; clicking a row selects that waypoint); End shows heading, `pathLength` and drive time from the span; follower;
    - Shoot: target `Seg` Auto / Cell A / Cell B;
    - Intake: side, and stop when (a dropdown of **sibling** names only);
    - Pivot: side and up/down;
    - Flower: flower 1/2, intake ms;
    - Wait: ms;
    - Arm: UP / HOVER / DOWN;
    - Section: description.
    - (Branch is in Task 15.)
  - **▸ Advanced** (`Disclosure`):
    - a custom dependency multi-select over siblings;
    - Drive: timeout (placeholder = the computed default), final radius, angle lock, plan start;
    - Shoot: ready, shoot and gate ms;
    - Intake: fixed time;
    - Flower: intake pose, `flowerSideOnly`, plan start;
    - Arm: wait before / after.
  - **Robot at t s:** front and back intake (`Lowered, running` / `Lowered` / `Raised`), flower arm, and balls `n of 4`, from `frameAt(t)`.
  - **HIVE at t s:** two `.cellc` cards, `Up n/8` or `Down`, with `Tipped at x s` from the latest tip event ≤ t.
  - **Waypoint selection:** X, Y and heading `NumField`s; `Snaps to <pose>` when tagged; Delete point.
  - **Start selection:**
    - alliance `Seg` Red / Blue;
    - start X/Y/heading; park X/Y/heading;
    - force-park ms; start delay ms;
    - ▸ Robot and ▸ Field, with every number as a row (⚠ on spec §16 placeholders) and Reset to defaults.
  - **Nothing selected:** the project name, validated with `validateProjectName`; a save failure shows its reason. Task 19 adds the first-run checklist here.

- [ ] **Step 1: Write the failing tests** (`tests/format.test.ts`)
  - `parseNum rejects junk` (Review Focus 6): `""`, `"-"`, `"abc"` and `"NaN"` give `null`; `"1e9"` with `{ max: 3606.8 }` gives `null`; `" 472.6 "` gives `472.6`; `"-5"` with `{ min: 0 }` gives `null`.
  - `pathLength((0,0), [(300,400), (300,1000)]) === 1100`.
  - `fmtS(14000) === "14.0 s"`; `fmtMm(472.6) === "472.6"`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.**
- [ ] **Step 4: Verify.** Tests and build pass. In the dev server:
  - renaming to `intake` is refused with a reason;
  - typing `abc` into X reverts;
  - Starts → With previous makes the row read `with drive1`;
  - `⌘Z` undoes each.
- [ ] **Step 5: Visual check (V).** Use `?fixture=flowerTrip&select=drive1&t=4000` against the right column of `v4/system/app-light.png` and the Points section of `v4/flows/02-draw-path.png`.
- [ ] **Step 6: Commit.** `git add -A && git commit -m "Inspector: step, robot and HIVE at t, start and project settings"`

---

### Task 13 addendum: Settings (overrides the brief's ▸ Robot and ▸ Field disclosures)

User (2026-12-21): "be able to change the driving speed in a settings (other config stuff in settings too)".

- A gear button in the top bar opens a **Settings** sheet (`src/ui/Settings.tsx`), with sections in this order:
  1. **Driving:** top speed (mm/s, slider and number, 300 to 3000), acceleration, turning speed, lookahead.
  2. **Shooting and intake:** gate and feed time, capacity, tip threshold, camera look time, pivot and servo time.
  3. **Auto:** force park, start delay.
  4. **Robot size**, 5. **Field measurements:** all remaining numbers, ⚠ on spec §16 placeholders, with "Not measured yet".
- Every change re-runs the sim at once. The sheet leaves the field and timeline visible, so the effect shows, and says it in words: `Auto ends at 8.8 s (was 7.9 s)`.
- Each row and each section can be reset to its default, and changed values are marked. One undo step per committed change. Labels are plain words with the unit, not field names.
- Settings belong to the auto and are saved with it. `Use for new autos` stores them as this browser's defaults.
- **Speed and the real robot:** the robot has one global limit, `PurePursuitConfig.PATH_MAX_VELOCITY` (2100). KAutos doesn't write it into Java, because a static set in one OpMode would carry into the next. When speed or acceleration differ from the robot's defaults, Settings and the export sheet say: `Timed at 1800 mm/s. The robot is set to 2100: change PATH_MAX_VELOCITY in PurePursuitConfig to match.`
- The inspector's ball count is four ball icons (`--ball` when held, outline when empty) with an accessible label `3 of 4 balls`. No "Balls 0 of 4" text.
- The inspector also needs the `look` kind: Cell and timeout.

---

### Task 14: Path drawing and editing

**Files:**
- Create: `src/ui/snap.ts` (pure), `src/ui/PathEditor.tsx` (SVG layer passed to `Field` as `children`)
- Modify: `src/ui/Field.tsx` (enable Draw), `src/ui/Timeline.tsx` (draw-mode hints)
- Test: `tests/snap.test.ts`

**Interfaces:**
- Consumes: `updateStep`, `Waypoint`, `NamedPose`, `rounded`, `clientToField`, `sim.driveStarts`, `apply(fn, "live" | "push")`, `Sel`.
- Produces (`snap.ts`):
  - `snapPoint(p: Vec, ctx: { poses: NamedPose[]; prev: Vec | null; seam: number }, on: boolean, mm = 40): { p: Vec; pose?: string; guides: { axis: "x" | "y"; at: number }[] }` — priority: a named pose within `mm` (its coordinates and name) → else per axis, the previous node's coordinate within `mm` → else the nearest multiple of `seam` (601.1) within `mm`. With `on` false, `p` is returned unchanged.
  - `snapHeading(deg: number, on: boolean, step = 15): number`.
  - `insertIndex(start: Vec, wps: Vec[], p: Vec): number` — the splice index for the nearest segment.
  - `poseLabel(name: string): string` (`"B_SHOOT_POS"` → `"B shoot pose"`).

**Draw tool** (enabled when a drive is selected; a new Drive starts in it; `&tool=draw` in dev):
- **Cursor:** crosshair, with the `snapPoint` guides drawn as thin `--text` lines.
- **Rubber band:** a dashed segment from the last point (or `driveStarts` / the start pose) to the snapped cursor, with an `.ink-chip` reading the live distance (`288 mm`) and, when snapped, the pose (`B shoot pose 722.7, 321.9`).
- **Ghost end:** a `Robot ghost` at the cursor with a heading handle.
- **Click** appends a waypoint:
  - `deg` is the snapped pose's heading, else the previous waypoint's heading (else the start's);
  - `pose` is set when snapped.
- **Keys:** `Backspace` removes the last point. `Enter` or double-click finishes (back to Select). `Esc` discards the whole draw session.
- **History:** the session is `"live"` and becomes one `"push"` on finish.
- **Hints:** the transport shows `Click add point · Shift no snap · ⌫ undo point · ↵ finish · esc cancel`, as in `02-draw-path.png`.

**Select tool with a drive selected:**
- Node squares can be dragged (`"live"` while dragging, one `"push"` on pointer-up).
- A click selects a node (`{kind: "waypoint"}`).
- The heading handle is a stick and circle 60 px out along `deg`. Dragging it sets `snapHeading`.
- Double-clicking the selected path inserts at `insertIndex`.
- `Delete` removes the selected node.
- Moving a node off its pose clears `pose`.
- Clicking any other trip line (a wide transparent stroke with `pointer-events: stroke`) selects its step.

- [ ] **Step 1: Write the failing tests** (`tests/snap.test.ts`)
  - `snapPoint`:
    - 30 mm from `GARDEN_POS` → that pose and its name; 50 mm away → no pose;
    - `on: false` → unchanged;
    - x 25 mm off `prev.x` → x equals `prev.x` with an `x` guide;
    - y 20 mm off 1202.2 (2 × 601.1) with no prev → y 1202.2.
  - `snapHeading(37, true) === 30`, and `snapHeading(37, false) === 37`.
  - `insertIndex((0,0), [(1000,0), (1000,1000)], (500,10)) === 0`, and `(990,500)` gives 1.
  - `poseLabel("B_SHOOT_POS") === "B shoot pose"`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.**
- [ ] **Step 4: Verify.** Tests and build pass. In the dev server:
  - draw a 3-point drive that snaps to `GARDEN_POS`;
  - drag a node; the band and trail follow live, and one `⌘Z` reverts the drag;
  - rotate the heading in 15° steps, and Shift frees it;
  - double-click inserts a node, and Delete removes one.
- [ ] **Step 5: Visual check (V).** Use `?fixture=flowerTrip&select=drive1&tool=draw` against `v4/flows/02-draw-path.png`. The rubber band needs a cursor, so also check it by hand in the browser.
- [ ] **Step 6: Commit.** `git add -A && git commit -m "Path drawing and editing with snapping"`

---

### Task 15: Branch editing

**Files:**
- Create: `src/ui/branch.ts` (pure)
- Modify: `src/ui/StepTree.tsx` (branch row switch, other-side row), `src/ui/Inspector.tsx` (branch section), `src/ui/Field.tsx` (ghost layer and legend)
- Test: `tests/branch.test.ts`

**Interfaces:**
- Consumes: `buildRows`, `insertTarget`, `rounded`, `frameAt`, `updateStep`, `problems` (Task 16 adds the per-side count; show `0` until then).
- Produces (`branch.ts`):
  - `ghostPaths(p: Project, sim: SimResult, branchId: string, side: "a" | "b"): Vec[][]` — waypoint polylines of the drives and flowers on `side`, sections included. A path chains from the previous path's end; the first starts at the frame pose at the branch's span start (or the previous step's end if it never ran). A flower contributes `[start, intakePose ?? default]`.
  - `sideLabels(s: Step): [string, string]` gives `["Up", "Down"]` for `pickByHive` and `["Low y", "High y"]` for `pickBySide`.

**Behaviour** (`v4/flows/04-branch.png`):
- **The branch row** reads `If Cell <A|B> is` (or `If robot is`), with a `Seg` of `sideLabels`. Switching applies `params.force`; the sim then runs that side, so the field, timeline and readouts follow.
- **The `otherSide` row** reads `<Up> side, n steps, as ghosts`; clicking it switches sides.
- **The field** draws `ghostPaths` for the other side: grey, dashed, `--text-3` at 0.55, never selectable. The legend sits under the field: `— <Down> side, editing   ---- <Up> side`.
- **Add step**, when a branch or a step inside it is selected, adds to the shown side (Task 12's `insertTarget`), and the hint says so.
- **The inspector** for a branch shows:
  - type (`Seg` HIVE / Side, swapping `kind` and keeping `branches`), and Cell A/B for HIVE;
  - Sides: two radio cards, each with `n steps` and, for the side the sim ran, `ends at x s`, plus the problem count;
  - Follow the sim, which clears `params.force`.
- **Trip colours** in both arms come straight from `trips()` (decision 3).

- [ ] **Step 1: Write the failing tests** (`tests/branch.test.ts`)
  - `ghosts are the other side's waypoints`:
    - `branchAfterTip` with a drive added to branch `a` at `(800, 2000)`: `ghostPaths(..., "a")` returns one path ending at `(800, 2000)`, starting at the frame pose at the pick's span start;
    - an empty side returns `[]`.
  - `chains and recurses`: two drives in a section inside side `b` give 2 paths, the second starting at the first's last waypoint.
  - `sideLabels` for both kinds.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.**
- [ ] **Step 4: Verify.** Tests and build pass. In the dev server, on `branchAfterTip`:
  - switching Up/Down swaps the listed steps, the ghosts and the timeline;
  - `⌘Z` undoes the switch;
  - adding a step lands on the shown side.
- [ ] **Step 5: Visual check (V).** Use `?fixture=branchAfterTip&select=pickByHive1` against `v4/flows/04-branch.png`.
- [ ] **Step 6: Commit.** `git add -A && git commit -m "Branch editing: side switch, ghosts, branch inspector"`

---

### Task 15b: Outcomes, testing every branch

User (2026-12-21): test "other branches of autos (like ones that depend on if some shot misses and the hive doesnt tip then it detects and runs another branch and this app should help visulize and test all those branches and dependencies)".

**`src/sim/outcomes.ts`** (pure): `outcomes(p): Outcome[]`, one per distinct set of branch sides the auto can really take.
- `Outcome = { key; picks: { stepId; side }[]; cause: Cause[]; opts; sim }`, where `Cause` is `{ kind: "asPlanned" } | { kind: "miss"; stepId; balls } | { kind: "blind"; stepId } | { kind: "assumed"; stepId; side }`.
- Start with the run as planned. At each branch that ran, look for the smallest cause that reaches the other side: misses in the shots before it (fewest balls, latest shot first), then an assumption with the HIVE set to match, so the rest of the run is consistent. Recurse into the new run, since later branches differ.
- Also add `blind` for each HIVE branch, when it leads to a side that is wrong for the real HIVE state.
- Limit: 32 outcomes, and say so when the limit is hit. No cause may be invented: `assumed` is shown as such.

**Outcomes panel** (a tab beside Steps on the left: `Steps | Outcomes 4`)
- Each row, in plain words: `As planned`, `shoot2 misses 1 ball, Cell A stays up`, `Camera can't see the HIVE`; then the branch sides it takes, its end time, score, and problem count. The worst problem is stated.
- Selecting one runs it everywhere: field, timeline, inspector, Play. A bar over the field says `Testing: shoot2 misses 1 ball` with `Back to the plan`. Testing never changes the auto or the exported Java.
- Shoot inspector: `If it misses` stepper, 0 to the balls held, as a quick test. HIVE branch inspector: `Camera can't see`.
- `Play all` runs the outcomes one after another, with the name of each.
- Paths of the other outcomes show as faint ghosts, so all the routes are visible at once.

**Dependencies**
- With a step selected, the steps it waits for and the steps waiting on it are marked in the list and joined to it by thin lines in the timeline. The inspector lists `Waits for` and `Then starts`, each a link.
- A step that never runs in any outcome gets a problem: `"wait3" never runs`. A HIVE branch with no Look before it in the same list or above gets `"pick1" picks without looking at the HIVE`, with `Add a look`.

Problems (Task 16) are computed for every outcome, not only the shown run, and say which outcome they come from.

**Tests:** 4 + 4 balls, look, branch gives as planned, one miss, and blind; the miss run doesn't tip and drives the Up side; two branches in a row; a nested branch; `pickBySide`; a branch no miss can flip is `assumed` and its HIVE state agrees; the limit; every returned `opts` reproduces its `picks` through `simulate`; the project is not mutated.

**Commit:** `Outcomes: test every branch, misses and dependencies`

---

### Task 16: Problems and the banner

**Files:**
- Create: `src/ui/problems.ts` (pure), `src/ui/Banner.tsx`
- Modify: `src/ui/useSession.tsx` (`exp`, `problems`), `src/ui/App.tsx` (the banner slot over the canvas), `src/ui/StepTree.tsx` (problem badges), `src/ui/Inspector.tsx` (branch side counts)
- Test: `tests/problems.test.ts`

**Interfaces:**
- Consumes: `simulate`, `SimResult`, `findCycles`, `findStep`, `walk`, `exportOpMode`, `exportSection`, `num`.
- Produces:
  - `type ExportTarget = "opmode" | { section: string }`.
  - `safeExport(p: Project, sim: SimResult, target: ExportTarget = "opmode"): { ok: true; name: string; text: string } | { ok: false; reason: string }`:
    - `"opmode"` gives `<Name>.java` and `exportOpMode(p, sim)`;
    - a section gives `build<Cap>.java`, with `method + "\n\n// Call from the parent list:\n" + callLines`;
    - a throw becomes `reason`, with the `KAutos export: ` prefix stripped.
  - `type Problem = { key: string; severity: "error" | "warning"; title: string; detail: string; stepId?: string; t?: number }`.
  - `problems(p, sim, exp: ReturnType<typeof safeExport>): Problem[]` — errors first, then by `t`. Span ids such as `<id>:stop` map to their step by the part before `:`. Ids with no step (`delayBeforeStart`, `forcePark`) are skipped. The rules and their exact copy:

| Source | Severity | Title | Detail |
|---|---|---|---|
| a step on a `findCycles` loop | error | `"<name>" waits on itself` | `Its dependencies form a loop, so it never runs` |
| span `cut` | error | `"<name>" is still running at <num(forceParkT/1000)> s` | `Force park stops it there. Shorten the auto or end this step sooner` |
| export failed | error | `Java export failed` | `<reason>` |
| span `timedOut` | warning | `"<name>" hit its timeout` | `It gave up at <t> s before reaching its last point` |
| shot event with `wasted > 0` | warning | `"<name>" shoots into the down Cell` | `<wasted> balls wasted at <t> s` |
| shot event with `balls === 0` | warning | `"<name>" shoots with no balls` | `At <t> s the robot holds nothing` |

- **`Banner.tsx`** is generic: `Banner({ severity, title, detail, index, count, onPrev, onNext, action?: { label: string; onClick(): void } })`. It is a port of `Kit.banner()` and the `.banner` CSS in `v4/flows/`. It shows `1 of N` with prev/next when `count > 1`, and nothing when there are no problems.
- **Banner content, highest priority first:**
  1. the storage error (`Not saved`, with the action Download JSON, a `Blob` of the project);
  2. the open error from Task 9;
  3. problems, with the action Show (select the step, set `t`).
- **Badges:** rows and trip groups show `n problem(s)` in `--problem`, and the branch side cards show their counts.

- [ ] **Step 1: Write the failing tests** (`tests/problems.test.ts`)
  - `clean auto has none`: `problems(tipOnce)` is `[]`.
  - `cut`: `longWait` gives one error with `t === 27300` and the title `"wait1" is still running at 27.3 s`.
  - `cycle`: `nested` includes `waits on itself` errors for `cycA` and `cycB`.
  - `wasted shot`: `shootOnly` retargeted to `"B"` gives one warning, `4 balls wasted`.
  - `export failure surfaces` (Review Focus 8):
    - a project whose two steps both carry the name `a` (built by pushing step objects directly, bypassing validation);
    - `safeExport` returns `ok: false` with `reason` matching `/duplicate Java identifier "a"/`;
    - `problems` contains `Java export failed`;
    - neither call throws.
  - `section target`: `safeExport(nested, sim, { section: id })` is `ok`, and its text starts with `private KActionSet build`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.**
  - Compute `safeExport` once per sim, in `useSession`, and expose `exp` and `problems`.
- [ ] **Step 4: Verify.** Tests and build pass. In the dev server, `?fixture=longWait` shows the banner, and Show selects `wait1` at 27.3 s.
- [ ] **Step 5: Visual check (V).** Use `?fixture=longWait` against the banner in `v4/flows/05-problem.png`. Compare the banner and the row badge only; the zoomed callout is After M1.
- [ ] **Step 6: Commit.** `git add -A && git commit -m "Sim problems and the banner"`

---

### Task 17: Export sheet

**Files:**
- Create: `src/ui/ExportSheet.tsx`
- Modify: `src/ui/TopBar.tsx` (enable Export Java, `⌘E`; `&open=export` in dev)

**Interfaces:**
- Consumes: `safeExport`, `ExportTarget`, `problems`, `useSession`, `Problem`.
- Produces: `ExportSheet({ onClose })`, a port of the `.scrim` / `.sheet` markup in `v4/flows/06-export.html`:
  - **Header:** a `file` icon, then a target `<select>` with `<Name>.java` (Whole OpMode) and one `build<Cap>()` entry per section, then `N lines`, then close.
  - **Left:** a line-numbered mono preview of `text`.
  - **Right, warnings:** `problems` as `.probrow`s, each with Fix in the editor (close, select the step, set `t`).
  - **Right, export failure:** when `exp.ok` is false, the preview is replaced by an error card reading `Can't export: <reason>`.
  - **Footer:**
    - the package `org.firstinspires.ftc.teamcode.kalipsorobotics.biobuzz` on the left;
    - Save (`⌘S`): Download as a `Blob` named `name`;
    - Copy Java (primary, `⇧⌘C`): `navigator.clipboard.writeText`, showing a `Copied` state for 1.5 s.
    - Both are disabled while `exp.ok` is false.
  - **Esc** closes.
  - **Blocked:** with no steps, Export Java in the top bar is disabled with the `title` "Add a step first", and the sheet never opens.

- [ ] **Step 1: Implement** the sheet. The logic is in `safeExport` / `problems`, which Task 16 tests.
- [ ] **Step 2: Verify.** `rtk npm test` → PASS; `rtk npm run build` → succeeds. In the dev server:
  - `⌘E` opens the sheet, Copy puts the Java on the clipboard, and Save downloads `FlowerTrip.java`;
  - the section target shows the builder;
  - the failure state is pinned by Task 16's test, and the UI can't create a duplicate name. Check it by hand: temporarily make `safeExport` return `{ ok: false, reason: "test" }`, confirm the error card and the disabled buttons, then revert.
- [ ] **Step 3: Visual check (V).** Use `?fixture=flowerTrip&open=export` against `v4/flows/06-export.png`. The trip gutter, the inline warning row, "Since your last export" and Save to are After M1, so their absence is expected.
- [ ] **Step 4: Commit.** `git add -A && git commit -m "Export sheet: preview, copy, download, inline problems"`

---

### Task 18: Library switcher

**Files:**
- Create: `src/ui/Library.tsx`, `src/ui/ago.ts` (pure)
- Modify: `src/ui/TopBar.tsx` (title button; `&open=library` in dev)
- Test: `tests/ago.test.ts`

**Interfaces:**
- Consumes: `listAutos`, `loadAuto`, `saveAuto`, `duplicateAuto` (→ `{ ok: true; project } | { ok: false; reason }`), `deleteAuto` (→ `string | null`), `renameAuto` (→ `string | null`), `validateProjectName`, `openId`, `newAuto`, `Popover`, `Toast`.
- Produces:
  - `ago(t: number, now: number): string` gives `"Now"` under 60 s, `"Today"` on the same calendar day, `"Yesterday"`, or else `"Dec 12"` (en-US, month and day).
  - `Library({ onClose })`: a port of the title-menu `.pop` in `v4/flows/07-library.html`.
    - **Header:** search (a case-insensitive substring match on the name), then `N autos on this computer`.
    - **Rows:** a check on the open auto, the alliance swatch (each row's `loadAuto`, read when the popover opens), the name, and `ago(updatedAt)`.
    - **⋯ menu per row:**
      - Rename: inline input; the reason from `validateProjectName` / `renameAuto` shows under it, and Enter commits.
      - Duplicate: opens the copy; a failure reason shows in a toast.
      - Delete: `deleteAuto`, then the toast `Deleted "<name>" · Undo`, where Undo calls `saveAuto` with the held project. Deleting the open auto opens the newest remaining one, else `newAuto()`.
    - **Footer:** New auto, which keeps the current alliance.

- [ ] **Step 1: Write the failing test** (`tests/ago.test.ts`, with fixed dates): 30 s gives `"Now"`; 3 h earlier on the same day gives `"Today"`; the previous day gives `"Yesterday"`; 2026-12-12 seen from 2026-12-21 gives `"Dec 12"`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.**
- [ ] **Step 4: Verify.** Tests and build pass. In the dev server:
  - New, Rename (`bad name` is refused with a reason), Duplicate, Delete and then Undo restores it;
  - switching autos flushes the pending save first: edit, switch within 500 ms, switch back, and the edit is there.
- [ ] **Step 5: Visual check (V).** Use `?fixture=all&open=library` against `v4/flows/07-library.png`. Duplicate as Blue and per-auto duration are After M1.
- [ ] **Step 6: Commit.** `git add -A && git commit -m "Library switcher in the title menu"`

---

### Task 18b: Auto files, import, and agent prompts

User request (2026-12-21): "You also need a button that copies a prompt to agent for various things like importing or exporting into actual TeamCode code." Also needed for real use on Vercel: autos live in one browser, so they must travel as files.

**Files**
- Create: `src/share/autoFile.ts` (pure), `src/share/prompts.ts` (pure), `src/ui/AgentMenu.tsx`, `src/ui/ImportSheet.tsx`
- Modify: `src/ui/TopBar.tsx`, `src/ui/Library.tsx` (Import, and Save as file per row), `src/ui/ExportSheet.tsx` (Copy agent prompt)
- Test: `tests/autoFile.test.ts`, `tests/prompts.test.ts`

**`autoFile.ts`**
- `autoFile(p: Project): { name: string; text: string }` gives `<Name>.kautos.json`, holding `{ "app": "kautos", "version": 1, "project": … }`, indented.
- `parseAuto(text: string, taken: string[]): { ok: true; project: Project } | { ok: false; reason: string }`.
  - Input is untrusted: a file from a teammate, or text pasted from an agent. Accept the bare JSON or JSON inside one Markdown code fence with prose around it. Refuse text over 1 MB.
  - `isProject` is shallow, so validate deeply: every step's kind and params, finite numbers in the ranges the inspector allows, names via the existing validators, names unique across the tree, custom dependencies and "stop when" naming siblings only, a nesting limit. Unknown keys are dropped, not kept.
  - Missing step ids, `field`, `robot`, `poses` and other defaultable fields are filled in as `newProject` / `newStep` do, so an agent can write a short file. `after` references in a file may use step names; resolve them to ids.
  - Always give the project a new id and a free name (`Name2`, …). Import never overwrites a stored auto.
  - Finish with a trial `simulate`; a throw becomes a reason. Reasons say where: `Step "drive2": x must be between 0 and 3606.8`.

**`prompts.ts`**: `agentPrompt(kind, p, java): string`. Each prompt stands alone, since the agent has never seen KAutos, and each says what to do, what not to touch, and how to check and report.
1. `addToTeamCode`: "Add this auto to TeamCode". Includes the Java. Goes to `TeamCode/src/main/java/org/firstinspires/ftc/teamcode/kalipsorobotics/biobuzz/<Name>.java`. If that file exists, show the differences and ask before replacing it. Compile with Gradle, fix only this file, and report anything the robot code no longer matches. No commits, no push, no deploy to the robot.
2. `updateTeamCode`: "Update an existing auto". Same Java, but merge into the existing class and keep the hand-written changes, listing each conflict.
3. `importFromTeamCode`: "Turn a TeamCode auto into a KAutos file". Asks the agent to read a named auto and reply with one JSON code block in the KAutos format, then a list of anything KAutos can't represent. Never invent a value: list what is missing. Includes the format, generated from the real types and defaults, with a short valid example.
4. `checkNumbers`: "Check KAutos' robot and field numbers". Lists the project's robot and field values and asks the agent to compare them with the constants in the robot repo, reporting mismatches with file and line. Changes nothing.
- Java inside a prompt goes in a code fence longer than any fence it contains.
- Frame and units are stated once in each prompt that carries poses: mm, degrees, own-alliance frame, the same numbers for Red and Blue (never mirror).

**UI**
- Top bar: an `Agent prompts` button (secondary) left of Export Java, opening a menu of the four, each with a one-line description. Choosing one copies it and shows `Copied. Paste it into your coding agent`. If the clipboard is refused, show the text selected in a sheet so it can be copied by hand.
- 1 and 2 are disabled with a reason while there are no steps or the export fails.
- The `importFromTeamCode` confirmation offers `Import the reply`, which opens the import sheet.
- **Import sheet:** a paste area, `Choose file`, and dropping a file. Errors appear in place and keep the text. On success it opens the new auto and shows a toast with its name.
- Also open Import from the library footer. `Save as file` sits in each library row's menu. The export sheet offers `Copy agent prompt` (kind 1).
- Same styling, focus handling, Esc and `data-overlay` behaviour as the other menus and sheets.

**Tests**
- Every fixture round-trips: `parseAuto(autoFile(p).text)` simulates to the same `mainDoneT` and events, and exports the same Java apart from the name.
- The example inside `importFromTeamCode` parses with `parseAuto` (so prompt and parser can't drift), and the format section names every step kind in the `Step` union.
- Bad input gives a reason and never throws: not JSON, two code fences, NaN and out-of-range numbers, an unknown kind, duplicate names, a dependency on a non-sibling, deep nesting, `__proto__` keys, a non-kautos JSON file, over 1 MB.
- A name already taken gets a free one, and the id is new.
- Prompts 1 and 2 contain the Java exactly; the path uses the project name.

**Verify in the browser:** copy each prompt; import the example by pasting and by file; a broken paste keeps the text and says why; an existing auto is untouched after importing one of the same name.

**Commit:** `Agent prompts, auto files and import`

---

### Task 19: First run and end-to-end walkthrough

**Files:**
- Create: `src/ui/start.ts` (pure), `src/ui/FirstRun.tsx`
- Modify: `src/ui/App.tsx`, `src/ui/StepTree.tsx` (empty state), `src/ui/Inspector.tsx` (checklist), `src/ui/Timeline.tsx` (empty lane)
- Test: `tests/start.test.ts`

**Interfaces:**
- Consumes: `FieldParams`, `RobotParams`, `obbCorners`, `Robot`, `Field` `children`, `startConfirmed`, `confirmStart`, `apply`.
- Produces (`start.ts`):
  - `START_PRESETS: { label: string; pose: Pose }[]`: `Audience wall` is `ROBOT_START_POS` (787, 3417.5, 0); `Far wall` is (787, 189.3, 0). Both are guesses from v4 notes "Assumptions".
  - `placeStart(c: Vec, deg: number, field: FieldParams, robot: RobotParams, snap: boolean): Pose`:
    - it clamps the footprint inside the field and wholly on our side (every corner x ≤ midline);
    - with `snap`, when a footprint edge is within 150 mm of a wall, it moves flush to that wall.
  - `checklist(p: Project, s: { placed: boolean; played: boolean; exported: boolean }, problemCount: number): [boolean, boolean, boolean, boolean, boolean]`. The items are: placed; steps > 0; some drive has a waypoint; played and `problemCount === 0`; exported.

**Behaviour** (`v4/flows/01-first-run.png`), shown while `steps.length === 0 && !startConfirmed`:
- **Over the field:** `Where does the robot start?` at `--t-xl`, with the sub-line `Click a start spot, or drag the robot along your wall`.
- **Field:** the blue half is veiled (the `blueScrim` from `flows/field.js`). The presets are dashed boxes with labels.
- **Robot:** the robot is draggable through `placeStart`, with an `.ink-chip` reading `<label or "Start"> x, y · deg`. `R` rotates 90° and `Shift` turns snapping off. A click or drop applies `start` and calls `confirmStart()`.
- **Left:**
  - the alliance `Seg` (Red / Blue);
  - Start pose reads `Not placed`;
  - Steps reads `Steps appear here once the robot is on the field`;
  - Add step is disabled with the hint `Place the robot first`.
- **Inspector:** `Your first auto`, with the five `checklist` items, then Placing (`R` rotate 90°, `Shift` snap off).
- **Disabled:** Export Java is disabled, and Play is off.
- **Timeline:** the empty lane reads `Steps you add play here, 30 s in all`.
- **Afterwards:** the checklist stays in the nothing-selected inspector until all five are ticked. `played` and `exported` are session flags set by Play and by Copy/Save.

- [ ] **Step 1: Write the failing tests** (`tests/start.test.ts`)
  - `snaps to the audience wall`: `placeStart((900, 3400), 0, …, true)` gives `y === 3606.8 − 168.5` and `x === 900`.
  - `stays on our side`: `placeStart((1800, 1800), 0, …, true)` puts every `obbCorners` x at ≤ 1803.4.
  - `rotation swaps extents`: near the left wall, `deg 0` gives x = 252 (half the 504 mm length, which runs along the heading), and `deg 90` gives x = 168.5.
  - `no snap`: with `snap: false`, 100 mm from the wall stays 100 mm off.
  - `checklist`: a fresh project with `placed: true` gives `[true, false, false, false, false]`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.**
- [ ] **Step 4: Visual check (V).** Use `?theme=light` on a fresh profile against `v4/flows/01-first-run.png`, and `?theme=dark` for contrast.
- [ ] **Step 5: End-to-end walkthrough.** In `rtk npm run dev`, in a real browser:
  1. On first run, place the robot on Audience wall. Rename the auto to `WalkthroughAuto`.
  2. `A` `S` adds a shoot. Set it to Cell A.
  3. `A` `D` adds a drive. Draw to `GARDEN_POS` (it snaps) and press Enter.
  4. `A` `I` adds an intake. Set it to back, With previous, stop when the drive ends.
  5. Add a shoot at Cell A.
  6. Confirm 2 trip groups in the list and 2 trip colours on the field, and the HIVE card reads `Down` / `Up 0/8` after the tip.
  7. Add a drive to `PARK_POSITION`. Its row is ungrouped and neutral.
  8. Press Space and watch it play. The banner stays empty.
  9. Reload. The auto, the selection-free view and the theme are restored.
  10. `⌘E`, then Save. Run `rtk npm run compile-check -- ~/Downloads/WalkthroughAuto.java` → `compile-check: OK` (or the recorded no-SDK error from Task 7).
- [ ] **Step 6: Final checks.** `rtk npm test` → all pass; `rtk npm run build` → succeeds.
- [ ] **Step 7: Commit.** `git add -A && git commit -m "First run; M1 walkthrough verified"`

---

## After M1

Write the M2 plan (collision engine, all checks, branch coverage runs, checks panel), then M3 (importers, with the 9 autos from `~/Robotics/FtcRobotController/.../biobuzz/` copied to `tests/fixtures/java/`), then M4 (remaining exports, dependency graph, Gantt, pose library UI, More ▾, shortcuts). Each comes from the spec's §9–§14 and §17.

UI follow-ups deferred from M1 (design v4):
- Playback mode (flows 08): the chrome recedes, a floating dock shows the caption, and Esc exits. Playback speeds 1×/2×/4×.
- Duplicate as Blue (library row action).
- In the export sheet: "Since your last export", a remembered save folder or Save to TeamCode, a trip-colour gutter and inline warning rows. These need a line↔step map from the exporter.
- Suggested fixes ("Move 50 mm") and Show's zoom-to-clash callout. These need the M2 collision engine.
- Split timeline lanes for both branch sides. They need per-side sims (M2 branch coverage).
- Per-auto duration in the library (one sim per auto), and "Open backup folder" for unreadable storage.
- Look at the HIVE and Push in as steps (More ▾, M4). Prose step labels. ⌘K, and a drawer layout below 1280 px.
- Revisit the withPrev-after-container trip rule (ledger, Task 8c) if trip groups read wrong to the team.
