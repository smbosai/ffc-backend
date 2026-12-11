// Go-live smoke test: one fake request through the PUBLIC website form, then proof it reached the leads app (and not
// the fallback mailbox), then the app's health. Prints PASS or FAIL per step and exits 1 on any FAIL. No secrets or
// personal details are printed.
//
//   FFC_SMOKE_SITE_URL=https://faultfreeclaims.com FFC_SMOKE_APP_URL=https://<leads app> FFC_SMOKE_TOKEN=… node scripts/smoke.mjs
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const base = (v) => (v ?? "").trim().replace(/\/+$/, "");
const safe = (u) => /^https:\/\//i.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(u);

export async function smoke(env, { fetchImpl = fetch, log = console.log, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const site = base(env.FFC_SMOKE_SITE_URL), app = base(env.FFC_SMOKE_APP_URL), token = (env.FFC_SMOKE_TOKEN ?? "").trim();
  if (!safe(site) || !safe(app) || token.length < 32) {
    log("FAIL  settings: need FFC_SMOKE_SITE_URL and FFC_SMOKE_APP_URL (https) and FFC_SMOKE_TOKEN (32+ characters)");
    return 1;
  }
  let failed = 0;
  const step = (ok, name, why = "") => { if (!ok) failed = 1; log(`${ok ? "PASS" : "FAIL"}  ${name}${why ? `: ${why}` : ""}`); };
  const call = async (url, init) => {
    try {
      const res = await fetchImpl(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(30_000) });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    } catch { return { status: 0, body: {} }; }
  };

  const health = await call(`${app}/api/v1/health`);
  if (health.status === 404) log("SKIP  app health: this version has no health address yet");
  else step(health.status === 200 && health.body.ok === true, "app health", health.status === 200 ? "" : `status ${health.status}`);

  const submissionId = `smoke-${randomUUID()}`;
  const sent = await call(`${site}/api/lead`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-ffc-smoke": token },
    body: JSON.stringify({ name: "Smoke Test", phone: "(555) 010-0000", accidentType: "Car Accidents", consent: true, submissionId, smoke: token, source: { lang: "en", state: "FL", url: `${site}/get-started` } }),
  });
  step(sent.status === 200 && sent.body.ok === true, "website accepted the form", sent.status === 200 ? "" : `status ${sent.status}`);

  let seen = { status: 0, body: {} };
  for (let i = 0; i < 5; i++) {
    seen = await call(`${app}/api/v1/smoke?submission=${submissionId}`, { headers: { "x-ffc-smoke": token } });
    if (seen.body.found) break;
    await sleep(2000);
  }
  step(seen.body.found === true, "the lead is in the leads app",
    seen.body.found ? "" : seen.status === 404 ? "the app does not accept the smoke token (FFC_SMOKE_TOKEN there?)" : "NOT saved. Check the fallback mailbox for “Smoke Test” and the website's intake settings");
  if (seen.body.found) step(seen.body.status === "closed_lost", "it was closed as a test", seen.body.status === "closed_lost" ? "" : `status is ${seen.body.status}`);
  log(failed ? "RESULT: FAIL" : "RESULT: PASS");
  return failed;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = await smoke(process.env);
