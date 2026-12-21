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
import org.firstinspires.ftc.teamcode.kalipsorobotics.navigation.AdaptivePurePursuitAction;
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
@Autonomous(name = "TipOnce", group = "Auto")
public class TipOnce extends KOpMode {
    KActionSet auto;
    public DriveTrain driveTrain;
    Shooter shooter; Intake intake; Stopper stopper; Turret turret; FlowerMech flowerMech;
    TurretAutoAlign turretAutoAlign; BallVision ballVision;
    ShooterRun shooterRun; // shared by every shot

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
        turretAutoAlign = new TurretAutoAlign(opModeUtilities, turret);
        SharedData.resetHiveState(Cell.A);            // statics outlive an OpMode
        if (USE_LIMELIGHT) startAprilTagDetection(turret);
        flowerMech.getServo().setPosition(FlowerMech.UP_POS);
        SharedData.resetBallInformation();
        ballVision = BallVision.start(hardwareMap, BallVision.Detector.TFLITE, false);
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

        // ---------- force park (run by the main loop, not the set) ----------
        IPurePursuitAction forcePark = new AdaptivePurePursuitAction(driveTrain);
        forcePark.setMaxTimeOutMS(3000);
        forcePark.setName("forcePark");
        forcePark.addPosition(PARK_POSITION);

        // ---------- init loop: pick delay while paths plan ----------
        SetAutoDelayAction setAutoDelayAction = new SetAutoDelayAction(opModeUtilities, gamepad1);
        setAutoDelayAction.setName("setAutoDelayAction");
        while (!setAutoDelayAction.getIsDone() && opModeInInit()) {
            AdaptivePurePursuitAction.runPrecomputeStepForAll();
            telemetry.addLine(AdaptivePurePursuitAction.precomputeStatus());
            addGoalStateTelemetry();
            addOdometryTelemetry();
            setAutoDelayAction.updateCheckDone();
            initLoop();
        }
        delayBeforeStart.setWaitTimeMS(setAutoDelayAction.getTimeMS());

        waitForStartPrecomputingPaths();
        ElapsedTime matchTimer = new ElapsedTime();
        boolean forceParking = false;

        while (opModeIsActive()) {
            opModeUtilities.clearBulkCache();
            intake.update();
            turretAutoAlign.updateCheckDone();

            if (matchTimer.milliseconds() >= AUTO_LENGTH_MS - FORCE_PARK_MS_LEFT && !forceParking) {
                forceParking = true;
                stopEverythingButDrive();
            }
            if (forceParking) forcePark.updateCheckDone();
            else auto.updateCheckDone();
            addGoalStateTelemetry();
            telemetry.update();
        }
        shooter.stop();
        ballVision.close();
        cleanupRobot();
    }

    @Override
    protected void initLoop() { turretAutoAlign.updateCheckDone(); }  // aim during init

    private void stopEverythingButDrive() {
        shooter.stop();
        intake.stop();
        turretAutoAlign.stop();
        SharedData.stopHiveLook();
    }
}
