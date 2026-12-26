import { DEFAULT_ROBOT } from "../src/field/robot";

// Most tests are about shots and branches on a HIVE that always takes the same number of balls. firstTip.test.ts has the real first tip.
DEFAULT_ROBOT.firstTipThreshold = DEFAULT_ROBOT.tipThreshold;
