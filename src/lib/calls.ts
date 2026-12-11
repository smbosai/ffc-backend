// Where phone calls came from, as reported by CallRail (docs/callrail.md). Kept per call: when, which channel, our
// tracking number, campaign, answered, length, a keyed hash of the caller's number and its last four digits. Never the
// full number, name, recording, transcript, keywords or click id: those are not even read out of the payload.
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq, lt, ne, or } from "drizzle-orm";
import { db, withTxDb } from "../db";
import { auditEvents, calls as table, trackingNumbers as numbersTable } from "../db/schema";
import { keyedHash } from "./consent-proof";
import { usingDatabase } from "./mode";
import type { Lead } from "./types";

export const CALL_CHANNELS = ["lsa", "google_ads", "meta", "organic", "gbp", "other"] as const;
export type CallChannel = (typeof CALL_CHANNELS)[number];
export interface Call { id: string; at: string; channel: CallChannel; trackingNumber: string; campaign: string; answered: boolean; seconds: number; callerHash: string; last4: string }
export interface TrackingNumber { number: string; channel: CallChannel }
export const MATCH_DAYS = 30;

// Database tables in database mode, memory with sample data.
const g = globalThis as unknown as { __ffcCalls?: { calls: Map<string, Call>; numbers: TrackingNumber[] } };
const state = () => (g.__ffcCalls ??= { calls: new Map(), numbers: [] });

const toCall = (r: typeof table.$inferSelect): Call => ({ ...r, at: r.at.toISOString(), channel: r.channel as CallChannel });
export async function allCalls(): Promise<Call[]> {
  if (!usingDatabase()) return [...state().calls.values()].sort((a, b) => a.at.localeCompare(b.at));
  return (await db().select().from(table).orderBy(asc(table.at))).map(toCall);
}
export async function trackingNumbers(): Promise<TrackingNumber[]> {
  if (!usingDatabase()) return state().numbers;
  return (await db().select().from(numbersTable).orderBy(asc(numbersTable.number))) as TrackingNumber[];
}

const digits = (v: unknown) => (typeof v === "string" ? v.replace(/\D/g, "").slice(-10) : "");
export const callerHash = (phone: string) => (digits(phone).length === 10 ? keyedHash(`call|${digits(phone)}`) : "");

/** Replaces the whole table; the change and its audit row go together. Null = not a valid list. */
export async function saveTrackingNumbers(body: unknown, actor: string): Promise<TrackingNumber[] | null> {
  const list = (body as { numbers?: unknown } | null)?.numbers;
  if (!Array.isArray(list) || list.length > 200) return null;
  const out = list.map((n) => ({ number: digits(n?.number), channel: CALL_CHANNELS.find((c) => c === n?.channel)! }));
  if (out.some((n) => n.number.length !== 10 || !n.channel) || new Set(out.map((n) => n.number)).size !== out.length) return null;
  const event = { leadId: null, actor, action: "call.numbers_saved" as const, detail: Object.fromEntries(out.map((n) => [n.number, n.channel as string])) };
  if (!usingDatabase()) {
    state().numbers = out;
    // Loaded here: the database store imports this file, so a top-level import of the store would be a circle.
    await (await import("./store")).store.record(event);
  } else {
    await withTxDb((d) => d.transaction(async (tx) => {
      await tx.delete(numbersTable);
      if (out.length) await tx.insert(numbersTable).values(out);
      await tx.insert(auditEvents).values(event);
    }));
  }
  return out;
}

/** CallRail's `Signature-256`: Base64 HMAC-SHA256 of the raw body with the company's signing key. No key = nothing passes. */
export function validSignature(raw: string, signature: string): boolean {
  const key = process.env.FFC_CALLRAIL_SIGNING_KEY;
  if (!key || !signature) return false;
  const want = Buffer.from(createHmac("sha256", key).update(raw, "utf8").digest("base64")), got = Buffer.from(signature);
  return got.length === want.length && timingSafeEqual(got, want);
}

/**
 * The signed body carries `timestamp`. The window is wide on purpose: CallRail never resends and may deliver 20 minutes
 * after a long call, and a replay inside the window changes nothing (one record per call id).
 */
