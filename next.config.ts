import type { NextConfig } from "next";
import { assertHashSaltSet, assertNoAuthFlagSafe } from "./src/lib/mode";

assertNoAuthFlagSafe();
assertHashSaltSet();

const nextConfig: NextConfig = {
  // Dev server only: extra origins allowed to load dev assets (e.g. a Tailscale address).
  // Set FFC_DEV_ORIGINS in .env.development.local (gitignored), comma-separated. No effect in production.
  allowedDevOrigins: (process.env.FFC_DEV_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
};

export default nextConfig;
