// Fixed text of the exported OpMode. Imports and fields follow handoff §7; initializeRobot, the loops, initLoop() and
// stopEverythingButDrive() are the code of the real TwoTipSoloAuto.java with the set renamed to `auto` and the KLog tag
// set to the class name (strategy-specific comments dropped).

/**
 * lowerCamel names the OpMode declares or inherits (fields, runOpMode locals, KOpMode members). Step names must avoid
 * them; a test checks every declaration in the template is listed here.
 */
export const TEMPLATE_IDENTIFIERS = [
  "auto", "driveTrain", "shooter", "intake", "stopper", "turret", "flowerMech", "turretAutoAlign", "ballVision", "shooterRun",
  "ballDetector", "imuModule", "delayBeforeStart", "forcePark", "setAutoDelayAction", "matchTimer", "forceParking",
  "loopTimer", "loopMs", "timeToPark", "follower",
  "opModeUtilities", "odoExecutorService", "telemetry", "hardwareMap", "gamepad1", "gamepad2", "allianceColor",
];
/** UPPER_SNAKE fields of the template; pose names must avoid them (the system poses are emitted from the project). */
export const TEMPLATE_CONSTANTS = ["AUTO_LENGTH_MS", "USE_LIMELIGHT", "FORCE_PARK_MS_LEFT", "ROBOT_START_POS", "PARK_POSITION"];

const IMPORTS_BEFORE_PICK_BY_SIDE = `package org.firstinspires.ftc.teamcode.kalipsorobotics.biobuzz;

import com.acmerobotics.dashboard.config.Config;
import com.qualcomm.robotcore.eventloop.opmode.Autonomous;
import com.qualcomm.robotcore.util.ElapsedTime;

import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.actionUtilities.KActionSet;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.actionUtilities.KServoAutoAction;
`;
const PICK_BY_SIDE_IMPORT = "import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.actionUtilities.PickBySideAction;\n";
const IMPORTS_AFTER_PICK_BY_SIDE = `import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.actionUtilities.SetAutoDelayAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.actionUtilities.WaitAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.autoActionsPath.PickByHiveAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.cameraVision.CheckHiveStateAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.drivetrain.MoveStraightPIDAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.intake.FullFlowerAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.decode.configs.ModuleConfig;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.intake.IntakeConfig;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.intake.IntakeFullAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.intake.IntakeModuleLower;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.intake.IntakeModuleRaise;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.intake.IntakeStop;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.shooter.ShootAllAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.shooter.ShooterRun;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.turret.TurretAutoAlign;
import org.firstinspires.ftc.teamcode.kalipsorobotics.configs.FieldConfig;
import org.firstinspires.ftc.teamcode.kalipsorobotics.math.Position;
import org.firstinspires.ftc.teamcode.kalipsorobotics.modules.DriveTrain;
import org.firstinspires.ftc.teamcode.kalipsorobotics.modules.IMUModule;
import org.firstinspires.ftc.teamcode.kalipsorobotics.modules.Stopper;
import org.firstinspires.ftc.teamcode.kalipsorobotics.modules.Turret;
import org.firstinspires.ftc.teamcode.kalipsorobotics.modules.intake.FlowerMech;
import org.firstinspires.ftc.teamcode.kalipsorobotics.decode.configs.ShooterConfig;
import org.firstinspires.ftc.teamcode.kalipsorobotics.modules.intake.Intake;
import org.firstinspires.ftc.teamcode.kalipsorobotics.modules.intake.IntakeSide;
import org.firstinspires.ftc.teamcode.kalipsorobotics.modules.shooter.Shooter;
import org.firstinspires.ftc.teamcode.kalipsorobotics.modules.shooter.ShooterRunMode;
import org.firstinspires.ftc.teamcode.kalipsorobotics.navigation.archive.AdaptivePurePursuitAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.navigation.IPurePursuitAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.navigation.PurePursuitAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.utilities.KLog;
import org.firstinspires.ftc.teamcode.kalipsorobotics.utilities.KOpMode;
import org.firstinspires.ftc.teamcode.kalipsorobotics.utilities.OpModeUtilities;
import org.firstinspires.ftc.teamcode.kalipsorobotics.utilities.SharedData;
import org.firstinspires.ftc.teamcode.kalipsorobotics.vision.BallVision;
import org.firstinspires.ftc.teamcode.kalipsorobotics.vision.apriltag.AllianceColor;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.cameraVision.HiveStateDetectionAction.Cell;
`;

