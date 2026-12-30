import { insertStep, newProject, newStep } from "../../src/model/project";
import type { NamedPose, Project, StepKind, Waypoint } from "../../src/model/types";

/** The robot's AdaptiveBranchingSoloAuto (b7374007): its chart, paths and spots. Not its timing, which KAutos can't say yet. */
const SPOTS: Record<string, [x: number, y: number, deg: number]> = {
  GARDEN: [240, 3378, 0], GARDEN_SHOOT: [887, 3417.5, 180], B_FROM_GARDEN: [1202.3, 432.6, -90], FLOWER_1: [1136, 604, -80], BEFORE_FLOWER_1: [1127, 653, -80],
  B_FACING_FLOWER_1: [1145, 551, -80], FLOWER_2: [532, 2392, 180], BEFORE_FLOWER_2: [482, 2492, 180], FLOWER_2_BACK_OUT: [500, 2400, 180],
  A_FROM_FLOWER_2: [787, 3300, 180], A_FROM_BALLS: [787, 3300, -90], HIVE_CLEAR: [809, 1037, -90], BESIDE_BALLS: [690, 2060, -90], BALLS: [203.2, 1955.8, -90],
  PUSH_START: [215, 1800, -85], PUSH_BACK_OUT: [450, 1800, -10], PAST_START: [910, 1900, -90], PAST_END: [910, 1000, -90],
  SIDEWAYS_1: [771.5, 1895.3, 90], SIDEWAYS_2: [208.8, 1977, 90], SIDEWAYS_3: [208.8, 1429.6, 90], A_AFTER_SIDEWAYS: [660.9, 3184.9, 76],
};

