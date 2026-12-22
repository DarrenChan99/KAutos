# KAutos: 2D auto planner and Java exporter (design)

Date: 2026-12-21. Status: approved in brainstorming, awaiting written-spec review.

Sources: `auto-simulator-handoff.md` (action framework, field, robot, export contract; "the handoff" below, with section numbers), `KalipScout-art-style-handoff.md` (visual language), BIOBUZZ Competition Manual TU08 (rules, scoring), robot code at `~/Robotics/FtcRobotController` commit `6b6c770a` (the 9 BIOBUZZ autos in `K/biobuzz/`).

## 1. Purpose

A browser app where a team member lays out an FTC BIOBUZZ autonomous for our robot on a 2D field, watches it play out (path, timing, balls held, HIVE tips, score), sees every rule or framework mistake flagged, and exports Java in our action framework (`K/` = `org.firstinspires.ftc.teamcode.kalipsorobotics`) that compiles when pasted into `K/biobuzz/`. Existing autos can be imported, edited and re-exported.

Priorities, in order:
1. Paths and dependencies are right (what the sim shows is what the robot code will do).
2. The common 90% of work is simple; the detailed 10% is behind disclosure arrows (▸).
3. The natural workflow is fast: pick start, add steps, draw paths, play, fix flags, save, export.

### Success criteria
- An auto equivalent to `TwoTipSoloAuto` can be built in the app in under 15 minutes, and its export compiles with `./gradlew :TeamCode:compileDebugJavaWithJavac`.
- All 9 BIOBUZZ autos import, each with the expected, listed set of raw-Java steps (fixed per fixture in the tests). Every drive path whose waypoints are literal or constant expressions imports with correct waypoints, and every dependency between recognised steps is correct. Runtime-built paths (`for` loops over point lists, `PathPlanning`, `DecisionRoundTripAction` in `RedSmartSoloAuto`) and anonymous subclasses (`ShootSecondCheckAuto`) are expected raw steps.
- Export, then import, then export is byte-identical for autos made in the app.
- Every flag in handoff §8.3 is detected, plus the collision and G304 start rules below.

### Non-goals
- 3D, physics engine, ball flight. Shots are counted, not flown.
- Simulating alliance partner or opponent robots (a partner wait is a plain `WaitAction`).
- Accounts, servers, sync. Sharing is by JSON or Java files.
- Vision accuracy. `CheckHiveStateAction` returns the sim's own HIVE state after a fixed look time.

## 2. Stack

Vite + React + TypeScript, static single-page app, Canvas 2D for the field and timeline, Vitest for tests, plain CSS with the Scout tokens (no Tailwind). No runtime dependencies beyond React. Node ≥ 22. Scripts: `dev`, `build`, `test`, `lint` (`tsc --noEmit`), `compile-check`.

All logic lives in pure TypeScript modules with no DOM access, so it is unit-tested and runnable from Node scripts. The UI is a thin layer over them.

| Module | Responsibility |
|---|---|
| `src/model` | Project and step types, defaults, id and name generation, dependency resolution (`prev` / `withPrev` / custom to explicit ids), undo history |
| `src/field` | Field geometry in mm (own-alliance frame), robot parameters, placeholder markers |
| `src/sim` | Tick scheduler mirroring `KActionSet`, per-action behaviour models, world state (pose, balls, HIVE, score), trajectory output |
| `src/collide` | Oriented-rectangle footprint vs obstacles and walls, midline test |
| `src/checks` | Every error and warning rule, each pointing at a step id and a field location |
| `src/export` | Java generators (OpMode, section, actions-only, single action, points map), CSV, Mermaid, project JSON |
| `src/import` | Project JSON, Java parser, points CSV |
| `src/store` | localStorage library, autosave, pose library |
| `src/ui` | Layout, step list, field canvas, inspector, timeline, checks panel, import/export dialogs |

## 3. Frames and units

