/* eslint-disable @typescript-eslint/no-require-imports */
// Break glass: the only admin lost their authenticator and backup codes. Audited. Usage:
//   node --env-file=<temp env file for that database> node_modules/tsx/dist/cli.mjs scripts/reset-2fa.cts <email>
const { eq } = require("drizzle-orm");
const { db } = require("../src/db");
const { user } = require("../src/db/schema");
const { resetTwoFactor } = require("../src/lib/staff");

async function main() {
  const email = (process.argv[2] ?? "").toLowerCase();
  if (!email) { console.error("usage: reset-2fa <email>"); process.exit(1); }
  const [u] = await db().select({ id: user.id }).from(user).where(eq(user.email, email));
  const r = u ? await resetTwoFactor(u.id, "cli:reset-2fa", "") : "not_found";
  console.log(r === "ok" ? "Two-step sign-in removed. They set it up again at next sign-in." : "No user with that email.");
  process.exit(r === "ok" ? 0 : 1);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
