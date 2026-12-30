# Robot timing: part 2 of Java import and export

## Goal

An auto in KAutos can have the timing of `AdaptiveBranchingSoloAuto`, in the simulator, in `.json` and in Java that comes back.

## What is added

| Timing | In KAutos | In the Java |
|---|---|---|
| Drive off when the feed ends | `afterFeed` on a drive that waits for a shot | waits for `shot1.getFeedTime()` |
| Slower drive | `speed` on a Follow path drive, 0.1 to 1 | `.setSpeedScale(...)` |
| Intakes up during a shot | `raise` on a shot: front, back or both | `shot1.setRaiseIntake(...)` |
| Early spin-up | a `spinUp` step with a Cell and a place | `spinUp(Cell.B, place)`, a helper in part 3 of the file |

The robot repo has no class for the last one, so the file carries the helper, and only when a step uses it.

Two more needed nothing new. An arm step with a wait before it can start with a drive, and parking after the last shot is a last drive.

## In the simulator

- A shot there already ends with its feed, because the closing time of the stopper isn't measured. So `afterFeed` changes the robot and not the simulated times.
- `speed` lowers the same two limits as `FollowPathAction`.
- A `spinUp` counts as time the next shot no longer waits, if it is for the same Cell. The next shot uses it up. The turret is taken as ready in the same time.
- A raised back intake lifts the Flower arm, as a Pivot up does.

## Not matched

- A Flower pickup stops its own intake, and starts after the whole shot before it.
- Force park goes to one position. The robot file picks its points from where the robot is.
