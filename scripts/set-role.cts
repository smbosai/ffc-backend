/* eslint-disable @typescript-eslint/no-require-imports */
// Set a staff user's app role (audited; the last admin cannot be demoted). Usage:
//   node --env-file=<temp env file for that database> node_modules/tsx/dist/cli.mjs scripts/set-role.cts <email> <admin|agent>
const { changeRole } = require("../src/lib/staff");

async function main() {
  const [email, role] = process.argv.slice(2);
  if (!email || (role !== "admin" && role !== "agent")) { console.error("usage: set-role <email> <admin|agent>"); process.exit(1); }
  const r = await changeRole(email, role, "cli:set-role");
  console.log(r === "ok" ? `Role is now ${role}.` : r === "last_admin" ? "Refused: that is the last admin." : "No user with that email.");
  process.exit(r === "ok" ? 0 : 1);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
