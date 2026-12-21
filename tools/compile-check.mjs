// Copies exported .java files into the robot repo, compiles TeamCode, always removes the copies.
// Note: the before/after `git status --porcelain` comparison can't see edits to files that were already dirty.
import { constants, copyFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { execFileSync, spawn } from "node:child_process";

const repo = process.env.ROBOT_REPO ?? join(homedir(), "Robotics/FtcRobotController");
const dest = join(repo, "TeamCode/src/main/java/org/firstinspires/ftc/teamcode/kalipsorobotics/biobuzz");
const files = process.argv.slice(2);
if (!files.length) { console.error("usage: compile-check <File.java> [...]"); process.exit(2); }

const names = files.map(f => basename(f));
const dup = names.find((n, i) => names.indexOf(n) !== i);
if (dup) { console.error(`compile-check: two sources share the name ${dup}`); process.exit(2); }

const status = () => execFileSync("git", ["-C", repo, "status", "--porcelain"], { encoding: "utf8" });
const before = status();

// Only paths this tool copied; cleanup is idempotent.
const copied = [];
const cleanup = () => { for (const t of copied.splice(0)) rmSync(t, { force: true }); };
let child;
process.on("exit", cleanup);
for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
  process.on(sig, () => { child?.kill("SIGTERM"); cleanup(); process.exit(code); });
}

let code = 1;
try {
  for (const f of files) {
    const t = join(dest, basename(f));
    try { copyFileSync(f, t, constants.COPYFILE_EXCL); }
    catch (e) {
      if (e.code === "EEXIST") { console.error(`compile-check: ${t} already exists, refusing`); code = 2; }
      else { console.error(`compile-check: copy failed: ${e.message}`); }
      throw e;
    }
    copied.push(t);
  }
  let out = "";
  child = spawn("./gradlew", [":TeamCode:compileDebugJavaWithJavac", "-q"], { cwd: repo });
  child.stdout.on("data", d => (out += d));
  child.stderr.on("data", d => (out += d));
  code = await new Promise(res => {
    child.on("error", e => { out += String(e); res(1); });
    child.on("close", c => res(c ?? 1));
  });
  if (code === 0) console.log("compile-check: OK");
  else console.error(out);
} catch {
  // code already set above for copy failures
} finally {
  cleanup();
}
const after = status();
console.log("robot repo git status --porcelain:\n" + after);
if (after !== before) { console.error("compile-check: robot repo status CHANGED\nbefore:\n" + before); process.exit(3); }
process.exit(code);