const FOLLOW_PATH_IMPORTS = `import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.intake.FlowerMoveAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.pursuit.FollowPathAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.pursuit.KalipsoFollower;
import org.firstinspires.ftc.teamcode.kalipsorobotics.pursuit.drive.Follower;
`;

/** For a path with curves. */
export const CURVE_IMPORTS = `import org.firstinspires.ftc.teamcode.kalipsorobotics.pursuit.DriveConstants;
import org.firstinspires.ftc.teamcode.kalipsorobotics.pursuit.KalipsoFrame;
import org.firstinspires.ftc.teamcode.kalipsorobotics.pursuit.path.Heading;
import org.firstinspires.ftc.teamcode.kalipsorobotics.pursuit.path.Path;
`;

export const imports = (pickBySide: boolean, followPath = false, curves = false): string =>
  IMPORTS_BEFORE_PICK_BY_SIDE + (pickBySide ? PICK_BY_SIDE_IMPORT : "") + IMPORTS_AFTER_PICK_BY_SIDE + (followPath ? FOLLOW_PATH_IMPORTS : "") + (curves ? CURVE_IMPORTS : "");

/** Classes the Java uses by their short names, so none of them can be the name of its own class. */
export const TEMPLATE_CLASSES = ["Math", ...[...imports(true, true, true).matchAll(/\.(\w+);$/gm)].map(m => m[1]!)];

/** Class header through the static fields; `poseFields` are the indented `Position` lines. */
export const classHead = (name: string, forceParkMsLeft: string, poseFields: string, followPath = false): string => `
@Config
@Autonomous(name = "${name}", group = "Auto")
public class ${name} extends KOpMode {
    KActionSet auto;
    public DriveTrain driveTrain;${followPath ? "\n    Follower follower; // follows the paths, every FollowPathAction shares it" : ""}
    Shooter shooter; Intake intake; Stopper stopper; Turret turret; FlowerMech flowerMech;
    TurretAutoAlign turretAutoAlign; BallVision ballVision;
    ShooterRun shooterRun; // shared by every shot
    final BallVision.Detector ballDetector = BallVision.Detector.TFLITE; // or COLOR_BLOB (tune its HSV first)

    final double AUTO_LENGTH_MS = 30000;
    static final boolean USE_LIMELIGHT = true;
    final double FORCE_PARK_MS_LEFT = ${forceParkMsLeft};

${poseFields}
`;

export const initMethods = (alliance: "RED" | "BLUE", followPath = false): string => `
    @Override
    protected void initializeRobotConfig() {
        super.initializeRobotConfig();
        this.allianceColor = AllianceColor.${alliance};
        SharedData.setAllianceColor(allianceColor);
    }

    @Override
    protected void initializeRobot() {
        super.initializeRobot();
        DriveTrain.setInstanceNull();
        driveTrain = DriveTrain.getInstance(opModeUtilities);
${followPath ? "        follower = KalipsoFollower.create(hardwareMap);\n" : ""}        IMUModule imuModule = IMUModule.getInstance(opModeUtilities);
        sleep(1000);
        OpModeUtilities.startOdometry(opModeUtilities, odoExecutorService, driveTrain, imuModule, ROBOT_START_POS);
        auto = new KActionSet();
        auto.setName("auto");
        intake = new Intake(opModeUtilities);
        flowerMech = intake.getFlower();
        shooter = new Shooter(opModeUtilities);
        stopper = new Stopper(opModeUtilities);
        Turret.setInstanceNull();
        turret = Turret.getInstance(opModeUtilities);
        turretAutoAlign = new TurretAutoAlign(opModeUtilities, turret); // follows SharedData.getTargetPoint() (Cell on the robot's end); each ShooterRun names its own Cell
        // Statics outlive an OpMode: never start with the last match's up Cell. Nothing has been shot yet, so A is up.
        SharedData.resetHiveState(Cell.A);
        if (USE_LIMELIGHT) startAprilTagDetection(turret);

        flowerMech.getServo().setPosition(FlowerMech.UP_POS);
        SharedData.resetBallInformation();
        ballVision = BallVision.start(hardwareMap, ballDetector, false);
    }
`;

