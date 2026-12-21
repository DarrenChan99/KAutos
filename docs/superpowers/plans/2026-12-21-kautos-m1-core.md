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
| `src/ui/*` | React UI (Tasks 9–12) |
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

### Task 9: App shell, state, readout and timeline

**Files:**
- Create: `src/ui/App.tsx` (replaces the placeholder), `src/ui/useProject.ts`, `src/ui/Readout.tsx`, `src/ui/Timeline.tsx`, `src/ui/Library.tsx`, `src/ui/ui.tsx` (Button, Segmented, Field, Disclosure), `src/ui/styles.css` (extends Task 1)
- Test: `tests/useProject.test.ts` (the reducer only)

**Interfaces:**
- Consumes: Tasks 2, 5 and 8.
- Produces:
  - `useProject()`, returning:
    - project state: `{ project, sim, selectedId, select(id | null), apply(fn: (p: Project) => Project), undo(), redo(), canUndo, canRedo, saved: boolean, storageError: string | null }`;
    - playback state: `{ t, setT(ms), playing, setPlaying(b), speed: 1 | 2 | 4, setSpeed(s) }`.
  - Its behaviour:
    - `apply` pushes onto `History`, re-simulates (debounced 100 ms) and autosaves (debounced 500 ms).
    - The open auto's id is kept under `KEYS.open`.
  - Exported pure reducer: `projectReducer(state, action)`, where `action` is one of `apply`, `undo`, `redo`, `load`, `select`.
  - `Disclosure({ label, children })`: a ▸/▾ toggle, closed by default, which is the "extra 10%" pattern used everywhere.

**Layout** (CSS grid, spec §14):
- **Left column:** 300 px wide.
- **Centre column:**
  - the `Readout` above the field: time in s with one decimal, balls held as `●●○○`, `A n/8 · B n/8` with the up Cell marked `▲`, tips, and the score with a breakdown tooltip;
  - the field;
  - the `Timeline` below the field: a scrubber over 0–30 s with ticks every 5 s, markers at 27.3 s and at each tip, `Space` for play/pause, `←`/`→` for ±100 ms, and 1×/2×/4× speeds. Playback uses `requestAnimationFrame`.
- **Right column:** 340 px wide.
- **Below 1280 px:** the right column becomes a toggled drawer.

**`Library`** (top of the left column):
- the auto name as a dropdown of `listAutos`;
- New, Duplicate, Rename (inline, validated) and Delete (with a confirm `<dialog>`, not `window.confirm`);
- a "Saved" indicator;
- a persistent banner when `storageError` is set.

- [ ] **Step 1: Write the failing reducer tests** — `apply` then `undo` restores the prior project; `load` resets history (`canUndo` false); `select` of a missing id gives `null`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** the hook and the components.
- [ ] **Step 4: Verify** — `rtk npm test` passes and `rtk npm run build` succeeds. In `rtk npm run dev`:
  - create an auto, reload, and it is still there;
  - the timeline scrubs, and Space plays.
- [ ] **Step 5: Commit** — `git commit -am "App shell, library, readout, timeline"`

---

### Task 10: Field canvas and path editing

**Files:**
- Create: `src/ui/view.ts` (pure), `src/ui/draw.ts` (pure drawing onto a `CanvasRenderingContext2D`), `src/ui/FieldCanvas.tsx`
- Test: `tests/view.test.ts`

**Interfaces:**
- Consumes: `Project`, `SimResult`, `Frame`, `FieldParams`, `obbCorners`.
- Produces (`view.ts`):
  - `interface View { scale: number; ox: number; oy: number }` — canvas px = field mm × scale + offset; +y down, matching the frame.
  - `fitView(w, h, fieldSize, pad = 16): View`.
  - `toCanvas(v, p: Vec): Vec` and `toField(v, c: Vec): Vec`.
  - `zoomAt(v, c: Vec, factor): View`.
  - `hitWaypoint(v, project, sim, c: Vec, radiusPx = 8): { stepId: string; index: number } | null`, searching the selected step first and then all drive steps.
  - `hitHeadingHandle(v, wp: Waypoint, c: Vec): boolean` — the handle sits 60 px out along the heading.
  - `snap(p: Vec, poses: NamedPose[], mm = 40): NamedPose | null`.
  - `frameAt(sim, t): Frame`.
  - `ballsAt(sim, t, field)`, which returns the garden balls not yet collected at `t` and the flower counts.

