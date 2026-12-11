// What advertising cost, entered by an admin per month and channel, set against the cases it brought. Missing spend is
// null all the way to the screen: it is never shown, or divided, as $0.
import { randomUUID } from "node:crypto";
import type { Call, CallChannel } from "../calls";
import type { Lead } from "../types";
import { caseFacts, type CaseRow } from "./sources";

export const AD_CHANNELS = ["google_ads", "meta", "lsa", "other"] as const;
export type AdChannel = (typeof AD_CHANNELS)[number];
export interface Spend { id: string; month: string; channel: AdChannel; campaign: string; cents: number }

// SAMPLE MODE ONLY for now: the database step gives this a table.
const g = globalThis as unknown as { __ffcSpend?: Spend[] };
const all = () => (g.__ffcSpend ??= []);
export const spendEntries = (): Spend[] => [...all()].sort((a, b) => b.month.localeCompare(a.month) || a.channel.localeCompare(b.channel) || a.campaign.localeCompare(b.campaign));

/** One amount per month, channel and campaign: saving the same three again replaces it, so nothing is counted twice. */
export function saveSpend(body: unknown): { entry: Spend; previousCents: number | null } | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const month = typeof b.month === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(b.month) ? b.month : "";
  const channel = AD_CHANNELS.find((c) => c === b.channel);
  const campaign = typeof b.campaign === "string" ? b.campaign.trim().slice(0, 80) : "";
  const amount = typeof b.amount === "string" ? b.amount.trim() : "";
  if (!month || !channel || !/^\d{1,8}(\.\d{1,2})?$/.test(amount) || !Number(amount)) return null;
  const cents = Math.round(Number(amount) * 100);
  const old = all().find((s) => s.month === month && s.channel === channel && s.campaign.toLowerCase() === campaign.toLowerCase());
  const previousCents = old?.cents ?? null;
  const entry = old ? Object.assign(old, { cents }) : { id: randomUUID(), month, channel, campaign, cents };
  if (!old) all().push(entry);
  return { entry, previousCents };
}
export function removeSpend(id: string): Spend | null {
  const i = all().findIndex((s) => s.id === id);
  return i < 0 ? null : all().splice(i, 1)[0];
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

/** By the month the person arrived: this month's spend against the cases it brought, however long they took. */
const fromCall = (c: CallChannel): AdChannel | null => (c === "lsa" || c === "google_ads" || c === "meta" ? c : null); // "other" is not known to be paid

export function costReport(rows: CaseRow[], spend: Spend[], calls: Call[] = []): CostRow[] {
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
    Object.assign(r, { perLeadCents: per(r.leads), perQualifiedCents: per(r.qualified), perAcknowledgedCents: per(r.acknowledged), perSignedCents: per(r.signed), netCents: r.revenueCents - r.spendCents });
  }
  return [...table.values()].sort((a, b) => b.month.localeCompare(a.month) || AD_CHANNELS.indexOf(a.channel) - AD_CHANNELS.indexOf(b.channel));
}