/** Start of runOpMode through shooterRun (handoff §7 lines 376–380). */
export const runOpModeHead = (startDelayMs: string): string => `
    @Override
    public void runOpMode() throws InterruptedException {
        initializeRobot();

        WaitAction delayBeforeStart = new WaitAction(${startDelayMs});   // set from SetAutoDelayAction below
        delayBeforeStart.setName("delayBeforeStart");
        auto.addAction(delayBeforeStart);

        shooterRun = new ShooterRun(opModeUtilities, shooter, ShooterConfig.TARGET_POINT_1, ROBOT_START_POS.toPoint());
        shooterRun.setShooterRunMode(ShooterRunMode.STOP);
        shooterRun.setName("shooterRun");
        shooterRun.setDependentActions(delayBeforeStart);
        auto.addAction(shooterRun);
`;

/** forcePark, the init loop and the main loop; the driver's delay defaults to the project's. */
export const runOpModeTail = (name: string, startDelayMs: string): string => `
        // FORCE PARK: with FORCE_PARK_MS_LEFT left in the match, drop everything and park
        IPurePursuitAction forcePark = new AdaptivePurePursuitAction(driveTrain);
        forcePark.setMaxTimeOutMS(3000); // give up if blocked, so the robot never keeps pushing
        forcePark.setName("forcePark");
        forcePark.addPosition(PARK_POSITION);

        // Pick the start delay. Plan the paths meanwhile: if START is pressed here, a path left unplanned
        // gets planned during the match, and the robot sits still until it is done.
        SetAutoDelayAction setAutoDelayAction = new SetAutoDelayAction(opModeUtilities, gamepad1${startDelayMs === "0" ? "" : `, ${startDelayMs}`});
        setAutoDelayAction.setName("setAutoDelayAction");
        while (!setAutoDelayAction.getIsDone() && opModeInInit()) {
            AdaptivePurePursuitAction.runPrecomputeStepForAll();
            // Added before setAutoDelayAction, which sends the telemetry.
            telemetry.addLine(AdaptivePurePursuitAction.precomputeStatus());
            addGoalStateTelemetry(); // test the goal-state tracking before the match starts
            addOdometryTelemetry();
            setAutoDelayAction.updateCheckDone();
            initLoop();
        }
        delayBeforeStart.setWaitTimeMS(setAutoDelayAction.getTimeMS());

        waitForStartPrecomputingPaths();
        ElapsedTime matchTimer = new ElapsedTime();   // starts when the match starts
        boolean forceParking = false;
        ElapsedTime loopTimer = new ElapsedTime();

        while (opModeIsActive()) {
            opModeUtilities.clearBulkCache();
            // Same tag as TeleOpRed so the two loop times compare directly; odoBad = invalid OctoQuad reads so far.
            double loopMs = loopTimer.milliseconds();
            loopTimer.reset();
            KLog.d("Loop_Speed", () -> (int) loopMs + "ms odoBad=" + SharedData.getUnhealthyCounter());
            intake.update();
            turretAutoAlign.updateCheckDone(); // the turret only moves while its action is updated

            boolean timeToPark = matchTimer.milliseconds() >= AUTO_LENGTH_MS - FORCE_PARK_MS_LEFT;
            if (timeToPark && !forceParking) {
                forceParking = true;
                stopEverythingButDrive();   // the auto actions are not updated any more, so nothing turns them back on
                KLog.d("${name}", "force park at " + matchTimer.milliseconds() + " ms");
            }

            if (forceParking) {
                forcePark.updateCheckDone();   // the auto actions are not updated any more
            } else {
                auto.updateCheckDone();
            }
            KLog.d("Odometry", () -> "Position: " + SharedData.getOdometryWheelIMUPosition());
            addGoalStateTelemetry(); // up Cell changes also log as Vision_Limelight event=goalState
            telemetry.update();
        }
        shooter.stop();
        ballVision.close();
        cleanupRobot();
    }
`;

