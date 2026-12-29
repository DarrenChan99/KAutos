import { insertStep, newProject, newStep } from "../src/model/project";
import type { Pose } from "../src/model/types";
import { flowerPoses } from "../src/sim/build";

const pushedTo = (intakePose: Pose, follower?: "followPath"): Pose => {
  const p = newProject("Flower"), s = newStep(p, "flower");
  if (s.kind !== "flower") throw new Error("not a flower");
  s.params = { flower: 2, intakeTimeMs: 800, flowerSideOnly: true, intakePose, ...(follower && { follower }) };
  return flowerPoses(insertStep(p, null, null, 0, s), s)[1];
};

describe("pushing into a flower", () => {
  it("goes toward it, whether the robot faces it or has its back to it", () => {
    for (const deg of [0, 180]) expect(pushedTo({ x: 532, y: 2392, deg }, "followPath").x).toBeLessThan(450);
  });
  it("always backs in with FullFlowerAction", () => {
    expect(pushedTo({ x: 532, y: 2392, deg: 180 }).x).toBeCloseTo(832);
  });
});
