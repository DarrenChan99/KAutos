package org.firstinspires.ftc.teamcode.kalipsorobotics.biobuzz;

import com.acmerobotics.dashboard.config.Config;
import com.qualcomm.robotcore.eventloop.opmode.Autonomous;
import com.qualcomm.robotcore.util.ElapsedTime;

import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.actionUtilities.Action;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.actionUtilities.KActionSet;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.actionUtilities.KServoAutoAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.actionUtilities.SetAutoDelayAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.actionUtilities.WaitAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.autoActionsPath.PickByHiveAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.cameraVision.CheckHiveStateAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.drivetrain.MoveStraightPIDAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.intake.FullFlowerAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.configs.ModuleConfig;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.intake.IntakeConfig;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.intake.IntakeFullAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.intake.IntakeModuleLower;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.intake.IntakeModuleRaise;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.intake.IntakeStop;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.shooter.ShootAllAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.shooter.ShooterRun;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.turret.TurretAutoAlign;
import org.firstinspires.ftc.teamcode.kalipsorobotics.configs.FieldConfig;
import org.firstinspires.ftc.teamcode.kalipsorobotics.math.dataTypes.Position;
import org.firstinspires.ftc.teamcode.kalipsorobotics.modules.DriveTrain;
import org.firstinspires.ftc.teamcode.kalipsorobotics.modules.IMUModule;
import org.firstinspires.ftc.teamcode.kalipsorobotics.modules.Stopper;
import org.firstinspires.ftc.teamcode.kalipsorobotics.modules.Turret;
import org.firstinspires.ftc.teamcode.kalipsorobotics.modules.intake.FlowerMech;
import org.firstinspires.ftc.teamcode.kalipsorobotics.configs.ShooterConfig;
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

/** Made with KAutos, which can import this file again. */
@Config
@Autonomous(name = "BothSides", group = "Auto")
public class BothSides extends KOpMode {
    // ====================================================================================================
    // 1. TUNE HERE
    // Positions are x and y in mm, and the heading in degrees. ..._MS is a time in milliseconds.
    // ====================================================================================================

    static final AllianceColor ALLIANCE = AllianceColor.RED;
    static final int START_DELAY_MS = 0; // the driver can change it before the match
    static final double FORCE_PARK_MS_LEFT = 2700; // with this much time left, drop everything and park

    public static final Position ROBOT_START_POS = new Position(787, 3417.5, Math.toRadians(0));
    static final Position PARK_POSITION = new Position(309.12, 1271.89, Math.toRadians(180));
    static final Position GARDEN_POS = new Position(259.12, 3401.89, Math.toRadians(0));

    static final double DRIVE1_TIMEOUT_MS = 3100;
    static final double LOOK1_TIMEOUT_MS = 2000;
    static final Position[] DRIVE5_PATH = {new Position(500, 2900, Math.toRadians(0)), new Position(850, 2700, Math.toRadians(0))};
    static final double DRIVE5_TIMEOUT_MS = 3600; // longest when shoot2 misses 1 ball
    static final double FLOWER2_INTAKE_MS = 1000;
    static final Position[] DRIVE6_PATH = {new Position(700, 1900, Math.toRadians(0)), new Position(600, 1300, Math.toRadians(0))};
    static final double DRIVE6_TIMEOUT_MS = 3900; // longest when shoot2 misses 1 ball
    static final Position[] DRIVE2_PATH = {new Position(800, 2300, Math.toRadians(-60))};
    static final double DRIVE2_TIMEOUT_MS = 3900;
    static final Position[] DRIVE3_PATH = {new Position(1000, 1500, Math.toRadians(90)), new Position(1200, 700, Math.toRadians(90))};
    static final double DRIVE3_TIMEOUT_MS = 4400;
    static final double FLOWER1_INTAKE_MS = 1000;
    static final Position[] DRIVE4_PATH = {new Position(900, 1700, Math.toRadians(0))};
    static final double DRIVE4_TIMEOUT_MS = 4100;

    // ====================================================================================================
    // 2. THE CHART
    // What the auto does. Each branch and each group of steps has a method of its own.
    // add(set, name, action, what it waits for...)
    // ====================================================================================================

    /** The whole auto. It starts when the start delay is over. */
    private void buildAuto(Action delayBeforeStart) {
        ShootAllAction shoot1 = add(auto, "shoot1", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), delayBeforeStart);
        shoot1.setTargetPoint(ShooterConfig.targetPoint(Cell.A));

