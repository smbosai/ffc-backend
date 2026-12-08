/* eslint-disable @typescript-eslint/no-require-imports */
// Usage: npx tsx scripts/eval-qualifier.cts   (runs the scripted EN/ES set against the MOCK model; no network)
const { runAll } = require("../src/lib/qualifier/eval");
const { mockModel } = require("../src/lib/qualifier/mock-model");
const cases = require("../eval/qualifier-cases.json");
(async () => {
  const res = await runAll(cases, mockModel);
  const bad = res.filter((r: { ok: boolean }) => !r.ok);
  for (const r of bad) console.log("FAIL", r.id, r.failures.join(" | "));
  const es = cases.filter((c: { lang: string }) => c.lang === "es").length;
  console.log(`${res.length - bad.length}/${res.length} passed (${es} Spanish) against the mock model`);
  process.exit(bad.length ? 1 : 0);
})();
