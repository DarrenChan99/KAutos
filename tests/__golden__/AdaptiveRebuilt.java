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
import org.firstinspires.ftc.teamcode.kalipsorobotics.actions.intake.FlowerMoveAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.pursuit.FollowPathAction;
import org.firstinspires.ftc.teamcode.kalipsorobotics.pursuit.KalipsoFollower;
import org.firstinspires.ftc.teamcode.kalipsorobotics.pursuit.drive.Follower;
import org.firstinspires.ftc.teamcode.kalipsorobotics.pursuit.DriveConstants;
import org.firstinspires.ftc.teamcode.kalipsorobotics.pursuit.KalipsoFrame;
import org.firstinspires.ftc.teamcode.kalipsorobotics.pursuit.path.Heading;
import org.firstinspires.ftc.teamcode.kalipsorobotics.pursuit.path.Path;

/** Made with KAutos, which can import this file again. */
@Config
@Autonomous(name = "AdaptiveRebuilt", group = "Auto")
public class AdaptiveRebuilt extends KOpMode {
    // ====================================================================================================
    // 1. TUNE HERE
    // Positions are x and y in mm, and the heading in degrees. ..._MS is a time in milliseconds.
    // ====================================================================================================

    static final AllianceColor ALLIANCE = AllianceColor.RED;
    static final int START_DELAY_MS = 0; // the driver can change it before the match
    static final double FORCE_PARK_MS_LEFT = 2700; // with this much time left, drop everything and park

    public static final Position ROBOT_START_POS = new Position(787, 3417.5, Math.toRadians(0));
    static final Position PARK_POSITION = new Position(309.12, 1271.89, Math.toRadians(180));
    static final Position GARDEN = new Position(240, 3378, Math.toRadians(0));
    static final Position GARDEN_SHOOT = new Position(887, 3417.5, Math.toRadians(180));
    static final Position B_FROM_GARDEN = new Position(1202.3, 432.6, Math.toRadians(-90));
    static final Position FLOWER_1 = new Position(1136, 604, Math.toRadians(-80));
    static final Position BEFORE_FLOWER_1 = new Position(1127, 653, Math.toRadians(-80));
    static final Position B_FACING_FLOWER_1 = new Position(1145, 551, Math.toRadians(-80));
    static final Position FLOWER_2 = new Position(532, 2392, Math.toRadians(180));
    static final Position BEFORE_FLOWER_2 = new Position(482, 2492, Math.toRadians(180));
    static final Position FLOWER_2_BACK_OUT = new Position(500, 2400, Math.toRadians(180));
    static final Position A_FROM_FLOWER_2 = new Position(787, 3300, Math.toRadians(180));
    static final Position A_FROM_BALLS = new Position(787, 3300, Math.toRadians(-90));
    static final Position HIVE_CLEAR = new Position(809, 1037, Math.toRadians(-90));
    static final Position BESIDE_BALLS = new Position(690, 2060, Math.toRadians(-90));
    static final Position BALLS = new Position(203.2, 1955.8, Math.toRadians(-90));
    static final Position PUSH_START = new Position(215, 1800, Math.toRadians(-85));
    static final Position PUSH_BACK_OUT = new Position(450, 1800, Math.toRadians(-10));
    static final Position PAST_START = new Position(910, 1900, Math.toRadians(-90));
    static final Position PAST_END = new Position(910, 1000, Math.toRadians(-90));
    static final Position SIDEWAYS_1 = new Position(771.5, 1895.3, Math.toRadians(90));
    static final Position SIDEWAYS_2 = new Position(208.8, 1977, Math.toRadians(90));
    static final Position SIDEWAYS_3 = new Position(208.8, 1429.6, Math.toRadians(90));
    static final Position A_AFTER_SIDEWAYS = new Position(660.9, 3184.9, Math.toRadians(76));