/** FullFlowerAction's steps, with a FollowPathAction to get there. The same as in AdaptiveBranchingSoloAuto. */
export const FLOWER_PICKUP = `    /** Drives through a point to a Flower with the intake on, pushes in, and lowers the arm. */
    private KActionSet newFlowerPickup(Position before, Position spot, double intakeMs, boolean flowerSideOnly, MoveStraightPIDAction pushIn) {
        KActionSet flowerPickup = new KActionSet();

        IntakeFullAction intakeFlower = flowerSideOnly
                ? new IntakeFullAction(stopper, intake.getModule(ModuleConfig.FLOWER_SIDE), 1_000_000, IntakeConfig.intakePower)
                : new IntakeFullAction(stopper, intake, 1_000_000, IntakeConfig.intakePower);
        intakeFlower.setName("intakeFlower");
        flowerPickup.addAction(intakeFlower);

        FollowPathAction goToFlower = new FollowPathAction(follower).setTimeoutMs(5000);
        goToFlower.addPoint(before.getX(), before.getY(), Math.toDegrees(before.getTheta()));
        goToFlower.addPoint(spot.getX(), spot.getY(), Math.toDegrees(spot.getTheta()));
        goToFlower.setName("goToFlower");
        flowerPickup.addAction(goToFlower);

        pushIn.setName("pushIn");
        pushIn.setDependentActions(goToFlower);
        flowerPickup.addAction(pushIn);

        WaitAction waitForBalls = new WaitAction(intakeMs);
        waitForBalls.setName("waitForBalls");
        waitForBalls.setDependentActions(pushIn);
        flowerPickup.addAction(waitForBalls);

        IntakeStop stopIntake = new IntakeStop(intakeFlower);
        stopIntake.setName("stopIntake");
        stopIntake.setDependentActions(waitForBalls);
        flowerPickup.addAction(stopIntake);

        // Down, up a little, and down again: shakes the balls loose.
        FlowerMoveAction lowerFlower = new FlowerMoveAction(intake, 1000, FlowerMech.DOWN_POS);
        lowerFlower.setName("lowerFlower");
        flowerPickup.addAction(lowerFlower);
        FlowerMoveAction hoverFlower = new FlowerMoveAction(intake, 0, FlowerMech.HOVER_POS);
        hoverFlower.setName("hoverFlower");
        hoverFlower.setDependentActions(lowerFlower);
        flowerPickup.addAction(hoverFlower);
        FlowerMoveAction lowerFlowerAgain = new FlowerMoveAction(intake, 0, FlowerMech.DOWN_POS);
        lowerFlowerAgain.setName("lowerFlowerAgain");
        lowerFlowerAgain.setDependentActions(hoverFlower);
        flowerPickup.addAction(lowerFlowerAgain);
        return flowerPickup;
    }

    /** Backs into the Flower. Once it is done the robot is parked there and the balls are still coming in. */
    private MoveStraightPIDAction newFlowerPushIn() {
        MoveStraightPIDAction pushIn = new MoveStraightPIDAction(driveTrain, -FullFlowerAction.PUSH_IN_MM);
        pushIn.setTimeoutMS(1000);
        pushIn.setFinishOnPass(true); // going too deep is fine: driving back would pull the robot out
        return pushIn;
    }`;

/** For a robot with the arm on the front, which faces the Flower. */
export const FLOWER_PUSH_FORWARD = `    /** Drives forward into the Flower: the arm is on the front. */
    private MoveStraightPIDAction newFlowerPushInForward() {
        MoveStraightPIDAction pushIn = new MoveStraightPIDAction(driveTrain, FullFlowerAction.PUSH_IN_MM);
        pushIn.setTimeoutMS(1000);
        pushIn.setFinishOnPass(true); // going too deep is fine: driving back would pull the robot out
        return pushIn;
    }`;

export const classTail = (name: string): string => `
    /** Aim the turret at the target from the start pose during init, so the first shot doesn't wait on the turret. */
    @Override
    protected void initLoop() {
        turretAutoAlign.updateCheckDone();
    }

    /** Shooter, intake and turret off: parking only needs the drivetrain. */
    private void stopEverythingButDrive() {
        shooter.stop();
        intake.stop();
        turretAutoAlign.stop();
        SharedData.stopHiveLook(); // a wait cut off by the park must not leave vision reading "no tags" as "down"
        KLog.d("${name}", "stopped shooter, intake and turret before parking");
    }
}
`;
