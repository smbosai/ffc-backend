// Dev server that loads the workspace .env first (Next only reads .env inside this folder).
// Usage: node scripts/dev.mjs [-p 3220]   (FFC_ENV_FILE overrides the search)
// FFC_SAMPLE_DATA=1 skips the .env entirely: in-memory fake data + dev login, no database.
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";

const file = process.env.FFC_SAMPLE_DATA === "1" ? undefined : [process.env.FFC_ENV_FILE, "../../../.env", "../.env"].filter(Boolean).find((f) => existsSync(f));
if (file) process.loadEnvFile(file); else console.warn("No workspace .env loaded; running on in-memory sample data.");
const args = process.argv.slice(2);
spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-H", process.env.FFC_DEV_HOST || "0.0.0.0", ...(args.length ? args : ["-p", "3220"])], { stdio: "inherit" })
  .on("exit", (c) => process.exit(c ?? 0));
