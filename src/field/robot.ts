export interface RobotParams {
  length: number; width: number; stowedLength: number; height: number;
  mouthOffset: number; mouthWidth: number; captureReach: number;
  capacity: number; vMax: number; aMax: number; omegaMax: number; lookahead: number;
  servoMs: number; pivotMs: number; shotGateMs: number; shotFeedMs: number;
  hiveLookMs: number; hiveDownMs: number; hiveLookMaxMm: number; tipThreshold: number;
  firstTipThreshold: number; // Cell A starts with 3 NECTAR in it, so its first tip takes fewer balls
}


export const DEFAULT_ROBOT: RobotParams = {
  length: 504, width: 337, stowedLength: 457, height: 457,
  mouthOffset: 212, mouthWidth: 300, captureReach: 60,
  capacity: 4, vMax: 2100, aMax: 4500, omegaMax: 9.53, lookahead: 150,
  servoMs: 300, pivotMs: 400, shotGateMs: 800, shotFeedMs: 1200,
  hiveLookMs: 300, hiveDownMs: 1000, hiveLookMaxMm: 1350, tipThreshold: 8, firstTipThreshold: 3,
};
