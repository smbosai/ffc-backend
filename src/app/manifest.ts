import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "FaultFreeClaims Leads",
    short_name: "FFC Leads",
    description: "Lead inbox for FaultFreeClaims staff",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#0f3d5e",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
