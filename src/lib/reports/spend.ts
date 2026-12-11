// What advertising cost, entered by an admin per month and channel, set against the cases it brought. Missing spend is
// null all the way to the screen: it is never shown, or divided, as $0.
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, withTxDb } from "../../db";
import { adSpend, auditEvents } from "../../db/schema";
import type { Call, CallChannel } from "../calls";
import { usingDatabase } from "../mode";
import { store } from "../store";
import type { Lead } from "../types";
import { caseFacts, type CaseRow } from "./sources";

export const AD_CHANNELS = ["google_ads", "meta", "lsa", "other"] as const;
export type AdChannel = (typeof AD_CHANNELS)[number];
export interface Spend { id: string; month: string; channel: AdChannel; campaign: string; cents: number }

// A database table in database mode, memory with sample data. Every change and its audit row go together.
const g = globalThis as unknown as { __ffcSpend?: Spend[] };
const memory = () => (g.__ffcSpend ??= []);
const toSpend = (r: typeof adSpend.$inferSelect): Spend => ({ id: r.id, month: r.month, channel: r.channel as AdChannel, campaign: r.campaign, cents: r.cents });
const order = (a: Spend, b: Spend) => b.month.localeCompare(a.month) || a.channel.localeCompare(b.channel) || a.campaign.localeCompare(b.campaign);
export async function spendEntries(): Promise<Spend[]> {
  const rows = usingDatabase() ? (await db().select().from(adSpend)).map(toSpend) : [...memory()];
  return rows.sort(order);
}

const detail = (s: Omit<Spend, "id">) => ({ month: s.month, channel: s.channel as string, campaign: s.campaign || "(none)", amount: (s.cents / 100).toFixed(2) });
const dollars = (cents: number) => (cents / 100).toFixed(2);

/** One amount per month, channel and campaign: saving the same three again replaces it. Null = not valid. */
export async function saveSpend(body: unknown, actor: string): Promise<Spend | null> {
  const b = (body ?? {}) as Record<string, unknown>;
  const month = typeof b.month === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(b.month) ? b.month : "";
  const channel = AD_CHANNELS.find((c) => c === b.channel);
  const campaign = typeof b.campaign === "string" ? b.campaign.trim().slice(0, 80) : "";
  const amount = typeof b.amount === "string" ? b.amount.trim() : "";
  if (!month || !channel || !/^\d{1,8}(\.\d{1,2})?$/.test(amount) || !Number(amount)) return null;
  const cents = Math.round(Number(amount) * 100), campaignKey = campaign.toLowerCase();
  const event = (entry: Spend, was: number | null) => ({ leadId: null, actor, action: "spend.saved" as const, detail: { ...detail(entry), ...(was === null ? {} : { was: dollars(was) }) } });
  if (!usingDatabase()) {
    const old = memory().find((s) => s.month === month && s.channel === channel && s.campaign.toLowerCase() === campaignKey);
    const was = old?.cents ?? null;
    const entry = old ? Object.assign(old, { cents }) : { id: randomUUID(), month, channel, campaign, cents };
    if (!old) memory().push(entry);
    await store.record(event(entry, was));
    return entry;
  }
  return withTxDb((d) => d.transaction(async (tx) => {
    const same = and(eq(adSpend.month, month), eq(adSpend.channel, channel), eq(adSpend.campaignKey, campaignKey));
    const [old] = await tx.select().from(adSpend).where(same);
    const [row] = await tx.insert(adSpend).values({ month, channel, campaign, campaignKey, cents })
      .onConflictDoUpdate({ target: [adSpend.month, adSpend.channel, adSpend.campaignKey], set: { cents } }).returning();
    await tx.insert(auditEvents).values(event(toSpend(row), old?.cents ?? null));
    return toSpend(row);
  }));
}

