import type { CapacitorConfig } from "@capacitor/cli";

// The native shell is a thin wrapper that loads the HOSTED leads app. The URL comes from the environment at
// `cap sync` time (never hardcoded): FFC_LEADS_APP_URL=https://<hosted leads app>. See MOBILE.md.
const url = process.env.FFC_LEADS_APP_URL?.trim();
if (url && !/^https:\/\/[^/]+\/?$/.test(url)) {
  throw new Error("FFC_LEADS_APP_URL must be an https origin such as https://leads.example.com (no path, no http).");
}
if (!url) console.warn("[capacitor] FFC_LEADS_APP_URL is not set: the shell will show mobile/www/index.html (not configured) instead of the app.");

const config: CapacitorConfig = {
  appId: "com.faultfreeclaims.leads", // placeholder bundle id: confirm with ffc-main/Carlos before any store work
  appName: "FFC Leads",
  webDir: "mobile/www",
  ios: { path: "mobile/ios", contentInset: "automatic" },
  android: { path: "mobile/android", allowMixedContent: false },
  server: url
    ? { url: url.replace(/\/$/, ""), cleartext: false, allowNavigation: [new URL(url).host] }
    : undefined,
  plugins: {
    SplashScreen: { launchAutoHide: true, launchShowDuration: 1200, backgroundColor: "#0f3d5e", showSpinner: false },
  },
};

export default config;
