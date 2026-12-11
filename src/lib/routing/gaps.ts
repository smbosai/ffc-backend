// Coverage gaps: leads no firm could take, grouped for recruiting. Judged against firms as they are now (business
// hours: at the time the lead came in). Nothing here carries a name, phone, email or any free text.
import { covers } from "../referrals";
import { reportCases } from "../reports/read";
import { PRACTICES, STATES, practiceSlug } from "../practices";
import { store } from "../store";
import { isLive, type Lang, type Lead } from "../types";
import { leadValue, valueInput, type Tier } from "../value/lead-value";
import { BLOCKER_LABEL, blockersOf, factsOf, referralsByFirm, type Blocker } from "./router";

export const GAP_DAYS = 90;
export interface NearMiss { attorneyId: string; firm: string; blocker: Blocker; leads: number }
export interface Gap {
  state: string; practice: string; practiceName: string; language: Lang;
  total: number; last30: number; previous30: number;
  tiers: Record<Tier | "none", number>; // internal lead value: on the admin screen only, never in the export
  turnedDown: number; // of `total`: every firm that got it declined or let it expire, and no other firm can take it
  leads: { id: string; createdAt: string }[]; // newest first
  nearMisses: NearMiss[]; // firms that fit except for one thing
}
export interface GapReport { groups: Gap[]; unknown: number; days: number }

const DAY = 86_400_000;

/** Real demand only: not spam, not someone who has a lawyer or asked us to stop, not already given to a firm. */
const counts = (l: Lead, now: number) => !l.spamSuspect && !l.doNotContact && l.represented !== "yes" && (l.status === "new" || l.status === "contacted" || l.status === "qualified") && now - Date.parse(l.createdAt) < GAP_DAYS * DAY;

export async function gapReport(now: number = Date.now()): Promise<GapReport> {
  const firms = await store.attorneys(), byFirm = await referralsByFirm();
  const groups = new Map<string, Gap>();
  let unknown = 0;
  // Each firm's settings as they are held (database or sample data), and each lead's referrals with who was excused.
  const facts = new Map(await Promise.all(firms.map(async (a) => [a.id, await factsOf(a.id, now)] as const)));
  const since = new Date(now - GAP_DAYS * DAY).toISOString();
  const sent = new Map((await reportCases(since)).map((c) => [c.lead.id, c.referrals]));
  // Never the screen list: a database caps it, and the oldest gaps would drop out without a word.
  for (const l of await store.everyLead(since)) {
    if (!counts(l, now)) continue;
    // A lead every firm declined or let expire comes back unassigned: that is the strongest gap there is.
    const refs = sent.get(l.id) ?? [];
    if (refs.some((r) => isLive(r.outcome))) continue;
    const tried = new Set(refs.map((r) => r.attorneyId));
    const practice = l.source.practice || practiceSlug("", l.accidentType);
    const known = PRACTICES.find((p) => p.slug === practice);
    if (l.state && !(STATES as readonly string[]).includes(l.state)) continue; // a state we do not serve is not a gap
    if (!l.state || !known) { unknown++; continue; }
    const wanted = { ...l, source: { ...l.source, practice } };
    const fit = firms.filter((a) => !tried.has(a.id) && covers(a, wanted)).map((a) => ({ a, blockers: blockersOf(a.id, byFirm.get(a.id) ?? [], now, Date.parse(l.createdAt), facts.get(a.id)) }));
    if (fit.some((x) => !x.blockers.length)) continue; // somebody could take it
    const key = `${l.state}|${practice}|${l.language}`;
    const g = groups.get(key) ?? { state: l.state, practice, practiceName: known.name, language: l.language, total: 0, last30: 0, previous30: 0, turnedDown: 0, tiers: { high: 0, medium: 0, low: 0, none: 0 }, leads: [], nearMisses: [] };
    groups.set(key, g);
    const age = now - Date.parse(l.createdAt);
    g.total++;
    g.tiers[leadValue(valueInput(wanted), new Date(now)).tier ?? "none"]++;
    if (refs.length && refs.every((r) => (r.outcome === "declined" || r.outcome === "expired") && !r.excused)) g.turnedDown++;
    if (age < 30 * DAY) g.last30++; else if (age < 60 * DAY) g.previous30++;
    g.leads.push({ id: l.id, createdAt: l.createdAt });
    for (const { a, blockers } of fit) {
      if (blockers.length !== 1) continue;
      const m = g.nearMisses.find((x) => x.attorneyId === a.id && x.blocker === blockers[0]);
      if (m) m.leads++; else g.nearMisses.push({ attorneyId: a.id, firm: a.firm, blocker: blockers[0], leads: 1 });
    }
  }
  for (const g of groups.values()) g.leads.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { groups: [...groups.values()].sort((a, b) => b.last30 - a.last30 || b.total - a.total || a.state.localeCompare(b.state)), unknown, days: GAP_DAYS };
}

/** The recruiting list. Counts and firm names only; no value tiers, because this file may leave FFC. */
export function gapCsv(groups: Gap[]): string {
  // A cell starting with = + - @ would run as a formula in a spreadsheet.
  const cell = (v: string | number) => { const s = String(v); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
  const rows = [["State", "Accident type", "Language", `Leads (${GAP_DAYS} days)`, "Last 30 days", "30 days before", "Turned down by all", "Near misses"],
    ...groups.map((g) => [g.state, g.practiceName, g.language.toUpperCase(), g.total, g.last30, g.previous30, g.turnedDown, g.nearMisses.map((m) => `${m.firm}: ${BLOCKER_LABEL[m.blocker]} (${m.leads})`).join("; ")])];
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
