import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { exportOpMode, exportSection } from "../src/export/java";
import { insertStep, newProject, newStep } from "../src/model/project";
import type { Step } from "../src/model/types";
import { adaptive } from "./fixtures/adaptive";
import { branchAfterTip, bothSides, branchInBranch, curves, flowerTrip, nested, tipOnce } from "./fixtures/projects";

// Not a real test: dumps fixture Java for `npm run compile-check`. Run with EXPORT_DIR=<dir>.
test.skipIf(!process.env.EXPORT_DIR)("write export fixtures", () => {
  const dir = process.env.EXPORT_DIR!;
  mkdirSync(dir, { recursive: true });
  for (const p of [tipOnce(), branchAfterTip(), nested(), flowerTrip(), bothSides(), branchInBranch(), curves(), adaptive()]) {
    writeFileSync(join(dir, `${p.name}.java`), exportOpMode(p));
  }
  // Sections on their own, each pasted into an empty OpMode as its comment says.
  const trip = { ...newStep(newProject("T"), "section"), children: [...tipOnce().steps, ...flowerTrip().steps.slice(1, 5)] } as Step;
  for (const [name, section] of [["SectionHost", nested().steps[1]!], ["SectionPoses", trip]] as const) {
    const host = insertStep(newProject(name), null, null, 0, section);
    const { method, callLines } = exportSection(host, section.id), empty = exportOpMode(newProject(name)), end = empty.lastIndexOf("}");
    const at = empty.indexOf("auto.addAction(delayBeforeStart);");
    expect(at).toBeGreaterThan(0);
    const pasted = `${empty.slice(0, end)}\n${method}\n}\n`, to = pasted.indexOf("\n", at) + 1;
    writeFileSync(join(dir, `${name}.java`), `${pasted.slice(0, to)}${callLines}\n${pasted.slice(to)}`);
  }
});
