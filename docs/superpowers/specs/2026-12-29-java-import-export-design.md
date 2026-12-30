# Java import and export: part 1

## Goal

An auto can leave KAutos as `.java` or `.json` and come back from either. JSON is for coding agents and holds everything. Java is for people: it reads like `AdaptiveBranchingSoloAuto`, can be edited by hand, and then imported and simulated on every route.

Nothing is added to the robot repo. Exported Java calls the robot's own classes, and a file only carries a helper when the repo has nothing it can call.

Part 2, with its own spec, covers timing KAutos can't represent yet: driving off when the feed ends, early spin-up, raised intakes during a shot, slower drives, arm moves partway through a drive, and parking after the last shot.

## Step 0: make today's export compile again

Checked against robot `master` at `edb59f10`: three imports in `src/export/template.ts` point to packages that no longer exist.

| Old | New |
|---|---|
| `decode.configs.ModuleConfig` | `configs.ModuleConfig` |
| `decode.configs.ShooterConfig` | `configs.ShooterConfig` |
| `math.Position` | `math.dataTypes.Position` |

## The Java file

```
1. TUNE HERE     static final positions, paths (Position[]) and times
2. THE CHART     buildAuto(), then one method per section and per branch
3. DON'T EDIT    fields, setup, match loop, helpers
```

- **Constants.** Saved positions keep their names. Other names come from the step: `SHOT2_FEED_MS`, `GO_TO_FLOWER2_PATH`. A path with curves stays in the chart, written with `setPath` as today.
- **Chart methods.** Each returns a `KActionSet`. A section's method has the section's name. A branch's method has the branch's name, a new optional field on both kinds of branch step. Without one it stays `<step>Up`/`<step>Down` or `<step>Low`/`<step>High`.
- **Branches** use the robot's `PickByHiveAction` and `PickBySideAction`, as today. They run the chosen side only and then go on, so steps after a branch work. The flat `DecideBranchAction` layout can't do that: a step that waits for both sides is disabled with the skipped one.
- **Helpers**, each only when used:
  - `add(set, name, action, after...)`: names it, sets what it waits for, adds it.
  - `goTo(Position...)`: a `FollowPathAction` through named positions.
  - The Flower pickup with the new follower, already exported today.
- Exporting one section gives its methods plus the helpers they use.

## Import

`parseAuto` sends text with a `public class … extends KOpMode` to a new `src/share/javaFile.ts`. Everything else goes to the JSON reader as before. The Java is read as text and never run.

1. Split it into tokens that remember their line. Comments are skipped.
2. Read the constants: numbers, `+ - * /`, parentheses, other constants, `Math.toRadians`, `new Position(...)`, and arrays of positions.
3. Read the chart from `buildAuto()`, following each method it calls. Only the calls the exporter writes are known.
4. Turn it into a project and check it with the rules a JSON import uses.
5. Export that project and compare section 3 with the file's, ignoring comments and spacing. If they differ, refuse.

Any refusal gives the line number and what was not understood, and imports nothing. As with JSON, the result is a new auto, and existing ones are untouched.

What waits for what becomes "after the previous step" when it is that, and an explicit list otherwise.

### What does not survive Java

- Colors, notes, hand-placed pollen, simulator settings and comments.
- Values KAutos worked out come back as fixed values: an `auto` target becomes its Cell, and simulated plan starts and time limits become set ones. They no longer follow later path changes.
- Expressions come back as their result, and time constants get their standard names again.

### Known limits

- `AdaptiveBranchingSoloAuto.java` itself is refused. It is recreated in KAutos instead.
- When a later KAutos changes section 3, files from an older one are refused. Add older versions of section 3 to the comparison the first time that happens.
- When the camera has no answer, `PickByHiveAction` goes by the robot's last known Cell. `AdaptiveBranchingSoloAuto` goes by the result of that one look.

## Screens

- **Export:** the picker offers `<Name>.java` and `<Name>.kautos.json`, then the sections.
- **Import:** also accepts `.java`, by file, drop or paste.

## Tests

Kept small:

1. Every existing fixture project: export, import, export again. The Java is the same apart from comments, and the plan simulates the same.
2. One hand-edited file: a changed number, a moved position, a new step. The project has those changes.
3. One refusal in each of the three parts of the file, with the right line number.
4. `AdaptiveBranchingSoloAuto` recreated as a fixture: its 8 routes run the same shots at the same Cells in the same order as the robot file's chart, before and after a trip through Java.
5. The existing golden files, updated, and one `compile-check` run against the robot code.