export function fresh(timestamp: unknown, now = Date.now()): boolean {
  const t = typeof timestamp === "string" ? Date.parse(timestamp) : NaN;
  return t > now - 24 * 3_600_000 && t < now + 5 * 60_000;
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Our own table of tracking numbers decides; the payload's hints are only for a number not in it. */
export function channelFor(p: Record<string, unknown>, numbers: TrackingNumber[]): CallChannel {
  const known = numbers.find((n) => n.number === digits(p.tracking_phone_number));
  if (known) return known.channel;
  const source = [p.source, p.source_name, p.callsource, p.utm_source].map(text).join(" ").toLowerCase();
  const paid = /cpc|ppc|paid|adwords|google[ _]?ads/.test(`${source} ${text(p.utm_medium).toLowerCase()}`);
  if (/local[ _]?services|\blsa\b/.test(source)) return "lsa";
  if (/business[ _]?profile|my[ _]?business|\bgbp\b|\bgmb\b/.test(source)) return "gbp";
  if (text(p.gclid) || (paid && /google|adwords/.test(source))) return "google_ads";
  if (paid && /facebook|instagram|meta/.test(source)) return "meta";
  return /organic/.test(source) ? "organic" : "other";
}

export async function recordCall(p: Record<string, unknown>): Promise<{ result: "saved"; call: Call } | { result: "duplicate" | "ignored" | "invalid" }> {
  const id = typeof p.id === "number" ? String(p.id) : text(p.id); // their docs show both
  const started = Date.parse(text(p.start_time));
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || Number.isNaN(started)) return { result: "invalid" };
  if (text(p.direction) && text(p.direction) !== "inbound") return { result: "ignored" };
  const caller = digits(p.customer_phone_number);
  const call: Call = {
    id, at: new Date(started).toISOString(), channel: channelFor(p, await trackingNumbers()), trackingNumber: digits(p.tracking_phone_number),
    campaign: text(p.campaign || p.utm_campaign).slice(0, 80), answered: p.answered === true, seconds: Math.max(0, Math.min(86_400, Math.round(Number(p.duration) || 0))),
    callerHash: callerHash(caller), last4: caller.length === 10 ? caller.slice(-4) : "",
  };
  if (usingDatabase()) {
    const added = await db().insert(table).values({ ...call, at: new Date(call.at) }).onConflictDoNothing().returning({ id: table.id });
    return added.length ? { result: "saved", call } : { result: "duplicate" };
  }
  if (state().calls.has(id)) return { result: "duplicate" };
  state().calls.set(id, call);
  return { result: "saved", call };
}

/** The same number, with the lead made up to 30 days before the call or after it (staff often type it in afterwards). */
export const callIsFrom = (c: Call, l: Pick<Lead, "phone" | "createdAt">) =>
  Boolean(c.callerHash) && c.callerHash === callerHash(l.phone) && Math.abs(Date.parse(l.createdAt) - Date.parse(c.at)) <= MATCH_DAYS * 86_400_000;

/** Calls grouped by caller, so matching hashes each lead once, not once per call. */
export function callIndex(calls: Call[]) {
  const by = new Map<string, Call[]>();
  for (const c of calls) if (c.callerHash) by.set(c.callerHash, [...(by.get(c.callerHash) ?? []), c]);
  return (l: Pick<Lead, "phone" | "createdAt">): Call[] => (by.size ? (by.get(callerHash(l.phone)) ?? []).filter((c) => callIsFrom(c, l)) : []);
}

/** Deletion on request: their calls stay in the counts, with nothing left that points to them. */
export async function forgetCaller(phone: string) {
  const hash = callerHash(phone);
  if (!hash) return;
  if (usingDatabase()) await db().update(table).set({ callerHash: "", last4: "" }).where(eq(table.callerHash, hash));
  else for (const c of state().calls.values()) if (c.callerHash === hash) { c.callerHash = ""; c.last4 = ""; }
}

/**
 * How long a call is kept, for tracked calls and the phone console alike: who called for FFC_CALL_NUMBER_DAYS (1 to 365,
 * else 90), the record for FFC_CALL_RECORD_MONTHS (1 to 60, else 25). [COUNSEL] to confirm.
 */
export function callCutoffs(now = Date.now()) {
  const setting = (name: string, max: number, usual: number) => { const v = Number(process.env[name]); return Number.isInteger(v) && v >= 1 && v <= max ? v : usual; };
  const gone = new Date(now);
  gone.setUTCMonth(gone.getUTCMonth() - setting("FFC_CALL_RECORD_MONTHS", 60, 25));
  return { unnamed: new Date(now - setting("FFC_CALL_NUMBER_DAYS", 365, 90) * 86_400_000), gone };
}

/** Retention (docs/callrail.md): who called is forgotten first, the call itself much later. */
export async function purgeCalls(now = Date.now()): Promise<{ forgotten: number; deleted: number }> {
  const { unnamed, gone } = callCutoffs(now);
  if (usingDatabase()) {
    const deleted = await db().delete(table).where(lt(table.at, gone)).returning({ id: table.id });
    const forgotten = await db().update(table).set({ callerHash: "", last4: "" }).where(and(lt(table.at, unnamed), or(ne(table.callerHash, ""), ne(table.last4, "")))).returning({ id: table.id });
    return { forgotten: forgotten.length, deleted: deleted.length };
  }
  let forgotten = 0, deleted = 0;
  for (const c of [...state().calls.values()]) {
    if (c.at < gone.toISOString()) { state().calls.delete(c.id); deleted++; }
    else if (c.at < unnamed.toISOString() && (c.callerHash || c.last4)) { c.callerHash = ""; c.last4 = ""; forgotten++; }
  }
  return { forgotten, deleted };
}