**Drawing layers** (spec §14, in order):
1. Tiles (601.1 mm grid, faint) and the wall outline.
2. The opponent half as a 35 % dark overlay with a 45° hatch.
3. HIVE:
   - the frame outline, and the legs filled `#34343B`;
   - Cells A and B as 508 × 305 mm boxes centred on their aim points, with the up Cell outlined in primary and marked ▲;
   - a `n/8` label.
4. Flowers (127 mm squares, with their remaining count, ⚠ on placeholders).
5. Garden balls (71 mm circles, POLLEN yellow `#FFC94D`).
6. The loading zone, as a red-tape outline.
7. Paths:
   - every drive and flower step's waypoint polyline, thin at 1.5 px in its colour;
   - its `sim.trails` path, bold at 3 px;
   - the selected step's waypoints as 7 px handles with heading arrows.
8. The robot ghost at `t`:
   - the footprint outline, with a front marker triangle;
   - the intake sides tinted when running;
   - held-ball pips.
9. The tip flash: within 600 ms after a `tip` event, the HIVE outline pulses and a "TIPPED" label shows. It is static under `prefers-reduced-motion`.

**Interactions on `FieldCanvas`:**
- **With a drive selected:**
  - click on empty field appends a waypoint, snapped to a pose within 40 mm unless Shift is held;
  - drag a handle to move it;
  - drag the heading handle to set its `deg`, in steps of 5° unless Shift is held;
  - Alt-click on a segment inserts a waypoint;
  - Backspace removes the selected waypoint.
- **Otherwise:** clicking a path selects its step.
- **Navigation:** the wheel zooms at the cursor, and dragging empty space pans.
- **Status:** the cursor readout shows `x, y` in mm.
- **Undo:** every edit goes through `apply`, so it can be undone. A drag is one history entry, pushed on pointer-up.

- [ ] **Step 1: Write the failing tests**
  - `fitView` then `toField(toCanvas(p)) ≈ p` for the 4 corners and the centre.
  - The field fits inside a 800×600 canvas with 16 px padding.
  - `zoomAt` keeps the field point under the cursor fixed.
  - `hitWaypoint` finds a waypoint 5 px away and misses one 12 px away.
  - `snap` to `GARDEN_POS` from 30 mm away, and returns null from 50 mm.
  - `frameAt(sim, 1234)` returns the frame at t = 1220.
  - `ballsAt` hides a ball after its `collect` event.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** `view.ts`, `draw.ts` and `FieldCanvas.tsx`, rendering at `devicePixelRatio`.
- [ ] **Step 4: Verify** — tests and build pass. In the dev server:
  - draw a 3-waypoint drive, then drag and rotate a waypoint;
  - the bold trajectory cuts the corner;
  - undo reverts a drag in one step;
  - the opponent half is dimmed;
  - the HIVE legs sit at the x ends.
- [ ] **Step 5: Commit** — `git commit -am "Field canvas and path editing"`

---

### Task 11: Step list, palette, dependency chip, inspector

