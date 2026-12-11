import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import pkg from "../package.json";

// PGlite is a whole Postgres in WebAssembly, for tests only. It must never ship.
const TEST_ONLY = "@electric-sql/pglite";
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));

test("test-only packages are dev dependencies, pinned, and never imported by the app", () => {
  assert.equal((pkg.devDependencies as Record<string, string>)[TEST_ONLY], "0.6.3");
  assert.equal(TEST_ONLY in pkg.dependencies, false);
  const root = join(__dirname, "..");
  const shipped = [...files(join(root, "src")), ...files(join(root, "scripts")), join(root, "next.config.ts"), join(root, "drizzle.config.ts")];
  assert.deepEqual(shipped.filter((f) => /\.(m|c)?[jt]sx?$/.test(f) && readFileSync(f, "utf8").includes("pglite")), []);
});
