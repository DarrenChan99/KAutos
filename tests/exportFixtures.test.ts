// @ts-nocheck -- node builtins; no @types/node in this project and the file only runs under vitest
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";
import { exportOpMode } from "../src/export/java";
import { branchAfterTip, nested, tipOnce } from "./fixtures/projects";

// Not a real test: dumps fixture Java for `npm run compile-check`. Run with EXPORT_DIR=<dir>.
test.skipIf(!process.env.EXPORT_DIR)("write export fixtures", () => {
  const dir = process.env.EXPORT_DIR!;
  mkdirSync(dir, { recursive: true });
  for (const p of [tipOnce(), branchAfterTip(), nested()]) {
    writeFileSync(join(dir, `${p.name}.java`), exportOpMode(p));
  }
});
