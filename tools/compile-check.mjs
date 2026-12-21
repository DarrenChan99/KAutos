// Copies exported .java files into the robot repo, compiles TeamCode, always removes the copies.
import { copyFileSync, existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const repo = process.env.ROBOT_REPO ?? join(homedir(), "Robotics/FtcRobotController");
const dest = join(repo, "TeamCode/src/main/java/org/firstinspires/ftc/teamcode/kalipsorobotics/biobuzz");
const files = process.argv.slice(2);
if (!files.length) { console.error("usage: compile-check <File.java> [...]"); process.exit(2); }

const status = () => execFileSync("git", ["-C", repo, "status", "--porcelain"], { encoding: "utf8" });
const targets = files.map(f => join(dest, basename(f)));
for (const t of targets) {
  if (existsSync(t)) { console.error(`compile-check: ${t} already exists, refusing`); process.exit(2); }
}

const before = status();
const copied = [];
const cleanup = () => { for (const t of copied) rmSync(t, { force: true }); copied.length = 0; };
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { cleanup(); process.exit(130); });

let code = 1;
try {
  files.forEach((f, i) => { copyFileSync(f, targets[i]); copied.push(targets[i]); });
  const r = spawnSync("./gradlew", [":TeamCode:compileDebugJavaWithJavac", "-q"], { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28 });
  code = r.status ?? 1;
  if (code === 0) console.log("compile-check: OK");
  else console.error((r.stdout ?? "") + (r.stderr ?? "") || String(r.error));
} finally {
  cleanup();
}
const after = status();
console.log("robot repo git status --porcelain:\n" + after);
if (after !== before) { console.error("compile-check: robot repo status CHANGED\nbefore:\n" + before); process.exit(3); }
process.exit(code);
