import { insertStep, newProject, newStep } from "../../src/model/project";
import type { After, NamedPose, Project, StepKind, Waypoint } from "../../src/model/types";

/**
 * The robot's AdaptiveBranchingSoloAuto (78612a0e): its chart, paths, spots and timing. What is still different: it looks before it gets the alliance
 * balls but chooses after, a Flower's intake stops with the pickup, its arm goes down 1000 ms into the drive there, and it parks along fixed points.
 */
const SPOTS: Record<string, [x: number, y: number, deg: number]> = {
  GARDEN: [200, 3378, 0], GARDEN_SHOOT: [887, 3417.5, 0], B_FROM_GARDEN: [1202.3, 432.6, -90], FLOWER_1: [1136, 604, -80], BEFORE_FLOWER_1: [1127, 653, -80],
  B_FACING_FLOWER_1: [1145, 551, -80], IN_FLOWER_1: [1185, 365, -90], FLOWER_2: [532, 2392, 180], BEFORE_FLOWER_2: [482, 2492, 180], FLOWER_2_BACK_OUT: [500, 2400, 180],
  A_FROM_FLOWER_2: [787, 3300, 180], A_FROM_BALLS: [787, 3300, -90], HIVE_CLEAR: [809, 1037, -90], BESIDE_BALLS: [690, 2060, -90], BALLS: [203.2, 1955.8, -90],
  PUSH_START: [215, 1800, -85], PUSH_END: [400, 1540, -10], PUSH_BACK_OUT: [450, 1800, -10], PAST_START: [910, 1900, -90], PAST_END: [910, 1000, -90],
  SIDEWAYS_1: [771.5, 1895.3, 90], SIDEWAYS_2: [208.8, 1977, 90], SIDEWAYS_3: [208.8, 1429.6, 90], A_AFTER_SIDEWAYS: [660.9, 3184.9, 76],
  BEFORE_PARK: [910, 430, -90], PARK: [200, 500, -90],
};

