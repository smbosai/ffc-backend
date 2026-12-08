// Create a staff user. Usage:
//   node --env-file=<path to .env> node_modules/tsx/dist/cli.mjs scripts/create-staff.cts
// Reads STAFF_EMAIL / STAFF_NAME / STAFF_PASSWORD (and optional STAFF_ROLE = admin|agent, default agent)
// from the environment, or prompts. Nothing is hard-coded.
import { createInterface } from "node:readline/promises";
import { makeAuth } from "../src/lib/auth";

async function ask(q: string, hidden = false): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = () => {};
  const a = await rl.question(q);
  rl.close();
  if (hidden) console.log();
  return a.trim();
}

async function main() {
const email = process.env.STAFF_EMAIL || (await ask("Staff email: "));
const name = process.env.STAFF_NAME || (await ask("Name: "));
const password = process.env.STAFF_PASSWORD || (await ask("Password (min 12 chars): ", true));
if (password.length < 12) { console.error("Password must be at least 12 characters."); process.exit(1); }

const res = await makeAuth({ allowSignUp: true }).api.signUpEmail({ body: { email, name, password } });
const role = process.env.STAFF_ROLE === "admin" ? "admin" : "agent";
  if (role === "admin") {
    const { changeRole } = await import("../src/lib/staff");
    await changeRole(email, role, "cli:create-staff");
  }
  console.log("Created staff user", res.user.id, "role", role);
process.exit(0);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