export async function removeSpend(id: string, actor: string): Promise<boolean> {
  const event = (s: Spend) => ({ leadId: null, actor, action: "spend.removed" as const, detail: detail(s) });
  if (!usingDatabase()) {
    const i = memory().findIndex((s) => s.id === id);
    if (i < 0) return false;
    await store.record(event(memory().splice(i, 1)[0]));
    return true;
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  return withTxDb((d) => d.transaction(async (tx) => {
    const [gone] = await tx.delete(adSpend).where(eq(adSpend.id, id)).returning();
    if (gone) await tx.insert(auditEvents).values(event(toSpend(gone)));
    return Boolean(gone);
  }));
}

/** Which ad budget brought this person, or null (not from an ad, or we cannot tell: calls and staff entries). */
export function adChannel(l: Lead): AdChannel | null {
  if (l.source.channel !== "website") return null;
  const u = l.source.utm, source = (u.utm_source ?? "").toLowerCase(), paid = /^(cpc|ppc|paid.*|display|ads?)$/.test((u.utm_medium ?? "").toLowerCase());
  if (/^(lsa|localservices|local_services|google_lsa)$/.test(source)) return "lsa";
  if (u.gclid || u.gbraid || u.wbraid || (paid && /google/.test(source))) return "google_ads";
  if (paid && (/facebook|instagram|meta|^(fb|ig)$/.test(source) || u.fbclid)) return "meta"; // fbclid alone is also on unpaid shares
  return paid ? "other" : null;
}

const monthOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).format(new Date(iso)).slice(0, 7);

export interface CostRow {
  month: string; channel: AdChannel;
  calls: number; // tracked calls on this channel that month, matched to a lead or not
  leads: number; qualified: number; acknowledged: number; signed: number; revenueCents: number;
  spendCents: number | null; // null = no spend entered
  perLeadCents: number | null; perQualifiedCents: number | null; perAcknowledgedCents: number | null; perSignedCents: number | null;
  netCents: number | null; // billed fees minus spend
}

const fromCall = (c: CallChannel): AdChannel | null => (c === "lsa" || c === "google_ads" || c === "meta" ? c : null); // "other" is not known to be paid

/** By the month the person arrived: this month's spend against the cases it brought, however long they took. */
export function costReport(rows: CaseRow[], spend: Spend[], calls: Call[] = [], billing = true): CostRow[] {
  const table = new Map<string, CostRow>();
  const row = (month: string, channel: AdChannel) => {
    const key = `${month}|${channel}`;
    let r = table.get(key);
    if (!r) table.set(key, (r = { month, channel, calls: 0, leads: 0, qualified: 0, acknowledged: 0, signed: 0, revenueCents: 0, spendCents: null, perLeadCents: null, perQualifiedCents: null, perAcknowledgedCents: null, perSignedCents: null, netCents: null }));
    return r;
  };
  for (const c of calls) { const channel = fromCall(c.channel); if (channel) row(monthOf(c.at), channel).calls++; }
  for (const c of caseFacts(rows, calls)) {
    const channel = c.call ? fromCall(c.call.channel) : adChannel(c.head);
    if (!channel) continue;
    const r = row(monthOf(c.call?.at ?? c.head.createdAt), channel);
    r.leads++; r.qualified += Number(c.qualified); r.acknowledged += Number(c.acknowledged); r.signed += Number(c.signed); r.revenueCents += c.billedCents;
  }
  for (const s of spend) { const r = row(s.month, s.channel); r.spendCents = (r.spendCents ?? 0) + s.cents; }
  for (const r of table.values()) {
    if (r.spendCents === null) continue;
    const per = (n: number) => (n ? Math.round(r.spendCents! / n) : null);
    Object.assign(r, { perLeadCents: per(r.leads), perQualifiedCents: per(r.qualified), perAcknowledgedCents: per(r.acknowledged), perSignedCents: per(r.signed), netCents: billing ? r.revenueCents - r.spendCents : null });
  }
  return [...table.values()].sort((a, b) => b.month.localeCompare(a.month) || AD_CHANNELS.indexOf(a.channel) - AD_CHANNELS.indexOf(b.channel));
}