export function adaptive(): Project {
  let p = newProject("AdaptiveRebuilt");
  p.poses.push(...Object.entries(SPOTS).map(([name, [x, y, deg]]): NamedPose => ({ name, x, y, deg })));
  type At = [owner: string | null, side: "a" | "b" | null];
  const add = (at: At, kind: StepKind, name: string, params: object, after?: string[] | "with"): string => {
    const s = newStep(p, kind), when: After = after === "with" ? { mode: "withPrev" } : after ? { mode: "custom", ids: after } : { mode: "prev" };
    Object.assign(s, { name, params: { ...s.params, ...params }, after: when });
    p = insertStep(p, at[0], at[1], 999, s);
    return s.id;
  };
  const pose = (name: string) => { const [x, y, deg] = SPOTS[name]!; return { x, y, deg }; };
  const point = (name: string): Waypoint => ({ ...pose(name), pose: name });
  const go = (at: At, name: string, spots: (string | Waypoint)[], more: object = {}, after?: string[]) =>
    add(at, "drive", name, { follower: "followPath", waypoints: spots.map(s => typeof s === "string" ? point(s) : s), timeoutMs: 5000, ...more }, after);
  const shoot = (at: At, name: string, target: "A" | "B", shootTimeMs = 1000, raise: "both" | "back" = "both", after?: string[], more: object = {}) => add(at, "shoot", name, { target, shootTimeMs, raise, ...more }, after);
  const spin = (at: At, shot: string, cell: "A" | "B", spot: string, after: string[] | "with") => add(at, "spinUp", `spinUp${shot}`, { cell, pose: pose(spot) }, after);
  /** Drives to a shot, with the shooter getting ready and the arm going up on the way. */
  const goShoot = (at: At, n: string, cell: "A" | "B", path: (string | Waypoint)[], spot: string, raise: "both" | "back" = "both", after?: string[]) => {
    const drive = go(at, `goToShot${n}`, path, {}, after);
    spin(at, `${n}OnTheWay`, cell, spot, "with");
    add(at, "arm", `liftFor${n}`, { pos: "UP", waitBeforeMs: 1000 }, "with");
    return shoot(at, `shot${n}`, cell, 1000, raise, [drive]);
  };
  const flower = (at: At, name: string, n: 1 | 2, intakeTimeMs: number, after?: string[]) =>
    add(at, "flower", name, { flower: n, follower: "followPath", intakePose: pose(`FLOWER_${n}`), via: pose(`BEFORE_FLOWER_${n}`), intakeTimeMs }, after);
  /** Looks at a Cell and goes one of two ways: `up` when it is the one that is up. */
  const decide = (at: At, n: string, cell: "A" | "B", up: string, down: string): { up: At; down: At } => {
    add(at, "look", `look${n}`, { cell, timeoutMs: 1000 });
    const id = add(at, "pickByHive", `decide${n}`, { cell, aName: up, bName: down });
    return { up: [id, "a"], down: [id, "b"] };
  };
  /** The alliance balls: through them, push that robot a bit, stay, and leave with both intakes still on. `after`: the shot or the look before it. */
  const balls = (at: At, n: string, path: string[], after: string, afterShot: boolean, sideways = false): string => {
    let drive = go(at, `goToBalls${n}`, sideways ? path : [...path, "BESIDE_BALLS", "BALLS", "PUSH_START"], { ...(sideways && { timeoutMs: 5500 }), ...(afterShot && { afterFeed: true }) }, [after]);
    if (!sideways) drive = go(at, `pushRobot${n}`, ["PUSH_END"], { timeoutMs: 1500 });
    const stay = add(at, "wait", `stay${n}`, { ms: 500 }, [drive]), keep = add(at, "wait", `keepIntaking${n}`, { ms: 1000 });
    add(at, "intake", `intakeBalls${n}`, { side: "both", stopAfter: keep }, [after]);
    add(at, "arm", `liftForBalls${n}`, { pos: "UP", waitBeforeMs: 1000 }, [after]);
    return stay;
  };
  const park = (at: At, n: string, shot: string, path: (string | Waypoint)[]) => go(at, `goToPark${n}`, path, { afterFeed: true }, [shot]);
  const fifth = (at: At, n: string, cell: "A" | "B", after?: string[]) => {
    const shot = goShoot(at, `5${n}`, cell, cell === "A" ? ["PUSH_BACK_OUT", "BESIDE_BALLS", "A_FROM_BALLS"] : ["PUSH_BACK_OUT", "PAST_START", "PAST_END", "B_FACING_FLOWER_1"], cell === "A" ? "A_FROM_BALLS" : "B_FACING_FLOWER_1", "both", after);
    park(at, n, shot, [...(cell === "A" ? ["PAST_START", "PAST_END"] : []), "BEFORE_PARK", "PARK"]);
  };
  /** Looks whether shot 4 tipped, gets the alliance balls, and shoots at the Cell that is up. The look comes first: from the balls it can't see. */
  const last = (at: At, n: string, cell: "A" | "B", shot: string, path: string[]) => {
    const wait = add(at, "wait", `waitForTip${n}`, { ms: 500 }, [shot]), look = add(at, "look", `look${n}`, { cell, timeoutMs: 1000 }, [wait]);
    spin(at, `5${n}Guess`, cell === "A" ? "B" : "A", cell === "A" ? "B_FACING_FLOWER_1" : "A_FROM_BALLS", [shot]);
    const stay = balls(at, n, path, look, false);
    const id = add(at, "pickByHive", `decide${n}`, { cell, aName: `shot5${cell}${n}`, bName: `shot5${cell === "A" ? "B" : "A"}${n}` }, [stay]);
    for (const side of ["a", "b"] as const) fifth([id, side], `${n}${side}`, (side === "a") === (cell === "A") ? "A" : "B");
  };

  const main: At = [null, null];
  const shot1 = shoot(main, "shot1", "A", 650, "both", undefined, { readyTimeoutMs: 2500 });
  spin(main, "2Guess", "B", "B_FROM_GARDEN", [shot1]);
  go(main, "goToGarden", ["GARDEN"], { speed: 0.3, timeoutMs: 1800, afterFeed: true }, [shot1]);
  const out = go(main, "goToGardenShoot", ["GARDEN_SHOOT"], { timeoutMs: 1500 });
  add(main, "intake", "intakeGarden", { side: "back", stopAfter: out }, [shot1]);
  add(main, "wait", "waitForGardenTip", { ms: 500 }, [out]);
  const two = decide(main, "Shot2", "A", "shot2AtA", "shot2AtB");

  const shot2A = shoot(two.up, "shot2A", "A", 650);
  spin(two.up, "3Guess", "B", "B_FACING_FLOWER_1", [shot2A]);
  flower(two.up, "flower2A", 2, 300, [shot2A]);
  const three = decide(two.up, "Shot3", "A", "shot3AtA", "shot3AtB");
  const shot3A = goShoot(three.up, "3A", "A", ["FLOWER_2_BACK_OUT", "A_FROM_FLOWER_2"], "A_FROM_FLOWER_2");
  spin(three.up, "4Guess", "B", "FLOWER_1", [shot3A]);
  const around = go(three.up, "goAroundHive", ["HIVE_CLEAR"], { afterFeed: true }, [shot3A]);
  flower(three.up, "flower1A", 1, 800, [around]);
  const four = decide(three.up, "Shot4", "B", "shot4AtBFirstLoad", "shot4AtA");
  const first = shoot(four.up, "shot4BFirst", "B", 1000, "back");
  const stayed = balls(four.up, "First", ["FLOWER_1", "HIVE_CLEAR"], first, true);
  fifth(four.up, "First", "B", [stayed]);
  last(four.down, "AfterA", "A", goShoot(four.down, "4A", "A", ["FLOWER_1", "HIVE_CLEAR", "A_FROM_BALLS"], "A_FROM_BALLS"), []);
  const shot3B = goShoot(three.down, "3B", "B", ["FLOWER_2_BACK_OUT", "BESIDE_BALLS", "HIVE_CLEAR", "B_FACING_FLOWER_1"], "B_FACING_FLOWER_1", "back");
  spin(three.down, "4B", "B", "IN_FLOWER_1", [shot3B]);
  const in1B = flower(three.down, "flower1B", 1, 300, [shot3B]);
  last(three.down, "AfterB", "B", shoot(three.down, "shot4B", "B", 1200, "back", [in1B]), ["FLOWER_1", "HIVE_CLEAR"]);

  const toB = go(two.down, "goToShot2B", [{ ...point("B_FROM_GARDEN"), curve: "bezier", bends: [{ x: 215.7, y: 1803.4 }] }]);
  spin(two.down, "2OnTheWay", "B", "B_FROM_GARDEN", "with");
  add(two.down, "arm", "lowerArm", { pos: "DOWN", waitBeforeMs: 1000 }, "with");
  const shot2B = shoot(two.down, "shot2B", "B", 650, "back", [toB]);
  spin(two.down, "3C", "B", "IN_FLOWER_1", [shot2B]);
  const in1C = flower(two.down, "flower1C", 1, 300, [shot2B]);
  const shot3C = shoot(two.down, "shot3C", "B", 1200, "back", [in1C]);
  spin(two.down, "4Guess2", "A", "A_FROM_FLOWER_2", [shot3C]);
  const toFlower2 = go(two.down, "goToFlower2C", ["FLOWER_1", "HIVE_CLEAR", "BESIDE_BALLS"], { afterFeed: true }, [shot3C]);
  flower(two.down, "flower2C", 2, 300, [toFlower2]);
  const tips = decide(two.down, "Shot4AfterB", "A", "shot4AtAAfterTwoTips", "shot4AtB");
  const shot4C = goShoot(tips.up, "4C", "A", ["FLOWER_2_BACK_OUT", "A_FROM_FLOWER_2"], "A_FROM_FLOWER_2");
  spin(tips.up, "5C", "A", "A_AFTER_SIDEWAYS", [shot4C]);
  const stayC = balls(tips.up, "Sideways", ["SIDEWAYS_1", "SIDEWAYS_2", "SIDEWAYS_3"], shot4C, true, true);
  const toFive = go(tips.up, "goToShot5C", [{ ...point("A_AFTER_SIDEWAYS"), heading: "tangent" }], {}, [stayC]);
  park(tips.up, "C", shoot(tips.up, "shot5C", "A", 1000, "both", [toFive]), [{ x: 334.2, y: 538.7, deg: 0, curve: "bezier", bends: [{ x: 1202.3, y: 1454.6 }], heading: "reverse" }]);
  last(tips.down, "AfterD", "B", goShoot(tips.down, "4D", "B", ["FLOWER_2_BACK_OUT", "BESIDE_BALLS", "HIVE_CLEAR", "B_FACING_FLOWER_1"], "B_FACING_FLOWER_1"), ["HIVE_CLEAR"]);
  return p;
}
