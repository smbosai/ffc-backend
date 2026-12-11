// "No lost leads": checks that run every minute and tell staff when something has stopped. Alerts carry lead ids and
// counts only, never a name, number or anything a person told us. One alert per condition per hour.
import { deliver } from "../alerts/notifier";
import { routingRecords } from "../routing/router";
import { localTime } from "../routing/schedule";
import { store } from "../store";
import { beatState, dailyCronsOnly, opsGet, opsSet } from "./state";

export interface OpsSettings { open: string; close: string; weekends: boolean; quietOn: boolean; quietHours: number; unassignedMinutes: number; spamPercent: number; intakeErrors: number }
export const DEFAULT_OPS: OpsSettings = { open: "09:00", close: "18:00", weekends: false, quietOn: false, quietHours: 6, unassignedMinutes: 15, spamPercent: 40, intakeErrors: 5 };
export const OPS_TZ = "America/New_York";
export const opsSettings = async (): Promise<OpsSettings> => ({ ...DEFAULT_OPS, ...(await opsGet<Partial<OpsSettings>>("settings")) });

const RANGES = { quietHours: [1, 72], unassignedMinutes: [5, 240], spamPercent: [5, 100], intakeErrors: [2, 100] } as const;
export async function saveOpsSettings(body: unknown): Promise<OpsSettings | null> {
  const b = (body ?? {}) as Record<string, unknown>;
  const time = (v: unknown) => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : "");
  const out = { open: time(b.open), close: time(b.close), weekends: b.weekends === true, quietOn: b.quietOn === true } as OpsSettings;
  if (!out.open || !out.close || out.open >= out.close) return null;
  for (const [k, [min, max]] of Object.entries(RANGES) as [keyof typeof RANGES, readonly [number, number]][]) {
    const n = Number(b[k]);
    if (!Number.isInteger(n) || n < min || n > max) return null;
    out[k] = n;
  }
  await opsSet("settings", out);
  return out;
}

export function isOpen(now: number, s: OpsSettings) {
  const t = localTime(now, OPS_TZ);
  return (s.weekends || (t.day !== 0 && t.day !== 6)) && t.time >= s.open && t.time < s.close;
}
const STEP = 5 * 60_000;
/** Business minutes from `from` to `now`, in 5-minute steps, looking back at most two weeks. */
export function businessMinutes(from: number, now: number, s: OpsSettings) {
  let n = 0;
  for (let t = Math.max(from, now - 14 * 86_400_000); t + STEP <= now; t += STEP) if (isOpen(t, s)) n += 5;
  return n;
}

export interface Problem { condition: string; text: string }

export async function problems(now = Date.now()): Promise<Problem[]> {
  const s = await opsSettings(), out: Problem[] = [];
  if (!dailyCronsOnly() && (await beatState("sweep", now)) === "stalled") out.push({ condition: "sweeper_stalled", text: "The sweeper has not run for more than 3 minutes: waiting leads and firm reminders are not moving." });
  const leads = await store.list({});
  const site = leads.filter((l) => l.source.channel === "website");
  const ago = (iso: string) => now - Date.parse(iso);

  const recent = site.filter((l) => ago(l.createdAt) < 14 * 86_400_000);
  const last = recent.map((l) => Date.parse(l.createdAt)).sort((a, b) => b - a)[0];
  if (s.quietOn && isOpen(now, s) && last && businessMinutes(last, now, s) >= s.quietHours * 60)
    out.push({ condition: "no_website_leads", text: `No website request for ${s.quietHours} business hours, though there were some in the past two weeks. Send a test request.` });

  if (isOpen(now, s)) {
    const waiting: string[] = [];
    // Untouched: still "New", sent to no firm, nothing written by staff, and not being held on purpose until firms open.
    // Older than a week is a backlog, not an alarm.
    const held = new Set(routingRecords().filter((r) => r.retryAt && Date.parse(r.retryAt) > now).map((r) => r.leadId));
    const worked = async (id: string) => (await store.referrals(id)).length > 0 || (await store.audit(id)).some((e) => e.action === "note.added" && !/^(system:|ai$|ai:|intake$)/.test(e.actor));
    for (const l of leads.filter((x) => x.status === "new" && !held.has(x.id) && !x.spamSuspect && !x.duplicateOf && x.source.channel !== "manual" && ago(x.createdAt) < 7 * 86_400_000))
      if (businessMinutes(Date.parse(l.createdAt), now, s) >= s.unassignedMinutes && !(await worked(l.id))) waiting.push(l.id);
    if (waiting.length) out.push({ condition: "lead_unassigned", text: `${waiting.length} new ${waiting.length === 1 ? "lead has" : "leads have"} waited over ${s.unassignedMinutes} minutes with nobody on it: ${waiting.slice(0, 5).join(", ")}${waiting.length > 5 ? "…" : ""}` });
  }

  const day = site.filter((l) => ago(l.createdAt) < 86_400_000), held = day.filter((l) => l.spamSuspect).length;
  if (day.length >= 5 && (held * 100) / day.length > s.spamPercent)
    out.push({ condition: "spam_rate", text: `${held} of the last ${day.length} website requests (24 h) are held as possible spam. Check the held ones for real people.` });
  return out;
}

