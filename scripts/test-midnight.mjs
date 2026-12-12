// Runs the whole test suite with the clock at 00:05 UTC today (just after the date changes), then at 23:58, because
// terms, licences and invoices are dated by calendar day and a test that sends something a few minutes into the past
// breaks at the boundary. Usage: npm run test:midnight   (see tests/support/fake-clock.cjs)
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const day = new Date().toISOString().slice(0, 10);
for (const time of ["00:05:00", "23:58:00"]) {
  console.log(`\n=== suite with the clock at ${day} ${time} UTC ===`);
  const r = spawnSync("npm", ["test"], { stdio: "inherit", env: { ...process.env, FFC_TEST_NOW: `${day}T${time}Z`, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${fileURLToPath(new URL("../tests/support/fake-clock.cjs", import.meta.url))}`.trim() } });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
