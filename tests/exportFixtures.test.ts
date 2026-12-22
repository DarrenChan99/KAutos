import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { exportOpMode, exportSection } from "../src/export/java";
import { insertStep, newProject } from "../src/model/project";
import { branchAfterTip, bothSides, branchInBranch, flowerTrip, nested, tipOnce } from "./fixtures/projects";

// Not a real test: dumps fixture Java for `npm run compile-check`. Run with EXPORT_DIR=<dir>.
test.skipIf(!process.env.EXPORT_DIR)("write export fixtures", () => {
  const dir = process.env.EXPORT_DIR!;
  mkdirSync(dir, { recursive: true });
  for (const p of [tipOnce(), branchAfterTip(), nested(), flowerTrip(), bothSides(), branchInBranch()]) {
    writeFileSync(join(dir, `${p.name}.java`), exportOpMode(p));
  }
  // A section on its own, pasted into an empty OpMode as its comment says.
  let host = newProject("SectionHost");
  host = insertStep(host, null, null, 0, nested().steps[1]!);
  const { method, callLines } = exportSection(host, host.steps[0]!.id), empty = exportOpMode(newProject("SectionHost")), end = empty.lastIndexOf("}");
  const at = empty.indexOf("auto.addAction(delayBeforeStart);");
  expect(at).toBeGreaterThan(0);
  const pasted = `${empty.slice(0, end)}\n${method}\n}\n`, to = pasted.indexOf("\n", at) + 1;
  writeFileSync(join(dir, "SectionHost.java"), `${pasted.slice(0, to)}${callLines}\n${pasted.slice(to)}`);
});