// If the database is what is broken, the once-an-hour rule still has to hold.
const g = globalThis as unknown as { __ffcAlerted?: Map<string, number> };
async function firstThisHour(condition: string) {
  try { return await store.allow(`ops:alert:${condition}`, 1, 3600); } catch {
    const seen = (g.__ffcAlerted ??= new Map()), at = seen.get(condition) ?? 0;
    if (Date.now() - at < 3_600_000) return false;
    seen.set(condition, Date.now());
    return true;
  }
}

/** A real email, only when all three are set. Everything else about alerts works without them. */
async function email(text: string) {
  const key = process.env.RESEND_API_KEY, to = process.env.FFC_OPS_ALERT_EMAIL, from = process.env.FFC_OPS_ALERT_FROM;
  if (!key || !to || !from) return;
  const res = await fetch("https://api.resend.com/emails", { method: "POST", signal: AbortSignal.timeout(5000), headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ from, to, subject: "FaultFreeClaims alert", text }) });
  if (!res.ok) console.error("!!! ops: the alert email was refused", res.status);
}

export interface Alert extends Problem { at: string }
export const recentAlerts = async () => (await opsGet<Alert[]>("alerts")) ?? [];

export async function raise(p: Problem, now = Date.now()): Promise<boolean> {
  if (!(await firstThisHour(p.condition))) return false;
  console.error(`!!! ops alert: ${p.condition}`);
  const text = `FaultFreeClaims: ${p.text}`;
  // Each on its own: a database that is down must not stop the email about it.
  await Promise.allSettled([
    deliver({ channel: "email", to: "FFC staff", text }, { audience: "staff", attorneyId: "", kind: "staff_alert", referralId: "" }, now),
    email(text),
    recentAlerts().then((list) => opsSet("alerts", [{ ...p, at: new Date(now).toISOString() }, ...list].slice(0, 50))),
  ]);
  return true;
}

export async function runChecks(now = Date.now()) {
  const found = await problems(now);
  let sent = 0;
  for (const p of found) if (await raise(p, now)) sent++;
  return { found: found.map((p) => p.condition), sent };
}

export interface Unauthenticated { hour: string; count: number }
const u = globalThis as unknown as { __ffcUnauth?: Unauthenticated & { written: number } };
/** Intake calls with a wrong secret, this hour. Information for /ops only; written at most once a minute. Never throws. */
export async function noteUnauthenticated(now = Date.now()) {
  const hour = new Date(now).toISOString().slice(0, 13);
  const s = u.__ffcUnauth?.hour === hour ? u.__ffcUnauth : (u.__ffcUnauth = { hour, count: 0, written: 0 });
  s.count++;
  if (now - s.written < 60_000) return;
  s.written = now;
  try { await opsSet("unauthenticated", { hour, count: s.count }); } catch { /* information only */ }
}
export async function rejectedThisHour(now = Date.now()) {
  const hour = new Date(now).toISOString().slice(0, 13);
  const saved = await opsGet<Unauthenticated>("unauthenticated");
  return Math.max(saved?.hour === hour ? saved.count : 0, u.__ffcUnauth?.hour === hour ? u.__ffcUnauth.count : 0);
}

/** Called for each authenticated website request we could not take. Never throws. */
export async function noteIntakeError() {
  try {
    const limit = (await opsSettings().catch(() => DEFAULT_OPS)).intakeErrors;
    const under = await store.allow("ops:intake-errors", limit - 1, 600).catch(() => false);
    if (!under) await raise({ condition: "intake_errors", text: `${limit} or more website requests failed within 10 minutes (or the database could not be reached). Check the website's lead email and the app logs.` });
  } catch { console.error("!!! ops: could not record an intake error"); }
}
