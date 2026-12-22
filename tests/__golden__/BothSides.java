package org.firstinspires.ftc.teamcode.kalipsorobotics.biobuzz;

import com.acmerobotics.dashboard.config.Config;
import com.qualcomm.robotcore.eventloop.opmode.Autonomous;
import com.qualcomm.robotcore.util.ElapsedTime;

import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.actionUtilities.KActionSet;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.actionUtilities.KServoAutoAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.actionUtilities.SetAutoDelayAction;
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

@Config
@Autonomous(name = "BothSides", group = "Auto")
public class BothSides extends KOpMode {
    KActionSet auto;
    public DriveTrain driveTrain;
    Shooter shooter; Intake intake; Stopper stopper; Turret turret; FlowerMech flowerMech;
    TurretAutoAlign turretAutoAlign; BallVision ballVision;
    ShooterRun shooterRun; // shared by every shot
    final BallVision.Detector ballDetector = BallVision.Detector.TFLITE; // or COLOR_BLOB (tune its HSV first)

    final double AUTO_LENGTH_MS = 30000;
    static final boolean USE_LIMELIGHT = true;
    final double FORCE_PARK_MS_LEFT = 2700;

    public static final Position ROBOT_START_POS = new Position(787, 3417.5, Math.toRadians(0));
    static final Position PARK_POSITION = new Position(309.12, 1271.89, Math.toRadians(180));
    static final Position GARDEN_POS = new Position(259.12, 3401.89, Math.toRadians(0));

    @Override
    protected void initializeRobotConfig() {
        super.initializeRobotConfig();
        this.allianceColor = AllianceColor.RED;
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

        WaitAction delayBeforeStart = new WaitAction(0);   // set from SetAutoDelayAction below
        delayBeforeStart.setName("delayBeforeStart");
        auto.addAction(delayBeforeStart);

        shooterRun = new ShooterRun(opModeUtilities, shooter, ShooterConfig.TARGET_POINT_1, ROBOT_START_POS.toPoint());
        shooterRun.setShooterRunMode(ShooterRunMode.STOP);
        shooterRun.setName("shooterRun");
        shooterRun.setDependentActions(delayBeforeStart);
        auto.addAction(shooterRun);

        ShootAllAction shoot1 = new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign);
        shoot1.setName("shoot1");
        shoot1.setTargetPoint(ShooterConfig.TARGET_POINT_1);
        shoot1.setDependentActions(delayBeforeStart);
        auto.addAction(shoot1);

        IPurePursuitAction drive1 = new AdaptivePurePursuitAction(driveTrain);
        drive1.setName("drive1");
        drive1.setPlanStartPosition(ROBOT_START_POS);
        drive1.addPosition(GARDEN_POS);
        drive1.setMaxTimeOutMS(1000);
        drive1.setFinalSearchRadiusMM(50);
        drive1.setFinalAngleLockingThresholdDeg(5);
        drive1.setDependentActions(shoot1);
        auto.addAction(drive1);

        IntakeFullAction intake1 = new IntakeFullAction(stopper, intake.getModule(IntakeSide.BACK), 1_000_000, IntakeConfig.intakePower);
        intake1.setName("intake1");
        intake1.setDependentActions(shoot1);
        auto.addAction(intake1);

        IntakeStop intake1Stop = new IntakeStop(intake1);
        intake1Stop.setName("intake1Stop");
        intake1Stop.setDependentActions(drive1);
        auto.addAction(intake1Stop);