    static final double SHOT1_FEED_MS = 650;
    static final double GO_TO_GARDEN_TIMEOUT_MS = 5000;
    static final double GO_TO_GARDEN_SHOOT_TIMEOUT_MS = 5000;
    static final double LOOK_SHOT2_TIMEOUT_MS = 1000;
    static final double SHOT2_A_FEED_MS = 650;
    static final double FLOWER2_A_INTAKE_MS = 800;
    static final double LOOK_SHOT3_TIMEOUT_MS = 1000;
    static final Position[] GO_TO_SHOT3_A_PATH = {FLOWER_2_BACK_OUT, A_FROM_FLOWER_2};
    static final double GO_TO_SHOT3_A_TIMEOUT_MS = 5000;
    static final double SHOT3_A_FEED_MS = 1000;
    static final double GO_AROUND_HIVE_TIMEOUT_MS = 5000;
    static final double FLOWER1_A_INTAKE_MS = 800;
    static final double LOOK_SHOT4_TIMEOUT_MS = 1000;
    static final double SHOT4_B_FIRST_FEED_MS = 1000;
    static final Position[] GO_TO_BALLS_FIRST_PATH = {FLOWER_1, HIVE_CLEAR, BESIDE_BALLS, BALLS, PUSH_START};
    static final double GO_TO_BALLS_FIRST_TIMEOUT_MS = 5000;
    static final Position[] GO_TO_SHOT5_FIRST_PATH = {PUSH_BACK_OUT, PAST_START, PAST_END, B_FACING_FLOWER_1};
    static final double GO_TO_SHOT5_FIRST_TIMEOUT_MS = 5000;
    static final double SHOT5_FIRST_FEED_MS = 1000;
    static final Position[] GO_TO_SHOT4_A_PATH = {FLOWER_1, HIVE_CLEAR, A_FROM_BALLS};
    static final double GO_TO_SHOT4_A_TIMEOUT_MS = 5000;
    static final double SHOT4_A_FEED_MS = 1000;
    static final double LOOK_AFTER_A_TIMEOUT_MS = 1000;
    static final Position[] GO_TO_BALLS_AFTER_A_PATH = {BESIDE_BALLS, BALLS, PUSH_START};
    static final double GO_TO_BALLS_AFTER_A_TIMEOUT_MS = 5000;
    static final Position[] GO_TO_SHOT5_AFTER_AA_PATH = {PUSH_BACK_OUT, BESIDE_BALLS, A_FROM_BALLS};
    static final double GO_TO_SHOT5_AFTER_AA_TIMEOUT_MS = 5000;
    static final double SHOT5_AFTER_AA_FEED_MS = 1000;
    static final Position[] GO_TO_SHOT5_AFTER_AB_PATH = {PUSH_BACK_OUT, PAST_START, PAST_END, B_FACING_FLOWER_1};
    static final double GO_TO_SHOT5_AFTER_AB_TIMEOUT_MS = 5000;
    static final double SHOT5_AFTER_AB_FEED_MS = 1000;
    static final Position[] GO_TO_SHOT3_B_PATH = {FLOWER_2_BACK_OUT, BESIDE_BALLS, HIVE_CLEAR, B_FACING_FLOWER_1};
    static final double GO_TO_SHOT3_B_TIMEOUT_MS = 5000;
    static final double SHOT3_B_FEED_MS = 1000;
    static final double FLOWER1_B_INTAKE_MS = 800;
    static final double LOOK_AFTER_B_TIMEOUT_MS = 1000;
    static final Position[] GO_TO_BALLS_AFTER_B_PATH = {FLOWER_1, HIVE_CLEAR, BESIDE_BALLS, BALLS, PUSH_START};
    static final double GO_TO_BALLS_AFTER_B_TIMEOUT_MS = 5000;
    static final Position[] GO_TO_SHOT5_AFTER_BA_PATH = {PUSH_BACK_OUT, PAST_START, PAST_END, B_FACING_FLOWER_1};
    static final double GO_TO_SHOT5_AFTER_BA_TIMEOUT_MS = 5000;
    static final double SHOT5_AFTER_BA_FEED_MS = 1000;
    static final Position[] GO_TO_SHOT5_AFTER_BB_PATH = {PUSH_BACK_OUT, BESIDE_BALLS, A_FROM_BALLS};
    static final double GO_TO_SHOT5_AFTER_BB_TIMEOUT_MS = 5000;
    static final double SHOT5_AFTER_BB_FEED_MS = 1000;
    static final double GO_TO_SHOT2_B_TIMEOUT_MS = 5000;
    static final double SHOT2_B_FEED_MS = 650;
    static final double FLOWER1_C_INTAKE_MS = 800;
    static final Position[] GO_TO_FLOWER2_C_PATH = {FLOWER_1, HIVE_CLEAR, BESIDE_BALLS};
    static final double GO_TO_FLOWER2_C_TIMEOUT_MS = 5000;
    static final double FLOWER2_C_INTAKE_MS = 800;
    static final double LOOK_SHOT4_AFTER_B_TIMEOUT_MS = 1000;
    static final Position[] GO_TO_SHOT4_C_PATH = {FLOWER_2_BACK_OUT, A_FROM_FLOWER_2};
    static final double GO_TO_SHOT4_C_TIMEOUT_MS = 5000;
    static final double SHOT4_C_FEED_MS = 1000;
    static final Position[] GO_TO_BALLS_SIDEWAYS_PATH = {SIDEWAYS_1, SIDEWAYS_2, SIDEWAYS_3};
    static final double GO_TO_BALLS_SIDEWAYS_TIMEOUT_MS = 5000;
    static final double GO_TO_SHOT5_C_TIMEOUT_MS = 5000;
    static final double SHOT5_C_FEED_MS = 1000;
    static final Position[] GO_TO_SHOT4_D_PATH = {FLOWER_2_BACK_OUT, BESIDE_BALLS, HIVE_CLEAR, B_FACING_FLOWER_1};
    static final double GO_TO_SHOT4_D_TIMEOUT_MS = 5000;
    static final double SHOT4_D_FEED_MS = 1000;
    static final double LOOK_AFTER_D_TIMEOUT_MS = 1000;
    static final Position[] GO_TO_BALLS_AFTER_D_PATH = {HIVE_CLEAR, BESIDE_BALLS, BALLS, PUSH_START};
    static final double GO_TO_BALLS_AFTER_D_TIMEOUT_MS = 5000;
    static final Position[] GO_TO_SHOT5_AFTER_DA_PATH = {PUSH_BACK_OUT, PAST_START, PAST_END, B_FACING_FLOWER_1};
    static final double GO_TO_SHOT5_AFTER_DA_TIMEOUT_MS = 5000;
    static final double SHOT5_AFTER_DA_FEED_MS = 1000;
    static final Position[] GO_TO_SHOT5_AFTER_DB_PATH = {PUSH_BACK_OUT, BESIDE_BALLS, A_FROM_BALLS};
    static final double GO_TO_SHOT5_AFTER_DB_TIMEOUT_MS = 5000;
    static final double SHOT5_AFTER_DB_FEED_MS = 1000;

