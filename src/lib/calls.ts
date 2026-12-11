// Where phone calls came from, as reported by CallRail (docs/callrail.md). Kept per call: when, which channel, our
// tracking number, campaign, answered, length, a keyed hash of the caller's number and its last four digits. Never the
// full number, name, recording, transcript, keywords or click id: those are not even read out of the payload.
import { createHmac, timingSafeEqual } from "node:crypto";
import { keyedHash } from "./consent-proof";
import type { Lead } from "./types";

export const CALL_CHANNELS = ["lsa", "google_ads", "meta", "organic", "gbp", "other"] as const;
export type CallChannel = (typeof CALL_CHANNELS)[number];
export interface Call { id: string; at: string; channel: CallChannel; trackingNumber: string; campaign: string; answered: boolean; seconds: number; callerHash: string; last4: string }
export interface TrackingNumber { number: string; channel: CallChannel }
export const MATCH_DAYS = 30;

// SAMPLE MODE ONLY for now: the database step gives these tables.
const g = globalThis as unknown as { __ffcCalls?: { calls: Map<string, Call>; numbers: TrackingNumber[] } };
const state = () => (g.__ffcCalls ??= { calls: new Map(), numbers: [] });
export const allCalls = (): Call[] => [...state().calls.values()].sort((a, b) => a.at.localeCompare(b.at));
export const trackingNumbers = () => state().numbers;

const digits = (v: unknown) => (typeof v === "string" ? v.replace(/\D/g, "").slice(-10) : "");
export const callerHash = (phone: string) => (digits(phone).length === 10 ? keyedHash(`call|${digits(phone)}`) : "");

export function saveTrackingNumbers(body: unknown): TrackingNumber[] | null {
  const list = (body as { numbers?: unknown } | null)?.numbers;
  if (!Array.isArray(list) || list.length > 200) return null;
  const out = list.map((n) => ({ number: digits(n?.number), channel: CALL_CHANNELS.find((c) => c === n?.channel)! }));
  if (out.some((n) => n.number.length !== 10 || !n.channel) || new Set(out.map((n) => n.number)).size !== out.length) return null;
  return (state().numbers = out);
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
export function channelFor(p: Record<string, unknown>): CallChannel {
  const known = state().numbers.find((n) => n.number === digits(p.tracking_phone_number));
  if (known) return known.channel;
  const source = [p.source, p.source_name, p.callsource, p.utm_source].map(text).join(" ").toLowerCase();
  const paid = /cpc|ppc|paid|adwords|google[ _]?ads/.test(`${source} ${text(p.utm_medium).toLowerCase()}`);
  if (/local[ _]?services|\blsa\b/.test(source)) return "lsa";
  if (/business[ _]?profile|my[ _]?business|\bgbp\b|\bgmb\b/.test(source)) return "gbp";
  if (text(p.gclid) || (paid && /google|adwords/.test(source))) return "google_ads";
  if (paid && /facebook|instagram|meta/.test(source)) return "meta";
  return /organic/.test(source) ? "organic" : "other";
}

export function recordCall(p: Record<string, unknown>): { result: "saved"; call: Call } | { result: "duplicate" | "ignored" | "invalid" } {
  const id = typeof p.id === "number" ? String(p.id) : text(p.id); // their docs show both
  const started = Date.parse(text(p.start_time));
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || Number.isNaN(started)) return { result: "invalid" };
  if (text(p.direction) && text(p.direction) !== "inbound") return { result: "ignored" };
  if (state().calls.has(id)) return { result: "duplicate" };
  const caller = digits(p.customer_phone_number);
  const call: Call = {
    id, at: new Date(started).toISOString(), channel: channelFor(p), trackingNumber: digits(p.tracking_phone_number),
    campaign: text(p.campaign || p.utm_campaign).slice(0, 80), answered: p.answered === true, seconds: Math.max(0, Math.round(Number(p.duration) || 0)),
    callerHash: callerHash(caller), last4: caller.length === 10 ? caller.slice(-4) : "",
  };
  state().calls.set(id, call);
  return { result: "saved", call };
}

/** The same number, with the lead made up to 30 days before the call or after it (staff often type it in afterwards). */
export const callIsFrom = (c: Call, l: Pick<Lead, "phone" | "createdAt">) =>
  Boolean(c.callerHash) && c.callerHash === callerHash(l.phone) && Math.abs(Date.parse(l.createdAt) - Date.parse(c.at)) <= MATCH_DAYS * 86_400_000;

/** Deletion on request: their calls stay in the counts, with nothing left that points to them. */
export function forgetCaller(phone: string) {
  const hash = callerHash(phone);
  if (hash) for (const c of state().calls.values()) if (c.callerHash === hash) { c.callerHash = ""; c.last4 = ""; }
}
