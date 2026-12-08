// Dev server that loads the workspace .env first (Next only reads .env inside this folder).
// Usage: node scripts/dev.mjs [-p 3220]   (FFC_ENV_FILE overrides the search)
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";

const file = [process.env.FFC_ENV_FILE, "../../../.env", "../.env"].filter(Boolean).find((f) => existsSync(f));
if (file) process.loadEnvFile(file); else console.warn("No workspace .env found; running on sample data.");
const args = process.argv.slice(2);
spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-H", "0.0.0.0", ...(args.length ? args : ["-p", "3220"])], { stdio: "inherit" })
  .on("exit", (c) => process.exit(c ?? 0));