**Files:**
- Create: `src/ui/StepList.tsx`, `src/ui/StepRow.tsx`, `src/ui/Palette.tsx`, `src/ui/Inspector.tsx`, `src/ui/depLabel.ts` (pure)
- Test: `tests/depLabel.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 5 and 9.
- Produces: `depLabel(list: Step[], s: Step): string`, which gives `"after <prevName>"`, `"with <prevName>"`, `"after a, b"` or `"start"`; `stepDuration(sim, id): number | null`.

**Step list** (left column):
- **System rows:** a top group of 4 non-interactive rows: `delayBeforeStart`, `shooterRun`, `turretAutoAlign` and `forcePark`. Clicking one shows its fields in the inspector: start delay preview, park pose and force-park ms.
- **Step rows:** a colour dot, kind icon, name, duration from the sim (`1.42 s`), a dependency chip and a flag badge (cycle ⚠ in M1).
  - Clicking the chip cycles **after previous ↔ with previous**.
  - Sections and branches show a ▸ caret with nested lists. Branch lists are labelled "Cell up / Cell down" (pickByHive) or "Low y / High y" (pickBySide).
  - Each branch has a "preview this side" radio that sets `params.force`.
  - Collapsed rows show their total duration.
- **Drag reordering:** within and between lists, using native HTML drag and drop. It calls `moveStep`.
- **Palette:** Drive, Shoot, Intake, Flower, Wait, Arm, Branch, Section, with keycap hints `D S I F W A B`. A new step is inserted after the selected step in the same list (or at the end of the top level) and selected. Adding a Drive puts the canvas into waypoint mode.
- **Shortcuts:** `Delete` removes the selected step, and `Cmd/Ctrl+Z` and `Shift+Cmd/Ctrl+Z` undo and redo.

**Inspector** (right column), per kind:
- **Common fields:**
  - name (validated live, with the reason shown);
  - colour (palette swatches);
  - Drive: waypoint table (x, y, deg, pose) and follower;
  - Shoot: target (Segmented: Auto / A / B);
  - Intake: side, stop when (a dropdown of sibling names);
  - Flower: flower (1/2), intake ms;
  - Wait: ms;
  - Arm: UP / HOVER / DOWN;
  - Branch: type and Cell;
  - Section: description.
- **▸ Advanced:**
  - the dependency multi-select over siblings, setting `custom`;
  - Drive: timeout (placeholder shows the computed default), final radius, angle lock, plan start (Auto or a pose);
  - Shoot: ready timeout, shoot time, gate time;
  - Intake: fixed time instead of stop;
  - Flower: intake pose, `flowerSideOnly`, plan start;
  - Arm: wait before and after.
- **Nothing selected → project settings:** name (validated), alliance (RED / BLUE), start pose, park pose, force-park ms, start delay preview; ▸ Robot and ▸ Field show every `RobotParams` / `FieldParams` number as an editable row, with ⚠ on placeholders and a "Reset to defaults" button.
- **Number inputs** commit on blur or Enter. Empty or non-numeric input reverts to the previous value.

- [ ] **Step 1: Write the failing tests** for `depLabel`:
  - `prev` after `drive1` gives `"after drive1"`;
  - `withPrev` gives `"with drive1"`;
  - the first step with `prev` gives `"start"`;
  - `custom [a,b]` gives `"after a, b"`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.**
- [ ] **Step 4: Verify** — tests and build pass. In the dev server, rebuild the `tipOnce` fixture by hand:
  - the chip shows "with drive1" on the intake;
  - the readout shows 1 tip and 20 points;
  - renaming to `intake` is refused with a reason;
  - Cmd+Z undoes it.
- [ ] **Step 5: Commit** — `git commit -am "Step list, palette, dependency chip, inspector"`

---

### Task 12: Export dialog and end-to-end walkthrough

**Files:**
- Create: `src/ui/ExportDialog.tsx`
- Modify: `src/ui/App.tsx` (an Export ▾ button in the right column, and `Cmd/Ctrl+E`)

**Interfaces:**
- Consumes: `exportOpMode`, `exportSection` (Task 6), `useProject` (Task 9).
- Produces:
  - A `<dialog>` with two tabs: **Whole OpMode** and **Section** (choose a section from a dropdown, disabled when there are none).
  - It shows a monospace preview with line numbers, a **Copy** button (`navigator.clipboard.writeText`, with a "Copied" state) and a **Download** button (`Blob` → `<Name>.java`).
  - When `findCycles` is non-empty, it shows the error-header warning above the preview.
  - It also lists the M2–M4 formats as disabled rows labelled "coming in M4", so the menu shape is final.

- [ ] **Step 1: Implement** the dialog.
- [ ] **Step 2: End-to-end walkthrough.** In `rtk npm run dev`, using the browser:
  1. Create an auto named `WalkthroughAuto` from the start pose.
  2. Add Shoot A, then a Drive to the garden with the intake back "with" it, stopping when the drive ends, then Shoot A.
  3. Confirm on the field and readout: 1 tip, `A 0/8 · B 0/8 ▲B`, 20 points plus LEAVE.
  4. Add a Drive to `PARK_POSITION`. Confirm `PARK 5` in the readout.
  5. Reload the page. The auto is restored.
  6. Export the whole OpMode and download it.
  7. Run `rtk npm run compile-check -- ~/Downloads/WalkthroughAuto.java`. Expected: `compile-check: OK` (or the recorded no-SDK error from Task 7).
- [ ] **Step 3: Final checks** — `rtk npm test` (all pass), `rtk npm run build` (succeeds).
- [ ] **Step 4: Commit** — `git commit -am "Export dialog; M1 walkthrough verified"`

---

## After M1

Write the M2 plan (collision engine, all checks, branch coverage runs, checks panel), then M3 (importers, with the 9 autos from `~/Robotics/FtcRobotController/.../biobuzz/` copied to `tests/fixtures/java/`), then M4 (remaining exports, dependency graph, Gantt, pose library UI, More ▾, shortcuts). Each comes from the spec's §9–§14 and §17.