    // ====================================================================================================
    // 2. THE CHART
    // What the auto does. Each branch and each group of steps has a method of its own.
    // add(set, name, action, what it waits for...)
    // ====================================================================================================

    /** The whole auto. It starts when the start delay is over. */
    private void buildAuto(Action delayBeforeStart) {
        ShootAllAction shot1 = add(auto, "shot1", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), delayBeforeStart);
        shot1.setTargetPoint(ShooterConfig.targetPoint(Cell.A));
        shot1.setShootTimeMs(SHOT1_FEED_MS);

        FollowPathAction goToGarden = add(auto, "goToGarden", goTo(GARDEN).setTimeoutMs(GO_TO_GARDEN_TIMEOUT_MS), shot1);
        FollowPathAction goToGardenShoot = add(auto, "goToGardenShoot", goTo(GARDEN_SHOOT).setTimeoutMs(GO_TO_GARDEN_SHOOT_TIMEOUT_MS), goToGarden);
        CheckHiveStateAction lookShot2 = add(auto, "lookShot2", CheckHiveStateAction.untilKnown(Cell.A, LOOK_SHOT2_TIMEOUT_MS).setKnownEndsOnTip(false), goToGardenShoot);
        add(auto, "decideShot2", new PickByHiveAction(Cell.A, shot2AtA(), shot2AtB()), lookShot2);
    }

    private KActionSet shot2AtA() {
        KActionSet set = new KActionSet();
        set.setName("shot2AtA");

        ShootAllAction shot2A = add(set, "shot2A", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign));
        shot2A.setTargetPoint(ShooterConfig.targetPoint(Cell.A));
        shot2A.setShootTimeMs(SHOT2_A_FEED_MS);

        KActionSet flower2A = add(set, "flower2A", newFlowerPickup(BEFORE_FLOWER_2, FLOWER_2, FLOWER2_A_INTAKE_MS, true, newFlowerPushInForward()), shot2A);
        CheckHiveStateAction lookShot3 = add(set, "lookShot3", CheckHiveStateAction.untilKnown(Cell.A, LOOK_SHOT3_TIMEOUT_MS).setKnownEndsOnTip(false), flower2A);
        add(set, "decideShot3", new PickByHiveAction(Cell.A, shot3AtA(), shot3AtB()), lookShot3);
        return set;
    }

    private KActionSet shot3AtA() {
        KActionSet set = new KActionSet();
        set.setName("shot3AtA");

        FollowPathAction goToShot3A = add(set, "goToShot3A", goTo(GO_TO_SHOT3_A_PATH).setTimeoutMs(GO_TO_SHOT3_A_TIMEOUT_MS));

        ShootAllAction shot3A = add(set, "shot3A", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), goToShot3A);
        shot3A.setTargetPoint(ShooterConfig.targetPoint(Cell.A));
        shot3A.setShootTimeMs(SHOT3_A_FEED_MS);

        FollowPathAction goAroundHive = add(set, "goAroundHive", goTo(HIVE_CLEAR).setTimeoutMs(GO_AROUND_HIVE_TIMEOUT_MS), shot3A);
        KActionSet flower1A = add(set, "flower1A", newFlowerPickup(BEFORE_FLOWER_1, FLOWER_1, FLOWER1_A_INTAKE_MS, true, newFlowerPushInForward()), goAroundHive);
        CheckHiveStateAction lookShot4 = add(set, "lookShot4", CheckHiveStateAction.untilKnown(Cell.B, LOOK_SHOT4_TIMEOUT_MS).setKnownEndsOnTip(false), flower1A);
        add(set, "decideShot4", new PickByHiveAction(Cell.B, shot4AtBFirstLoad(), shot4AtA()), lookShot4);
        return set;
    }

    private KActionSet shot4AtBFirstLoad() {
        KActionSet set = new KActionSet();
        set.setName("shot4AtBFirstLoad");

        ShootAllAction shot4BFirst = add(set, "shot4BFirst", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign));
        shot4BFirst.setTargetPoint(ShooterConfig.targetPoint(Cell.B));
        shot4BFirst.setShootTimeMs(SHOT4_B_FIRST_FEED_MS);

        FollowPathAction goToBallsFirst = add(set, "goToBallsFirst", goTo(GO_TO_BALLS_FIRST_PATH).setTimeoutMs(GO_TO_BALLS_FIRST_TIMEOUT_MS), shot4BFirst);
        FollowPathAction goToShot5First = add(set, "goToShot5First", goTo(GO_TO_SHOT5_FIRST_PATH).setTimeoutMs(GO_TO_SHOT5_FIRST_TIMEOUT_MS), goToBallsFirst);

        ShootAllAction shot5First = add(set, "shot5First", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), goToShot5First);
        shot5First.setTargetPoint(ShooterConfig.targetPoint(Cell.B));
        shot5First.setShootTimeMs(SHOT5_FIRST_FEED_MS);
        return set;
    }

    private KActionSet shot4AtA() {
        KActionSet set = new KActionSet();
        set.setName("shot4AtA");

        FollowPathAction goToShot4A = add(set, "goToShot4A", goTo(GO_TO_SHOT4_A_PATH).setTimeoutMs(GO_TO_SHOT4_A_TIMEOUT_MS));

        ShootAllAction shot4A = add(set, "shot4A", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), goToShot4A);
        shot4A.setTargetPoint(ShooterConfig.targetPoint(Cell.A));
        shot4A.setShootTimeMs(SHOT4_A_FEED_MS);

        CheckHiveStateAction lookAfterA = add(set, "lookAfterA", CheckHiveStateAction.untilKnown(Cell.A, LOOK_AFTER_A_TIMEOUT_MS).setKnownEndsOnTip(false), shot4A);
        FollowPathAction goToBallsAfterA = add(set, "goToBallsAfterA", goTo(GO_TO_BALLS_AFTER_A_PATH).setTimeoutMs(GO_TO_BALLS_AFTER_A_TIMEOUT_MS), lookAfterA);
        add(set, "decideAfterA", new PickByHiveAction(Cell.A, shot5AAfterA(), shot5BAfterA()), goToBallsAfterA);
        return set;
    }

    private KActionSet shot5AAfterA() {
        KActionSet set = new KActionSet();
        set.setName("shot5AAfterA");

        FollowPathAction goToShot5AfterAa = add(set, "goToShot5AfterAa", goTo(GO_TO_SHOT5_AFTER_AA_PATH).setTimeoutMs(GO_TO_SHOT5_AFTER_AA_TIMEOUT_MS));

        ShootAllAction shot5AfterAa = add(set, "shot5AfterAa", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), goToShot5AfterAa);
        shot5AfterAa.setTargetPoint(ShooterConfig.targetPoint(Cell.A));
        shot5AfterAa.setShootTimeMs(SHOT5_AFTER_AA_FEED_MS);
        return set;
    }

    private KActionSet shot5BAfterA() {
        KActionSet set = new KActionSet();
        set.setName("shot5BAfterA");

        FollowPathAction goToShot5AfterAb = add(set, "goToShot5AfterAb", goTo(GO_TO_SHOT5_AFTER_AB_PATH).setTimeoutMs(GO_TO_SHOT5_AFTER_AB_TIMEOUT_MS));

        ShootAllAction shot5AfterAb = add(set, "shot5AfterAb", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), goToShot5AfterAb);
        shot5AfterAb.setTargetPoint(ShooterConfig.targetPoint(Cell.B));
        shot5AfterAb.setShootTimeMs(SHOT5_AFTER_AB_FEED_MS);
        return set;
    }

    private KActionSet shot3AtB() {
        KActionSet set = new KActionSet();
        set.setName("shot3AtB");

        FollowPathAction goToShot3B = add(set, "goToShot3B", goTo(GO_TO_SHOT3_B_PATH).setTimeoutMs(GO_TO_SHOT3_B_TIMEOUT_MS));

        ShootAllAction shot3B = add(set, "shot3B", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), goToShot3B);
        shot3B.setTargetPoint(ShooterConfig.targetPoint(Cell.B));
        shot3B.setShootTimeMs(SHOT3_B_FEED_MS);

        KActionSet flower1B = add(set, "flower1B", newFlowerPickup(BEFORE_FLOWER_1, FLOWER_1, FLOWER1_B_INTAKE_MS, true, newFlowerPushInForward()), shot3B);

        ShootAllAction shot4B = add(set, "shot4B", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), flower1B);
        shot4B.setTargetPoint(ShooterConfig.targetPoint(Cell.B));

        CheckHiveStateAction lookAfterB = add(set, "lookAfterB", CheckHiveStateAction.untilKnown(Cell.B, LOOK_AFTER_B_TIMEOUT_MS).setKnownEndsOnTip(false), shot4B);
        FollowPathAction goToBallsAfterB = add(set, "goToBallsAfterB", goTo(GO_TO_BALLS_AFTER_B_PATH).setTimeoutMs(GO_TO_BALLS_AFTER_B_TIMEOUT_MS), lookAfterB);
        add(set, "decideAfterB", new PickByHiveAction(Cell.B, shot5BAfterB(), shot5AAfterB()), goToBallsAfterB);
        return set;
    }

    private KActionSet shot5BAfterB() {
        KActionSet set = new KActionSet();
        set.setName("shot5BAfterB");

        FollowPathAction goToShot5AfterBa = add(set, "goToShot5AfterBa", goTo(GO_TO_SHOT5_AFTER_BA_PATH).setTimeoutMs(GO_TO_SHOT5_AFTER_BA_TIMEOUT_MS));

        ShootAllAction shot5AfterBa = add(set, "shot5AfterBa", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), goToShot5AfterBa);
        shot5AfterBa.setTargetPoint(ShooterConfig.targetPoint(Cell.B));
        shot5AfterBa.setShootTimeMs(SHOT5_AFTER_BA_FEED_MS);
        return set;
    }

    private KActionSet shot5AAfterB() {
        KActionSet set = new KActionSet();
        set.setName("shot5AAfterB");

        FollowPathAction goToShot5AfterBb = add(set, "goToShot5AfterBb", goTo(GO_TO_SHOT5_AFTER_BB_PATH).setTimeoutMs(GO_TO_SHOT5_AFTER_BB_TIMEOUT_MS));

        ShootAllAction shot5AfterBb = add(set, "shot5AfterBb", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), goToShot5AfterBb);
        shot5AfterBb.setTargetPoint(ShooterConfig.targetPoint(Cell.A));
        shot5AfterBb.setShootTimeMs(SHOT5_AFTER_BB_FEED_MS);
        return set;
    }

    private KActionSet shot2AtB() {
        KActionSet set = new KActionSet();
        set.setName("shot2AtB");

        FollowPathAction goToShot2B = add(set, "goToShot2B", new FollowPathAction(follower));
        goToShot2B.setPath(robot -> Path.from(robot)
                .bezierTo(Heading.linearTo(KalipsoFrame.toPedro(B_FROM_GARDEN).heading),
                        KalipsoFrame.toPedro(215.7, 1803.4, 0).position(),
                        KalipsoFrame.toPedro(B_FROM_GARDEN).position()));
        goToShot2B.setTimeoutMs(GO_TO_SHOT2_B_TIMEOUT_MS);

        ShootAllAction shot2B = add(set, "shot2B", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), goToShot2B);
        shot2B.setTargetPoint(ShooterConfig.targetPoint(Cell.B));
        shot2B.setShootTimeMs(SHOT2_B_FEED_MS);

        KActionSet flower1C = add(set, "flower1C", newFlowerPickup(BEFORE_FLOWER_1, FLOWER_1, FLOWER1_C_INTAKE_MS, true, newFlowerPushInForward()), shot2B);

        ShootAllAction shot3C = add(set, "shot3C", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), flower1C);
        shot3C.setTargetPoint(ShooterConfig.targetPoint(Cell.B));

        FollowPathAction goToFlower2C = add(set, "goToFlower2C", goTo(GO_TO_FLOWER2_C_PATH).setTimeoutMs(GO_TO_FLOWER2_C_TIMEOUT_MS), shot3C);
        KActionSet flower2C = add(set, "flower2C", newFlowerPickup(BEFORE_FLOWER_2, FLOWER_2, FLOWER2_C_INTAKE_MS, true, newFlowerPushInForward()), goToFlower2C);
        CheckHiveStateAction lookShot4AfterB = add(set, "lookShot4AfterB", CheckHiveStateAction.untilKnown(Cell.A, LOOK_SHOT4_AFTER_B_TIMEOUT_MS).setKnownEndsOnTip(false), flower2C);
        add(set, "decideShot4AfterB", new PickByHiveAction(Cell.A, shot4AtAAfterTwoTips(), shot4AtB()), lookShot4AfterB);
        return set;
    }

    private KActionSet shot4AtAAfterTwoTips() {
        KActionSet set = new KActionSet();
        set.setName("shot4AtAAfterTwoTips");

        FollowPathAction goToShot4C = add(set, "goToShot4C", goTo(GO_TO_SHOT4_C_PATH).setTimeoutMs(GO_TO_SHOT4_C_TIMEOUT_MS));

        ShootAllAction shot4C = add(set, "shot4C", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), goToShot4C);
        shot4C.setTargetPoint(ShooterConfig.targetPoint(Cell.A));
        shot4C.setShootTimeMs(SHOT4_C_FEED_MS);

        FollowPathAction goToBallsSideways = add(set, "goToBallsSideways", goTo(GO_TO_BALLS_SIDEWAYS_PATH).setTimeoutMs(GO_TO_BALLS_SIDEWAYS_TIMEOUT_MS), shot4C);
        FollowPathAction goToShot5C = add(set, "goToShot5C", goTo(A_AFTER_SIDEWAYS).setTimeoutMs(GO_TO_SHOT5_C_TIMEOUT_MS), goToBallsSideways);

        ShootAllAction shot5C = add(set, "shot5C", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), goToShot5C);
        shot5C.setTargetPoint(ShooterConfig.targetPoint(Cell.A));
        shot5C.setShootTimeMs(SHOT5_C_FEED_MS);
        return set;
    }

    private KActionSet shot4AtB() {
        KActionSet set = new KActionSet();
        set.setName("shot4AtB");

        FollowPathAction goToShot4D = add(set, "goToShot4D", goTo(GO_TO_SHOT4_D_PATH).setTimeoutMs(GO_TO_SHOT4_D_TIMEOUT_MS));

        ShootAllAction shot4D = add(set, "shot4D", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), goToShot4D);
        shot4D.setTargetPoint(ShooterConfig.targetPoint(Cell.B));
        shot4D.setShootTimeMs(SHOT4_D_FEED_MS);

        CheckHiveStateAction lookAfterD = add(set, "lookAfterD", CheckHiveStateAction.untilKnown(Cell.B, LOOK_AFTER_D_TIMEOUT_MS).setKnownEndsOnTip(false), shot4D);
        FollowPathAction goToBallsAfterD = add(set, "goToBallsAfterD", goTo(GO_TO_BALLS_AFTER_D_PATH).setTimeoutMs(GO_TO_BALLS_AFTER_D_TIMEOUT_MS), lookAfterD);
        add(set, "decideAfterD", new PickByHiveAction(Cell.B, shot5BAfterD(), shot5AAfterD()), goToBallsAfterD);
        return set;
    }

    private KActionSet shot5BAfterD() {
        KActionSet set = new KActionSet();
        set.setName("shot5BAfterD");

        FollowPathAction goToShot5AfterDa = add(set, "goToShot5AfterDa", goTo(GO_TO_SHOT5_AFTER_DA_PATH).setTimeoutMs(GO_TO_SHOT5_AFTER_DA_TIMEOUT_MS));

        ShootAllAction shot5AfterDa = add(set, "shot5AfterDa", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), goToShot5AfterDa);
        shot5AfterDa.setTargetPoint(ShooterConfig.targetPoint(Cell.B));
        shot5AfterDa.setShootTimeMs(SHOT5_AFTER_DA_FEED_MS);
        return set;
    }

    private KActionSet shot5AAfterD() {
        KActionSet set = new KActionSet();
        set.setName("shot5AAfterD");

        FollowPathAction goToShot5AfterDb = add(set, "goToShot5AfterDb", goTo(GO_TO_SHOT5_AFTER_DB_PATH).setTimeoutMs(GO_TO_SHOT5_AFTER_DB_TIMEOUT_MS));

        ShootAllAction shot5AfterDb = add(set, "shot5AfterDb", new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign), goToShot5AfterDb);
        shot5AfterDb.setTargetPoint(ShooterConfig.targetPoint(Cell.A));
        shot5AfterDb.setShootTimeMs(SHOT5_AFTER_DB_FEED_MS);
        return set;
    }

    // ====================================================================================================
    // 3. DON'T EDIT
    // The same in every auto from KAutos. With changes here, KAutos can't import the file.
    // ====================================================================================================

    KActionSet auto;
    public DriveTrain driveTrain;
    Follower follower; // follows the paths, every FollowPathAction shares it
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
        follower = KalipsoFollower.create(hardwareMap);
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
                KLog.d("AdaptiveRebuilt", "force park at " + matchTimer.milliseconds() + " ms");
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
        KLog.d("AdaptiveRebuilt", "stopped shooter, intake and turret before parking");
    }

    /** Names the action, makes it wait for `after`, and adds it to the set. */
    private <T extends Action> T add(KActionSet set, String name, T action, Action... after) {
        action.setName(name);
        action.setDependentActions(after);
        set.addAction(action);
        return action;
    }

    /** A path from wherever the robot is when it starts, through the points. */
    private FollowPathAction goTo(Position... points) {
        FollowPathAction path = new FollowPathAction(follower);
        for (Position point : points) path.addPoint(point.getX(), point.getY(), Math.toDegrees(point.getTheta()));
        return path;
    }

    /** Drives through a point to a Flower with the intake on, pushes in, and lowers the arm. */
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
    }

    /** Drives forward into the Flower: the arm is on the front. */
    private MoveStraightPIDAction newFlowerPushInForward() {
        MoveStraightPIDAction pushIn = new MoveStraightPIDAction(driveTrain, FullFlowerAction.PUSH_IN_MM);
        pushIn.setTimeoutMS(1000);
        pushIn.setFinishOnPass(true); // going too deep is fine: driving back would pull the robot out
        return pushIn;
    }
}