Exactly the robot code's conventions (handoff §1), so displayed numbers equal exported numbers:
- mm and ms everywhere. Headings shown and stored in degrees; converted to radians only where the Java API takes radians.
- Own-alliance frame (confirmed with the team): origin at the far-left field corner as seen from the audience (red alliance wall meets the far wall; the corner nearest our loading zone). +x runs along the far wall toward blue, +y runs down the red wall toward the audience, inside wall to inside wall. In the manual's top view (audience at the bottom) that is +x right, +y down. Same numbers for BLUE (180° symmetric field); the alliance only changes `allianceColor` in export.
- Manual figure positions convert as: x = inches from the red wall, y = inches from the far wall, both scaled by `FIELD_MM / 144` so wall-mounted elements stay on the walls. One tile = `FIELD_MM / 6` = 601.1 mm.
- Heading 0 faces +x; +θ turns from +x toward +y (clockwise on the manual's top view).
- Robot frame: origin at robot centre, +x forward (front intake, side A), +y right.

The canvas draws the RED view (manual top view, +y down). Own half (x < 1803.4) is lit; the opponent half is dimmed and hatched.

## 4. Field model (`src/field`)

All values editable in Settings ▸ Field. Values marked **P** are placeholders and carry a ⚠ badge wherever they are used.

| Element | Value (mm) | Source |
|---|---|---|
| Field | 3606.8 × 3606.8 | `FIELD_MM` |
| Auto midline | x = 1803.4 | G402 |
| HIVE frame footprint | x 1175.3–2431.5, y 1308.7–2298.1 | Manual Figs 9-5, 9-8, 9-10: the crossbar (49.46 in) runs along x with an A-frame at each x end, base 38.95 in along y. Matches `FieldConfig` |
| HIVE leg, low-x | x 1175.3–1326.1, full frame y | the A-frame as a solid strip (conservative: the base bar is under the tiles), lean **P** |
| HIVE leg, high-x | x 2280.7–2431.5, full frame y | `FieldConfig`, lean **P** |
| HIVE underside clearance | 777 | manual 30.6 in |
| Cell A aim point (high y) | (1456.92, 2114.93) | `ShooterConfig.TARGET_POINT_1` |
| Cell B aim point (low y) | (1456.92, 1504.55) | `ShooterConfig.TARGET_POINT_2` |
| Flower 1 | (1200.15, 30) | `FieldConfig` |
| Flower 2 | (63.5, 2400.3) | `FieldConfig` |
| Flower 3 | (2406.65, 3576.8) | flower 1 rotated 180° about centre, **P** |
| Flower 4 | (3543.3, 1206.5) | flower 2 rotated 180° about centre, **P** |
| Flower footprint | 127 square, centred | handoff §4 |
| Garden balls (4) | x = 36, 107, 178, 249; y = 3571.3 | manual Fig 9-6: a line along the audience wall from the red-wall corner |
| Loading zone (park) | x 0–279.4, y 601.1–1202.3 | manual Figs 9-3, 9-5: red wall, second tile from the far wall, 11 in deep |
| Start preload | 4 POLLEN held | manual |
| Ball | 71 diameter | `RobotFootprint` |

Default named poses (pose library, editable): `ROBOT_START_POS` (787, 3417.5, 0°), `GARDEN_POS` (259.12, 3401.89, 0°), `B_SHOOT_POS` (722.72, 321.89, 90°), `PARK_POSITION` (309.12, 1271.89, 180°), plus the corner-zero poses from handoff §4.

## 5. Robot model

Settings ▸ Robot, all editable:

| Param | Default | Note |
|---|---|---|
| Footprint | 337 wide × 504 long | intakes down |
| Stowed footprint | 337 × 457 | **P**, used for the G304 18 in start cube check |
| Height | 457 | **P**; HIVE frame blocks when height ≥ clearance |
| Intake mouth | 212 ahead/behind centre, 300 wide, capture reach 60 | width and reach **P** |
| Capacity | 4 balls | G407 |
| Drive | v 2100 mm/s, a and d 4500 mm/s², ω 9.53 rad/s | `PurePursuitConfig` |
| Servo travel | 300 ms | `KServoAutoAction` estimate, **P** |
| Pivot move | 400 ms | `PIVOT_MOVE_MS` |
| Shot gate | 800 ms | shooter, turret and feed gates in parallel, **P** |
| Shot feed | 1200 ms | `shootTimeMS` |
| HIVE look | 300 ms | `CheckHiveStateAction` until known, **P** |
| Tip threshold | 8 balls | team decision |

## 6. Project and step model (`src/model`)

```ts
interface Project {
  version: 1;
  id: string; name: string;            // name = OpMode class name (validated as a Java identifier)
  alliance: "RED" | "BLUE";
  start: Pose;                          // or a pose-library ref
  park: Pose;                           // forcePark target
  forceParkMsLeft: number;              // 2700
  startDelayMs: number;                 // sim-only preview of the driver-picked delay
  field: FieldParams; robot: RobotParams;  // snapshot, so a shared file simulates the same everywhere
  poses: NamedPose[];                   // poses used by this auto
  steps: Step[];                        // top-level set
  tripColors?: Record<number, string>;  // optional per-trip colour override, keyed by trip index (section 7)
}
interface Pose { x: number; y: number; deg: number }
interface NamedPose extends Pose { name: string }   // UPPER_SNAKE Java identifier
type After = { mode: "prev" } | { mode: "withPrev" } | { mode: "custom"; ids: string[] } | { mode: "none" };
interface Step {
  id: string; name: string;             // name = Java variable and setName value, unique per project
  kind: StepKind; color?: string; after: After;
  params: Record<string, unknown>;      // typed per kind
  children?: Step[];                    // kind "section"
  branches?: { a: Step[]; b: Step[] };  // kind "pickByHive" | "pickBySide"
  note?: string; collapsed?: boolean;
}
```

Dependency resolution (in one place, used by sim, checks and export):
- `prev`: the previous sibling in the same list (none if first).
- `withPrev`: the same resolved dependencies as the previous sibling.
- `custom`: listed ids of **siblings in the same list**. Each list exports as one Java method (`runOpMode` or a `buildX()`), and a local variable is only in scope inside its own method. To wait for something inside a sibling section, depend on the section. An Intake step's "stop when" follows the same rule.
- `none`: entry action. First steps of a section or branch default to `none`; the container's own dependency gates them. At top level, `none` means "after `delayBeforeStart`" (sim and export), as in `TwoTipSoloAuto`.
- Cycles are an error and block simulation of the affected steps.

New steps default to `prev`. Step names are generated as `<kind><n>` (e.g. `drive3`, `shoot2`) and are meant to be renamed (e.g. `trip1GoToGarden`); they must be lowerCamel Java identifiers, unique in the project, not Java keywords and not one of the OpMode's own fields; invalid names are rejected at edit time.

System rows (fixed, at the top of the step list, not movable, not dependable): `delayBeforeStart`, `shooterRun`, `turretAutoAlign`, `forcePark`. Their parameters (start delay preview, park pose, force-park time) are edited in the inspector.

Undo and redo: snapshots of `Project`, 100 deep, `Cmd/Ctrl+Z` and `Shift+Cmd/Ctrl+Z`.

## 7. Step kinds

Palette (always visible): Drive, Shoot, Intake, Pivot, Flower, Wait, Arm, Branch, Section. **More ▾**: every other class in handoff §9 that is not DECODE-legacy or TeleOp-only, plus Raw Java.

| Kind | Java | Common fields | ▸ Advanced fields |
|---|---|---|---|
| Drive | `AdaptivePurePursuitAction` (or `PurePursuitAction`) | waypoints, colour | follower type, `setMaxTimeOutMS` (default: twice the sim time plus 1500 ms, rounded up to 100 ms, and at least 3000 ms; overridable), `setFinalSearchRadiusMM` 50, `setFinalAngleLockingThresholdDeg` 5, lookahead, plan start (auto / pose) |
| Shoot | `ShootAllAction` | target: auto, Cell A, Cell B | fixed rps and hood, `setShooterReadyTimeoutMs`, `setShootTimeMs`, gate time (sim) |
| Intake | `IntakeFullAction` + `IntakeStop` | side front/back/both, "stop when" step | power, fixed time instead of stop |
| Flower | `FullFlowerAction` (boolean `flowerSideOnly` constructor) | flower 1 or 2 (3 and 4 are on the opponent half, so they are obstacles only during auto), intake time | intake pose (default from the team's offset), `flowerSideOnly`, path waypoints override, plan start |
| Pivot | `IntakeModuleLower` / `IntakeModuleRaise` (`intake.getModule(IntakeSide.FRONT/BACK)`) | side front/back, up or down | |
| Wait | `WaitAction` | ms | |
| Arm | `KServoAutoAction(flowerMech.getServo(), FlowerMech.X_POS)` | UP / HOVER / DOWN | wait before, wait after |
| Branch | `PickByHiveAction(Cell, whenUp, whenDown)` or `PickBySideAction(lowY, highY)` | type, Cell | |
| Section | `KActionSet` via `buildX()` | name, description | |
| More ▾ | `MoveStraightPIDAction`, `CheckHiveStateAction`, `ShooterStop`, `FlowerMoveAction`, `IntakeStow`, `TurretSetAngle`, `HoodSetAction`, `DecideBranchAction`, `ResetOdometryToPos`, others | per class | per class |
| Raw Java | verbatim lines | text, declared duration (sim) | declared name for dependencies |

An Intake step with "stop when" emits an `IntakeFullAction(…, 1_000_000, …)` plus an `IntakeStop` that depends on the chosen step; the pair is one row in the UI.

Drive editing on the field: with a Drive selected, click to append a waypoint, drag a waypoint to move it, drag its arrow to set heading, `Alt`-click to insert between points, `Backspace` deletes the selected point. Waypoints snap to named poses within 40 mm (hold `Shift` to disable). A waypoint can be promoted to a named pose. The implicit first point is the robot pose at the moment the drive starts in the sim, drawn dashed.

Trip colours: colour shows **trips**, not individual drives. A trip is everything up to and including one shot. Trips are derived and never stored, by a pure `trips(project)` that maps each step id to a trip index (1-based) or `null`:
- Walk each list in order. A step belongs to the current trip, and a Shoot step closes it, so the next step starts trip n + 1. The preload shot on its own is trip 1.
- A `withPrev` step belongs to the trip of the step it runs with.
- A section's children share the section's walk. Each branch continues the count along its own lineage, starting from the trip open at the branch point, so the first shot after a branch closes the same index in both arms. After a branch, the count resumes at the larger of the two arms.
- Steps after the last shot (e.g. Park) are `null` and drawn neutral.

The trip palette and its tuning for light and dark themes live in the design tokens (`~/Updates/KAutos/design/v4/system/tokens.css`), not here. Alliance red and blue are reserved, and problems use their own colour. The per-step `color` field becomes an optional per-trip override (keyed by trip index on the project).

## 8. Simulation (`src/sim`)

Deterministic, fixed 20 ms ticks, from 0 to 30 000 ms. It re-runs on every edit (debounced 100 ms). A full run is about 1500 ticks.

### 8.1 Scheduler
Mirrors `KActionSet` (handoff §2.2). Each tick, for each set, top level first:
1. Disable every child that depends, directly or transitively, on a disabled action.
2. In `addAction` order, tick each child that is not done, not disabled, and has all dependencies done. A dependency finishing earlier in the same pass unblocks a later child in that same pass, as in Java.
3. Repeat step 1.

A set is done when every non-disabled child is done. Sections and branches are sets. `PickByHive` and `PickBySide` decide on their first tick and run the chosen list inside themselves. `DecideBranchAction` disables the unchosen branch.

At `30 000 − forceParkMsLeft` the main set stops, and the shooter, intake and turret stop. Only `forcePark` (an adaptive path to `park`) runs. Steps still running then are recorded for the check.

### 8.2 Action models
- **Drive:** a small kinematic pure-pursuit follower, so the simulated robot cuts corners like the real one and collisions are checked on the path it actually drives, not the polyline. It chases a lookahead point (150 mm, from the robot model) along the polyline from the actual start pose through the waypoints. Speed follows a trapezoid profile along the remaining path length with the robot limits, slowing to a stop at the last point at half the acceleration, as the robot does (`MAX_DECELERATION * STOPPING_ACCEL_FRACTION`). Heading blends toward the next waypoint's heading, with angular velocity capped. Done within the final search radius and angle lock of the last point, or at its timeout (flagged). Written for KAutos; Kalipsim's `sim/planner/follow.ts` is tied to its inch-based drive model, so it is a reference only. Both the polyline (thin) and the followed trajectory (bold) are drawn.
- **MoveStraightPID:** a straight line along the heading at start with the same profile, ending at the distance or its timeout.
- **Shoot:** gate time, then feed time, then all held balls go to the target Cell. Target "auto" resolves by robot y vs 1803.4 (Cell A if greater), as `SharedData.getTargetPoint()` does.
- **Intake:** while running, each tick, every field ball within capture reach of the running side's mouth segment is collected, until 4 are held.
- **Flower:** drive to the intake pose via (x, y+100), push in 300 mm backward, then wait intake time. At the end it collects min(4 − held, balls left in that flower), each flower starting with 4. The arm-down interlock is checked.
- **Arm, servo, pivot:** fixed durations from the robot model. Raising a pivot whose side carries the flower arm (the back side) while the arm is not UP first moves the arm UP (one servo travel), as `IntakeModuleRaise` does.
- **Mechanism state:** the world tracks, for each side, the pivot (up or down) and whether its intake is running, plus the arm position (UP / HOVER / DOWN). Both pivots start up, the arm starts UP and nothing runs. `IntakeFullAction` lowers its side(s) and runs them, and `IntakeStop` stops them (the pivot stays down). Pivot and Arm set their state when they finish. Flower runs the back intake, ends with the back pivot down and the arm DOWN, and passes through HOVER while pushing in. Every `Frame` carries this state (`front`, `back`: `{ down, running }`, and `arm`), so the robot sprite and inspector can draw it at any time.
- **Wait:** ms.
- **CheckHiveState:** look time, then its result is the sim's HIVE state.
- **Raw Java:** its declared duration, with no world effect.

### 8.3 HIVE and score
- Our HIVE has Cells A and B. A starts up (manual starting state, `resetHiveState(Cell.A)`).
- Balls shot into the up Cell add to a counter. At 8 the HIVE tips: +20 points, the other Cell is up, the counter resets, and the canvas flashes "TIPPED" on the HIVE. Balls into the down Cell are wasted and flagged.
- `PickByHive(cell, up, down)` picks `up` when the sim's up Cell equals `cell`.
- At 30 s, LEAVE scores +3 if no footprint corner touches a wall, and PARK scores +5 if the footprint overlaps the loading zone.
- The live readout above the field shows time, balls held, Cell counters "A 5/8", tips, and a score with breakdown.

### 8.4 Branch coverage
- The **preview run** follows the sim's own HIVE state. A "force branch" toggle per branch step lets you preview the other side.
- **Checks** run one extra simulation per branch step, with that branch forced the other way, so the untaken side is still checked for collisions, time and balls. This costs N + 1 runs for N branch steps.

## 9. Collision (`src/collide`)

The footprint is an oriented rectangle at each tick's pose; motion per tick is at most 42 mm. Tests use the separating-axis test against axis-aligned obstacles:
- **Walls:** every footprint corner must be inside the field.
- **Flowers:** 127 mm squares.
- **HIVE legs:** always solid. The HIVE frame's whole footprint is solid when robot height ≥ clearance.
- **Midline:** any corner at x > 1803.4 is a G402 violation.

Each violation records the step id, tick time, pose and obstacle. Contiguous ticks merge into one flag. The field draws violation spans in orange on the path.

## 10. Checks (`src/checks`)

The panel has two groups, errors and warnings. Clicking a flag selects the step, scrubs to its time and pulses the spot on the field. Steps with flags show a count badge in the list.

**Errors**
- Collision with a wall, flower, HIVE leg or HIVE frame.
- Crossing the midline during auto.
- More than 4 balls held. This can't happen through intake, but an imported or raw step can still trigger it.
- A step still running at the force-park time, or total main-set time past 27.3 s.
- A duplicate or invalid Java name.
- A dependency cycle, or a dependency on a system row.
- A never-done action inside a section.
- A run-until-stopped `IntakeFullAction` without an `IntakeStop`.
- A `PickBy*` branch also added to the parent set.
- A `DecideBranchAction` whose branches aren't added or don't depend on it.

**Warnings**
- A placeholder value was used on the run.
- A drive's real start is 300 mm or more from its planned start.
- A drive hit its timeout.
- A shot at the down Cell, or a shot with 0 balls.
- The flower arm is down while the flower-side intake is raised.
- G304 start rules: start pose not touching a wall, not fully on own side, in the loading zone, overlapping a flower, or stowed footprint over the 457 mm cube.
- `PurePursuitAction` used without a timeout.

## 11. Persistence (`src/store`)

- **Library:** localStorage `kautos.v1.autos`, holding id → Project. The left sidebar lists autos with name, last edited, score and flag counts, and offers New, Duplicate, Rename and Delete (with confirm).
- **Autosave:** every 500 ms after an edit. There is no Save button; a "saved" state shows instead.
- **Pose library:** `kautos.v1.poses`, shared across autos. Insert a pose into an auto, or promote a waypoint into the library.
- **Defaults:** `kautos.v1.defaults` holds field and robot params copied into new projects, edited in Settings.
- Storage failure (private mode, quota) shows a persistent banner suggesting a JSON export, and the app keeps working in memory.

## 12. Export (`src/export`)

One **Export ▾** menu in the right sidebar. Each format has a preview, Copy and Download. Alliance and OpMode name come from the project.

| Format | Content |
|---|---|
| Whole OpMode | `<Name>.java`. Handoff §8.2 skeleton copied from `TwoTipSoloAuto`: package `…kalipsorobotics.biobuzz`, the full import block plus imports for every class used, `@Config @Autonomous(name, group="Auto")`, `extends KOpMode`, alliance in `initializeRobotConfig`, start pose in `initializeRobot`, the `delayBeforeStart` → `shooterRun` → steps graph, `forcePark`, the init loop with `runPrecomputeStepForAll()` and `SetAutoDelayAction`, `waitForStartPrecomputingPaths()`, the main loop with `intake.update()`, `turretAutoAlign.updateCheckDone()` and force park, and cleanup |
| Section | `private KActionSet build<Name>()` per handoff §8.1, plus the three call lines for `runOpMode()` |
| Actions only | The step-building statements for the top-level graph, with no class wrapper |
| Single action | From the step's ⋯ menu: that step's statements (3–5 lines, more for a drive) |
| Points map | `static final Position NAME = new Position(x, y, Math.toRadians(deg));` for every named pose, plus waypoints as comments; or CSV `name,x,y,deg` (waypoints named `<step>_<i>`) |
| Dependency tree | A read-only graph view (layered left to right by dependency depth, coloured by step colour). Exports as Mermaid `flowchart LR` text |
| Project JSON | Lossless `Project` |

Codegen rules, all from handoff §1 and §8:
- Waypoints are emitted as `addPosition(x, y, deg)`. Named poses use `new Position(x, y, Math.toRadians(deg))`, passed with `addPosition(POSE)`.
- Every step gets `new`, then `setName("<var>")`, then `setDependentActions(...)` (omitted for entry steps), then `addAction`.
- Every drive gets `setPlanStartPosition`, from the sim pose where it starts (a named pose if it matches within 1 mm, else an inline `new Position`). Every drive also gets `setMaxTimeOutMS`. The same applies to `getGoToFlower()` inside a Flower step.
- `PickBy*` branches are built by `build<Branch>()` methods and passed to the constructor, never added to the parent set.
- Numbers print with at most 2 decimals and no trailing zeros. Statement order follows the step list.
- If the project has errors, the export starts with `// KAutos: N errors, see checks before running`.

## 13. Import (`src/import`)

**Import ▾** (or dropping a file anywhere) accepts three kinds of file.

- **Project JSON:** validated against the schema. Unknown kinds become raw steps.
- **Java:** a tokenizer and statement matcher over the framework's patterns, not a full Java parser. It recognises:
  - `static final Position X = new Position(...)`, with a small expression evaluator for numbers, `+ − * /`, `Math.toRadians`, `FieldConfig.*_POINT.getX()/getY()`, known constants (`FullFlowerAction.PUSH_IN_MM`) and earlier constants;
  - `D v = new T(args)` where the declared type `D` may differ (e.g. `IPurePursuitAction` for `AdaptivePurePursuitAction`, used in all 9 autos), `D v = FLAG ? new A(…) : new B(…)` on a static boolean (picks by the flag's value, with a note), static factories with chained setters (`CheckHiveStateAction.untilKnown(Cell.A, LOOK_MS).setKnownEndsOnTip(…)`), `v.setName`, `v.setDependentActions`, `set.addAction(v)`, `v.addPosition(...)` in all three overloads, `v.setPlanStartPosition`, the common setters, `getGoToFlower().<call>` including `clearPoints()` followed by new points;
  - `private KActionSet buildX()` methods and their call sites, which become sections or branch lists;
  - `PickByHiveAction` and `PickBySideAction` constructor args, which become branches;
  - the system rows (`delayBeforeStart`, `shooterRun`, `turretAutoAlign`, `forcePark`) and the start pose, which become project fields;
  - `if (FLAG) {…} else {…}` on a `static boolean FLAG`, which imports the branch for the flag's value, with a note on the step.
- **Points CSV:** goes into the pose library.

Rules for Java import:
- `while` loops in `runOpMode` (init loop, main loop) are the OpMode skeleton and are recognised as such, not imported as steps.
- A statement the matcher can't map (including `for` loops, helper methods that build paths at runtime, and anonymous subclasses), or an expression it can't evaluate, becomes a raw Java step that keeps the original text. It is flagged, and exported unchanged.
- Dependencies that equal the previous sibling become `prev`, so the imported list reads like a hand-made one.
- After import, a summary lists the counts of steps, poses and raw steps, plus warnings.
- Round trip is guaranteed (byte-identical) for app-made autos only. Imported hand-written autos re-export in the app's canonical form.

## 14. UI

**Superseded visual direction (2026-12-21).** The user chose the Linear direction (design v3 B, developed in v4) after rejecting the Scout-style v1 and v2. The tokens, light and dark themes, robot sprite and screens are defined in `~/Updates/KAutos/design/v4/` (`system/` and `flows/`, each with `notes.md`). Where this section disagrees with those notes, the notes win. The layout and behaviour below still hold unless the v4 notes change them.

Old v1 style, for history only: dark-only Scout style: tokens from the art handoff §2 (`#121214` ground, `#18181C` cards, lavender `#C7B8FF` primary with dark text, lip shadows, 2 px borders), Lexend for headings and numbers, Figtree for body, radii 12 to 20, `cubic-bezier(0.23, 1, 0.32, 1)` with no bounce, reduced-motion and reduced-transparency honoured, focus ring `#B5A3FF`. No ASCII art in v1. Desktop first, minimum 1280 px wide; below that the right sidebar becomes a drawer.

Layout, three columns:
- **Left:** the auto picker (library), start pose, the step list (system rows, then steps with nested sections and branches), the palette, and the pose library (collapsed).
- **Centre:** the field canvas, with the live readout above it and the timeline below.
- **Right:** the inspector for the selected step (common fields, then ▸ Advanced), the checks panel, and the Export and Import menus.

Field canvas layers, bottom to top:
1. Tiles and tape.
2. The dimmed opponent half.
3. HIVE frame, legs, Cells with up arrow and counter.
4. Flowers with ball count.
5. Garden balls.
6. Loading zone.
7. All paths in colour, with the selected path bold and its handles showing.
8. Violation spans.
9. The robot ghost at scrub time: footprint, front marker, intake sides, held-ball pips.
10. The tip flash.

Wheel or pinch zooms and drag pans the empty field. The cursor shows coordinates in mm and the heading.

Timeline: a Gantt chart with one bar per action executed in the preview run, coloured by step. Hovering a bar shows its dependency arrows; clicking selects the step. Markers sit at 27.3 s, 30 s and each tip. The scrubber, play and pause (`Space`), speeds of 1×, 2× and 4×, and `←`/`→` stepping of 100 ms all live here.

Keyboard shortcuts:
- `D` Drive, `S` Shoot, `I` Intake, `P` Pivot, `F` Flower, `W` Wait, `A` Arm, `B` Branch.
- `Cmd/Ctrl+D` duplicates a step, `Delete` deletes it, and `Alt+↑/↓` moves it.
- `Cmd/Ctrl+E` exports.

Keycap hints appear in the palette, per the Scout style.

The step list supports drag reordering and moving into or out of sections and branches. Collapsed sections show their total duration.

## 15. Testing

Vitest, on pure modules only:
- **Scheduler:** parallel ticking, same-pass unblocking in add order, disabled spreading transitively, set completion ignoring disabled children, `PickBy*` running the chosen side inside itself, force park.
- **Action models:** drive time matches the trapezoid formula for one segment; intake captures only within reach and caps at 4; 8 balls tip and reset; LEAVE and PARK scoring.
- **Collision:** known pass and fail poses for each obstacle type; frame blocking toggles with robot height; midline.
- **Checks:** one failing fixture per rule.
- **Export:** golden-file snapshots for each format from fixture projects; a fixture equivalent to `TwoTipSoloAuto`.
- **Import:** the 9 BIOBUZZ autos copied into `tests/fixtures/java/`. Each imports with the expected step count, waypoints and dependencies, and raw steps only where listed.
- **Round trip:** project to Java to project to Java is identical, and JSON round trip is identical.

`npm run compile-check -- <File.java>` (a Node script, no extra dependency) does four things:
1. Copies the file into `$ROBOT_REPO/TeamCode/.../kalipsorobotics/biobuzz/` (default `~/Robotics/FtcRobotController`).
2. Runs `./gradlew :TeamCode:compileDebugJavaWithJavac`.
3. Always removes the file.
4. Exits with the gradle result.

It refuses to overwrite an existing file of the same name.

The UI is verified by running the app and walking the main workflow in a browser.

## 16. Decisions and remaining placeholders

Decided with the team on 2026-12-21:
- HIVE geometry comes from the manual figures. They agree with `FieldConfig` (crossbar along x). Roughly accurate and consistent beats exact.
- No `START_SHIFT_*` correction anywhere. Flower intake poses default to the `FieldConfig` flower point plus a 400 mm offset straight out from its wall, centred on the flower, with the back (flower side) toward the wall. Flower 1: (1200.15, 430, 90°). Flower 2: (463.5, 2400.3, 0°). Editable per step.
- Score is for our robot only.

Remaining placeholders (defaults in place, editable, flagged in the app):
1. Flower 3 and 4 positions (derived by 180° rotation) and the HIVE leg lean (100 mm) are approximations.
2. Robot height, stowed footprint, intake mouth width and reach, shot gate time, servo travel and HIVE look time are all unmeasured.

## 17. Build order

The scope is one app, built in milestones that put paths and dependencies first. Each milestone ends with tests green and the app runnable.

| Milestone | Delivers |
|---|---|
| M1: core | Project model, dependency resolution, undo; scheduler; Drive, Shoot, Intake, Wait, Arm, Flower, Section and Branch models; HIVE tips and score; field canvas with path editing and robot ghost; step list with palette and dependency chip; inspector; library with autosave; whole-OpMode and section export; `compile-check` |
| M2: checks | Collision engine, every check rule, branch coverage runs, checks panel with jump-to |
| M3: import | Project JSON import, Java importer against the 9 fixtures, points CSV |
| M4: everything else | Remaining exports (actions only, single action, points map, Mermaid), dependency graph view, Gantt timeline, pose library UI, More ▾ classes, keyboard shortcuts |
