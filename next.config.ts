import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev server only: lets Carlos follow along over Tailscale. No effect on production.
  allowedDevOrigins: ["100.67.202.65", "localhost-0.tail013862.ts.net", "*.tail013862.ts.net"],
};

export default nextConfig;