        ShootAllAction shoot2 = new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign);
        shoot2.setName("shoot2");
        shoot2.setTargetPoint(ShooterConfig.TARGET_POINT_1);
        shoot2.setDependentActions(drive1);
        auto.addAction(shoot2);

        CheckHiveStateAction look1 = CheckHiveStateAction.untilKnown(Cell.A, 2000).setKnownEndsOnTip(false);
        look1.setName("look1");
        look1.setDependentActions(shoot2);
        auto.addAction(look1);

        PickByHiveAction pickByHive1 = new PickByHiveAction(Cell.A, buildPickByHive1Up(), buildPickByHive1Down());
        pickByHive1.setName("pickByHive1");
        pickByHive1.setDependentActions(look1);
        auto.addAction(pickByHive1);

        // FORCE PARK: with FORCE_PARK_MS_LEFT left in the match, drop everything and park
        IPurePursuitAction forcePark = new AdaptivePurePursuitAction(driveTrain);
        forcePark.setMaxTimeOutMS(3000); // give up if blocked, so the robot never keeps pushing
        forcePark.setName("forcePark");
        forcePark.addPosition(PARK_POSITION);

        // Pick the start delay. Plan the paths meanwhile: if START is pressed here, a path left unplanned
        // gets planned during the match, and the robot sits still until it is done.
        SetAutoDelayAction setAutoDelayAction = new SetAutoDelayAction(opModeUtilities, gamepad1);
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

    private KActionSet buildPickByHive1Up() {
        KActionSet pickByHive1Up = new KActionSet();
        pickByHive1Up.setName("pickByHive1Up");

        IPurePursuitAction drive5 = new AdaptivePurePursuitAction(driveTrain);
        drive5.setName("drive5");
        drive5.setPlanStartPosition(new Position(283.84, 3402.62, Math.toRadians(0))); // plan start when shoot2 misses 1 ball
        drive5.addPosition(500, 2900, 0);
        drive5.addPosition(850, 2700, 0);
        drive5.setMaxTimeOutMS(1300); // longest when shoot2 misses 1 ball
        drive5.setFinalSearchRadiusMM(50);
        drive5.setFinalAngleLockingThresholdDeg(5);
        pickByHive1Up.addAction(drive5);

        ShootAllAction shoot5 = new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign);
        shoot5.setName("shoot5");
        shoot5.setTargetPoint(ShooterConfig.TARGET_POINT_1); // auto target when shoot2 misses 1 ball
        shoot5.setDependentActions(drive5);
        pickByHive1Up.addAction(shoot5);

        FullFlowerAction flower2 = new FullFlowerAction(stopper, intake, 1000, IntakeConfig.intakePower, flowerMech, driveTrain, new Position(463.5, 2400.3, Math.toRadians(0)), true);
        flower2.setName("flower2");
        flower2.getGoToFlower().setPlanStartPosition(new Position(829.38, 2712.58, Math.toRadians(0))); // plan start when shoot2 misses 1 ball
        flower2.setDependentActions(shoot5);
        pickByHive1Up.addAction(flower2);

        IPurePursuitAction drive6 = new AdaptivePurePursuitAction(driveTrain);
        drive6.setName("drive6");
        drive6.setPlanStartPosition(new Position(379, 2424.29, Math.toRadians(0))); // plan start when shoot2 misses 1 ball
        drive6.addPosition(700, 1900, 0);
        drive6.addPosition(600, 1300, 0);
        drive6.setMaxTimeOutMS(1500); // longest when shoot2 misses 1 ball
        drive6.setFinalSearchRadiusMM(50);
        drive6.setFinalAngleLockingThresholdDeg(5);
        drive6.setDependentActions(flower2);
        pickByHive1Up.addAction(drive6);

        ShootAllAction shoot6 = new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign);
        shoot6.setName("shoot6");
        shoot6.setTargetPoint(ShooterConfig.TARGET_POINT_2); // auto target when shoot2 misses 1 ball
        shoot6.setDependentActions(drive6);
        pickByHive1Up.addAction(shoot6);
        return pickByHive1Up;
    }

    private KActionSet buildPickByHive1Down() {
        KActionSet pickByHive1Down = new KActionSet();
        pickByHive1Down.setName("pickByHive1Down");

        IPurePursuitAction drive2 = new AdaptivePurePursuitAction(driveTrain);
        drive2.setName("drive2");
        drive2.setPlanStartPosition(new Position(283.84, 3402.62, Math.toRadians(0)));
        drive2.addPosition(800, 2300, -60);
        drive2.setMaxTimeOutMS(1500);
        drive2.setFinalSearchRadiusMM(50);
        drive2.setFinalAngleLockingThresholdDeg(5);
        pickByHive1Down.addAction(drive2);

        ShootAllAction shoot3 = new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign);
        shoot3.setName("shoot3");
        shoot3.setTargetPoint(ShooterConfig.TARGET_POINT_1); // auto target, resolved from the sim
        shoot3.setDependentActions(drive2);
        pickByHive1Down.addAction(shoot3);

        IPurePursuitAction drive3 = new AdaptivePurePursuitAction(driveTrain);
        drive3.setName("drive3");
        drive3.setPlanStartPosition(new Position(789.52, 2322.39, Math.toRadians(-60)));
        drive3.addPosition(1000, 1500, 90);
        drive3.addPosition(1200, 700, 90);
        drive3.setMaxTimeOutMS(1900);
        drive3.setFinalSearchRadiusMM(50);
        drive3.setFinalAngleLockingThresholdDeg(5);
        drive3.setDependentActions(shoot3);
        pickByHive1Down.addAction(drive3);

        FullFlowerAction flower1 = new FullFlowerAction(stopper, intake, 1000, IntakeConfig.intakePower, flowerMech, driveTrain, new Position(1200.15, 430, Math.toRadians(90)), true);
        flower1.setName("flower1");
        flower1.getGoToFlower().setPlanStartPosition(new Position(1194.01, 723.98, Math.toRadians(90)));
        flower1.setDependentActions(drive3);
        pickByHive1Down.addAction(flower1);

        IPurePursuitAction drive4 = new AdaptivePurePursuitAction(driveTrain);
        drive4.setName("drive4");
        drive4.setPlanStartPosition(new Position(1199.59, 345.5, Math.toRadians(90)));
        drive4.addPosition(900, 1700, 0);
        drive4.setMaxTimeOutMS(1700);
        drive4.setFinalSearchRadiusMM(50);
        drive4.setFinalAngleLockingThresholdDeg(5);
        drive4.setDependentActions(flower1);
        pickByHive1Down.addAction(drive4);

        ShootAllAction shoot4 = new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign);
        shoot4.setName("shoot4");
        shoot4.setTargetPoint(ShooterConfig.TARGET_POINT_2); // auto target, resolved from the sim
        shoot4.setDependentActions(drive4);
        pickByHive1Down.addAction(shoot4);
        return pickByHive1Down;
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
}