export function adaptive(): Project {
  let p = newProject("AdaptiveRebuilt");
  p.poses.push(...Object.entries(SPOTS).map(([name, [x, y, deg]]): NamedPose => ({ name, x, y, deg })));
  type At = [owner: string | null, side: "a" | "b" | null];
  const add = (at: At, kind: StepKind, name: string, params: object): string => {
    const s = newStep(p, kind);
    Object.assign(s, { name, params: { ...s.params, ...params } });
    p = insertStep(p, at[0], at[1], 999, s);
    return s.id;
  };
  const point = (name: string): Waypoint => { const [x, y, deg] = SPOTS[name]!; return { x, y, deg, pose: name }; };
  const go = (at: At, name: string, ...spots: string[]) => add(at, "drive", name, { follower: "followPath", waypoints: spots.map(point), timeoutMs: 5000 });
  const shoot = (at: At, name: string, target: "A" | "B", shootTimeMs = 1000) => add(at, "shoot", name, { target, shootTimeMs });
  const flower = (at: At, name: string, n: 1 | 2, via: string) => {
    const [x, y, deg] = SPOTS[`FLOWER_${n}`]!;
    add(at, "flower", name, { flower: n, follower: "followPath", intakePose: { x, y, deg }, via: point(via) && { x: SPOTS[via]![0], y: SPOTS[via]![1], deg: SPOTS[via]![2] }, intakeTimeMs: 800 });
  };
  /** Looks at a Cell and goes one of two ways: `up` when it is the one that is up. */
  const decide = (at: At, n: string, cell: "A" | "B", up: string, down: string): { up: At; down: At } => {
    add(at, "look", `look${n}`, { cell, timeoutMs: 1000 });
    const id = add(at, "pickByHive", `decide${n}`, { cell, aName: up, bName: down });
    return { up: [id, "a"], down: [id, "b"] };
  };
  /** Looks whether shot 4 tipped, gets the alliance balls, and shoots at the Cell that is up. The look comes first: from the balls it can't see. */
  const last = (at: At, n: string, cell: "A" | "B", ...toBalls: string[]) => {
    add(at, "look", `look${n}`, { cell, timeoutMs: 1000 });
    go(at, `goToBalls${n}`, ...toBalls, "BESIDE_BALLS", "BALLS", "PUSH_START");
    const id = add(at, "pickByHive", `decide${n}`, { cell, aName: `shot5${cell}${n}`, bName: `shot5${cell === "A" ? "B" : "A"}${n}` });
    for (const side of ["a", "b"] as const) fifth([id, side], `${n}${side}`, (side === "a") === (cell === "A") ? "A" : "B");
  };
  const fifth = (at: At, n: string, cell: "A" | "B") => {
    go(at, `goToShot5${n}`, ...(cell === "A" ? ["PUSH_BACK_OUT", "BESIDE_BALLS", "A_FROM_BALLS"] : ["PUSH_BACK_OUT", "PAST_START", "PAST_END", "B_FACING_FLOWER_1"]));
    shoot(at, `shot5${n}`, cell);
  };

  const main: At = [null, null];
  shoot(main, "shot1", "A", 650);
  go(main, "goToGarden", "GARDEN");
  go(main, "goToGardenShoot", "GARDEN_SHOOT");
  const two = decide(main, "Shot2", "A", "shot2AtA", "shot2AtB");

  shoot(two.up, "shot2A", "A", 650);
  flower(two.up, "flower2A", 2, "BEFORE_FLOWER_2");
  const three = decide(two.up, "Shot3", "A", "shot3AtA", "shot3AtB");
  go(three.up, "goToShot3A", "FLOWER_2_BACK_OUT", "A_FROM_FLOWER_2");
  shoot(three.up, "shot3A", "A");
  go(three.up, "goAroundHive", "HIVE_CLEAR");
  flower(three.up, "flower1A", 1, "BEFORE_FLOWER_1");
  const four = decide(three.up, "Shot4", "B", "shot4AtBFirstLoad", "shot4AtA");
  shoot(four.up, "shot4BFirst", "B");
  go(four.up, "goToBallsFirst", "FLOWER_1", "HIVE_CLEAR", "BESIDE_BALLS", "BALLS", "PUSH_START");
  fifth(four.up, "First", "B");
  go(four.down, "goToShot4A", "FLOWER_1", "HIVE_CLEAR", "A_FROM_BALLS");
  shoot(four.down, "shot4A", "A");
  last(four.down, "AfterA", "A");
  go(three.down, "goToShot3B", "FLOWER_2_BACK_OUT", "BESIDE_BALLS", "HIVE_CLEAR", "B_FACING_FLOWER_1");
  shoot(three.down, "shot3B", "B");
  flower(three.down, "flower1B", 1, "BEFORE_FLOWER_1");
  shoot(three.down, "shot4B", "B", 1200);
  last(three.down, "AfterB", "B", "FLOWER_1", "HIVE_CLEAR");

  add(two.down, "drive", "goToShot2B", { follower: "followPath", timeoutMs: 5000, waypoints: [{ ...point("B_FROM_GARDEN"), curve: "bezier", bends: [{ x: 215.7, y: 1803.4 }] }] });
  shoot(two.down, "shot2B", "B", 650);
  flower(two.down, "flower1C", 1, "BEFORE_FLOWER_1");
  shoot(two.down, "shot3C", "B", 1200);
  go(two.down, "goToFlower2C", "FLOWER_1", "HIVE_CLEAR", "BESIDE_BALLS");
  flower(two.down, "flower2C", 2, "BEFORE_FLOWER_2");
  const tips = decide(two.down, "Shot4AfterB", "A", "shot4AtAAfterTwoTips", "shot4AtB");
  go(tips.up, "goToShot4C", "FLOWER_2_BACK_OUT", "A_FROM_FLOWER_2");
  shoot(tips.up, "shot4C", "A");
  go(tips.up, "goToBallsSideways", "SIDEWAYS_1", "SIDEWAYS_2", "SIDEWAYS_3");
  go(tips.up, "goToShot5C", "A_AFTER_SIDEWAYS");
  shoot(tips.up, "shot5C", "A");
  go(tips.down, "goToShot4D", "FLOWER_2_BACK_OUT", "BESIDE_BALLS", "HIVE_CLEAR", "B_FACING_FLOWER_1");
  shoot(tips.down, "shot4D", "B");
  last(tips.down, "AfterD", "B", "HIVE_CLEAR");
  return p;
}