        IPurePursuitAction drive1 = add(auto, "drive1", new AdaptivePurePursuitAction(driveTrain), shoot1);
        drive1.setPlanStartPosition(ROBOT_START_POS);
        drive1.addPosition(GARDEN_POS);
        drive1.setMaxTimeOutMS(DRIVE1_TIMEOUT_MS);
        drive1.setFinalSearchRadiusMM(50);
        drive1.setFinalAngleLockingThresholdDeg(5);

        IntakeFullAction intake1 = add(auto, "intake1", new IntakeFullAction(stopper, intake.getModule(IntakeSide.BACK), 1_000_000, IntakeConfig.intakePower), shoot1);
        add(auto, "intake1Stop", new IntakeStop(intake1), drive1);

        ShootAllAction shoot2 = add(auto, "shoot2", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), drive1);
        shoot2.setTargetPoint(ShooterConfig.targetPoint(Cell.A));

        CheckHiveStateAction look1 = add(auto, "look1", CheckHiveStateAction.untilKnown(Cell.A, LOOK1_TIMEOUT_MS).setKnownEndsOnTip(false), shoot2);
        add(auto, "pickByHive1", new PickByHiveAction(Cell.A, pickByHive1Up(), pickByHive1Down()), look1);
    }

    private KActionSet pickByHive1Up() {
        KActionSet set = new KActionSet();
        set.setName("pickByHive1Up");

        IPurePursuitAction drive5 = add(set, "drive5", new AdaptivePurePursuitAction(driveTrain));
        drive5.setPlanStartPosition(new Position(284.31, 3402.63, Math.toRadians(0))); // plan start when shoot2 misses 1 ball
        for (Position point : DRIVE5_PATH) drive5.addPosition(point);
        drive5.setMaxTimeOutMS(DRIVE5_TIMEOUT_MS);
        drive5.setFinalSearchRadiusMM(50);
        drive5.setFinalAngleLockingThresholdDeg(5);

        ShootAllAction shoot5 = add(set, "shoot5", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), drive5);
        shoot5.setTargetPoint(ShooterConfig.targetPoint(Cell.A)); // auto target

        FullFlowerAction flower2 = add(set, "flower2", new FullFlowerAction(stopper, intake, FLOWER2_INTAKE_MS, IntakeConfig.intakePower, flowerMech, driveTrain, new Position(472.62, 2372.19, Math.toRadians(0)), true), shoot5);
        flower2.getGoToFlower().setPlanStartPosition(new Position(828.7, 2713.13, Math.toRadians(0))); // plan start when shoot2 misses 1 ball

        IPurePursuitAction drive6 = add(set, "drive6", new AdaptivePurePursuitAction(driveTrain), flower2);
        drive6.setPlanStartPosition(new Position(379, 2397.48, Math.toRadians(0))); // plan start when shoot2 misses 1 ball
        for (Position point : DRIVE6_PATH) drive6.addPosition(point);
        drive6.setMaxTimeOutMS(DRIVE6_TIMEOUT_MS);
        drive6.setFinalSearchRadiusMM(50);
        drive6.setFinalAngleLockingThresholdDeg(5);

        ShootAllAction shoot6 = add(set, "shoot6", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), drive6);
        shoot6.setTargetPoint(ShooterConfig.targetPoint(Cell.B)); // auto target
        return set;
    }

    private KActionSet pickByHive1Down() {
        KActionSet set = new KActionSet();
        set.setName("pickByHive1Down");

        IPurePursuitAction drive2 = add(set, "drive2", new AdaptivePurePursuitAction(driveTrain));
        drive2.setPlanStartPosition(new Position(284.31, 3402.63, Math.toRadians(0)));
        for (Position point : DRIVE2_PATH) drive2.addPosition(point);
        drive2.setMaxTimeOutMS(DRIVE2_TIMEOUT_MS);
        drive2.setFinalSearchRadiusMM(50);
        drive2.setFinalAngleLockingThresholdDeg(5);

        ShootAllAction shoot3 = add(set, "shoot3", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), drive2);
        shoot3.setTargetPoint(ShooterConfig.targetPoint(Cell.A)); // auto target

        IPurePursuitAction drive3 = add(set, "drive3", new AdaptivePurePursuitAction(driveTrain), shoot3);
        drive3.setPlanStartPosition(new Position(788.62, 2324.34, Math.toRadians(-60)));
        for (Position point : DRIVE3_PATH) drive3.addPosition(point);
        drive3.setMaxTimeOutMS(DRIVE3_TIMEOUT_MS);
        drive3.setFinalSearchRadiusMM(50);
        drive3.setFinalAngleLockingThresholdDeg(5);

        FullFlowerAction flower1 = add(set, "flower1", new FullFlowerAction(stopper, intake, FLOWER1_INTAKE_MS, IntakeConfig.intakePower, flowerMech, driveTrain, new Position(1209.27, 560.39, Math.toRadians(90)), true), drive3);
        flower1.getGoToFlower().setPlanStartPosition(new Position(1193.86, 724.56, Math.toRadians(90)));

        IPurePursuitAction drive4 = add(set, "drive4", new AdaptivePurePursuitAction(driveTrain), flower1);
        drive4.setPlanStartPosition(new Position(1206.15, 345.5, Math.toRadians(90)));
        for (Position point : DRIVE4_PATH) drive4.addPosition(point);
        drive4.setMaxTimeOutMS(DRIVE4_TIMEOUT_MS);
        drive4.setFinalSearchRadiusMM(50);
        drive4.setFinalAngleLockingThresholdDeg(5);

        ShootAllAction shoot4 = add(set, "shoot4", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), drive4);
        shoot4.setTargetPoint(ShooterConfig.targetPoint(Cell.B)); // auto target
        return set;
    }

    // ====================================================================================================
    // 3. DON'T EDIT
    // The same in every auto from KAutos. With changes here, KAutos can't import the file.
    // ====================================================================================================

    KActionSet auto;
    public DriveTrain driveTrain;
    Shooter shooter; Intake intake; Stopper stopper; Turret turret; FlowerMech flowerMech;
    TurretAutoAlign turretAutoAlign; BallVision ballVision;
    ShooterRun shooterRun; // shared by every shot
    final BallVision.Detector ballDetector = BallVision.Detector.TFLITE; // or COLOR_BLOB (tune its HSV first)

    final double AUTO_LENGTH_MS = 30000;
    static final boolean USE_LIMELIGHT = true;

    @Override
    protected void initializeRobotConfig() {
        super.initializeRobotConfig();
        this.allianceColor = ALLIANCE;
        SharedData.setAllianceColor(allianceColor);
    }

    @Override
    protected void initializeRobot() {
        super.initializeRobot();
        DriveTrain.setInstanceNull();
        driveTrain = DriveTrain.getInstance(opModeUtilities);
        IMUModule imuModule = IMUModule.getInstance(opModeUtilities);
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

    @Override
    public void runOpMode() throws InterruptedException {
        initializeRobot();

        WaitAction delayBeforeStart = new WaitAction(START_DELAY_MS);   // set from SetAutoDelayAction below
        delayBeforeStart.setName("delayBeforeStart");
        auto.addAction(delayBeforeStart);

        shooterRun = new ShooterRun(opModeUtilities, shooter, ShooterConfig.TARGET_POINT_1, ROBOT_START_POS.toPoint());
        shooterRun.setShooterRunMode(ShooterRunMode.STOP);
        shooterRun.setName("shooterRun");
        shooterRun.setDependentActions(delayBeforeStart);
        auto.addAction(shooterRun);

        buildAuto(delayBeforeStart);

        // FORCE PARK: with FORCE_PARK_MS_LEFT left in the match, drop everything and park
        IPurePursuitAction forcePark = new AdaptivePurePursuitAction(driveTrain);
        forcePark.setMaxTimeOutMS(3000); // give up if blocked, so the robot never keeps pushing
        forcePark.setName("forcePark");
        forcePark.addPosition(PARK_POSITION);

        // Pick the start delay. Plan the paths meanwhile: if START is pressed here, a path left unplanned
        // gets planned during the match, and the robot sits still until it is done.
        SetAutoDelayAction setAutoDelayAction = new SetAutoDelayAction(opModeUtilities, gamepad1, START_DELAY_MS);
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
                KLog.d("BothSides", "force park at " + matchTimer.milliseconds() + " ms");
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
        KLog.d("BothSides", "stopped shooter, intake and turret before parking");
    }

    /** Names the action, makes it wait for `after`, and adds it to the set. */
    private <T extends Action> T add(KActionSet set, String name, T action, Action... after) {
        action.setName(name);
        action.setDependentActions(after);
        set.addAction(action);
        return action;
    }
}
