// Where signed cases and billed fees come from. Counts only. One case per person (duplicates are folded into their
// first lead, whose first touch is the one counted); possible spam is left out.
import { callIndex, type Call, type CallChannel } from "../calls";
import type { Lead, Referral } from "../types";

export function marketingChannel(l: Lead): string {
  if (l.source.channel !== "website") return l.source.channel === "phone_agent" ? "Phone call" : "Staff entry";
  const u = l.source.utm, medium = (u.utm_medium ?? "").toLowerCase(), source = (u.utm_source ?? "").toLowerCase(), ref = u.referrer_domain ?? "";
  const paid = /^(cpc|ppc|paid.*|display|ads?)$/.test(medium);
  if (u.gclid || u.gbraid || u.wbraid || (paid && /google|bing|microsoft/.test(source))) return "Paid search";
  if (paid) return /facebook|instagram|meta|tiktok|^(fb|ig)$/.test(source) || u.fbclid ? "Paid social" : "Other paid";
  if (medium === "email") return "Email";
  if (u.fbclid || /(^|\.)(facebook|instagram|tiktok|twitter|reddit|youtube|linkedin)\.com$|^(t\.co|x\.com)$/.test(ref)) return "Social";
  if (/(^|\.)(google|bing|duckduckgo|yahoo|ecosia)\.[a-z.]+$/.test(ref)) return "Organic search";
  if (source) return "Campaign";
  if (ref) return "Referral site";
  return u.landing_page ? "Direct" : "Not recorded";
}

const BY_CALL: Record<CallChannel, string> = { lsa: "Local Services calls", google_ads: "Paid search", meta: "Paid social", organic: "Organic search", gbp: "Google Business Profile", other: "Phone call" };

export const DIMENSIONS = {
  "Landing page": (l: Lead) => l.source.utm.landing_page || "Not recorded",
  State: (l: Lead) => l.state || "Not recorded",
  Practice: (l: Lead) => l.source.practice || "Not recorded",
  Channel: marketingChannel,
} as const;

export interface SourceRow { key: string; leads: number; qualified: number; acknowledged: number; signed: number; revenueCents: number | null }
export interface CaseRow { lead: Lead; referrals: (Referral & { acknowledged: boolean; revoked: boolean; billedCents: number })[] }

/** One entry per person: duplicates folded into the first lead, possible spam left out. */
export function caseFacts(rows: CaseRow[], calls: Call[] = []) {
  const cases = new Map<string, CaseRow[]>();
  for (const r of rows) { const id = r.lead.duplicateOf || r.lead.id; cases.set(id, [...(cases.get(id) ?? []), r]); }
  const callsOf = callIndex(calls);
  return [...cases].flatMap(([id, members]) => {
    const head = (members.find((m) => m.lead.id === id) ?? members[0]).lead;
    if (head.spamSuspect) return [];
    const refs = members.flatMap((m) => m.referrals), live = refs.filter((r) => !r.revoked);
    const signed = live.some((r) => r.outcome === "signed") || members.some((m) => m.lead.status === "signed");
    // First touch: their earliest tracked call, if it came before the website request. A call or staff entry has no
    // source of its own, so there it may also be up to a day after (typed in while the call was on); a later call is
    // how they came back, not how they found us.
    const earliest = members.flatMap((m) => callsOf(m.lead)).sort((a, b) => a.at.localeCompare(b.at))[0];
    const latest = Date.parse(head.createdAt) + (head.source.channel === "website" ? -1 : 86_400_000);
    const call = earliest && Date.parse(earliest.at) <= latest ? earliest : null;
    return [{
      head, signed, call,
      qualified: signed || refs.length > 0 || members.some((m) => m.lead.qualifiedAt || m.lead.status === "qualified" || m.lead.status === "sent_to_attorney"),
      acknowledged: signed || live.some((r) => r.acknowledged),
      billedCents: refs.reduce((n, r) => n + r.billedCents, 0),
    }];
  });
}

/** `money` false: the revenue column is withheld (non-admins). Billed fees net of credits, not cash received. */
export function sourceReport(rows: CaseRow[], money: boolean, calls: Call[] = []): Record<string, SourceRow[]> {
  const cases = caseFacts(rows, calls);
  const out: Record<string, SourceRow[]> = {};
  for (const [name, keyOf] of Object.entries(DIMENSIONS)) {
    const table = new Map<string, SourceRow>();
    for (const c of cases) {
      const key = name === "Channel" && c.call ? BY_CALL[c.call.channel] : keyOf(c.head);
      const row = table.get(key) ?? { key, leads: 0, qualified: 0, acknowledged: 0, signed: 0, revenueCents: money ? 0 : null };
      row.leads++;
      if (c.qualified) row.qualified++;
      if (c.acknowledged) row.acknowledged++;
      if (c.signed) row.signed++;
      if (row.revenueCents !== null) row.revenueCents += c.billedCents;
      table.set(key, row);
    }
    out[name] = [...table.values()].sort((a, b) => b.leads - a.leads || a.key.localeCompare(b.key));
  }
  return out;
}
