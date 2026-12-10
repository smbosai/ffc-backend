// Lead value v1: an INTERNAL sorting aid for staff. Rules only, no AI, no dollar figure.
// STAFF SCREENS ONLY: never import this from intake, chat, the firm portal or anything sent to the person or a firm.
// The input type is the whole list of what it may look at: no name, ZIP, city, language or income.
// [COUNSEL] wording and how long a tier may be kept (nothing is stored today: it is computed when shown).
import { deadline } from "../qualifier/rules";
import type { Lead } from "../types";
import { STATE_LIMITS } from "./state-limits";

export const VALUE_VERSION = "value-v1";
export const URGENT_DAYS = 60;
export type Tier = "high" | "medium" | "low";
export interface LeadValue { tier: Tier | null; urgent: boolean; drivers: string[]; version: string }

/** FMCSA carrier lookup seam. No key yet, so the stand-in never claims a match. */
export type CarrierMatch = "matched" | "possible" | "not_checked" | "none";
export const lookupCarrier = (company: string): CarrierMatch => (company ? "not_checked" : "none");

export type ValueInput = Pick<Lead, "accidentType" | "state" | "accidentDate" | "accidentWhen" | "injured" | "treatment" | "represented" | "otherPartyType" | "otherPartyCompany"> & { practice: string };
export const valueInput = (l: Lead): ValueInput => ({
  practice: l.source.practice, accidentType: l.accidentType, state: l.state, accidentDate: l.accidentDate, accidentWhen: l.accidentWhen,
  injured: l.injured, treatment: l.treatment, represented: l.represented, otherPartyType: l.otherPartyType, otherPartyCompany: l.otherPartyCompany,
});

const HEAVY: Record<string, string> = { "truck-accidents": "Truck crash", "motorcycle-accidents": "Motorcycle crash", "pedestrian-accidents": "Pedestrian hit" };
const OLDEST_DAYS = { week: 7, month: 31, year: 365, older: 0, "": 0 };

export function leadValue(l: ValueInput, now: Date = new Date(), carrier: CarrierMatch = lookupCarrier(l.otherPartyCompany)): LeadValue {
  const out = (tier: Tier | null, urgent: boolean, drivers: string[]) => ({ tier, urgent, drivers, version: VALUE_VERSION });
  if (l.represented === "yes") return out(null, false, ["Already has a lawyer: no tier"]);

  const drivers: string[] = [];
  const death = (l.practice === "wrongful-death" || /wrongful|muerte/i.test(l.accidentType)) && l.injured !== "no";
  const treated = l.injured === "yes" && l.treatment === "yes";
  if (death) drivers.push("Death reported");
  else if (treated) drivers.push("Injured and got medical treatment");
  else if (l.injured === "yes") drivers.push("Injured");
  else if (l.injured === "no") drivers.push("No injury reported");

  const commercial = l.otherPartyType === "company" || carrier === "matched";
  if (commercial) drivers.push(carrier === "matched" ? "Other side is a registered carrier" : carrier === "not_checked" ? "Against a company (carrier not checked yet)" : carrier === "possible" ? "Against a company (possible carrier match)" : "Against a company");
  const heavy = HEAVY[l.practice];
  if (heavy) drivers.push(heavy);

  const limits = commercial ? undefined : STATE_LIMITS[l.state];
  if (limits) drivers.push(`${l.state} minimum cover: ${limits.text}${limits.confirmed ? "" : " (unconfirmed)"}`);

  // Without an exact date, use the oldest day their answer allows, as the rules qualifier does.
  const oldest = OLDEST_DAYS[l.accidentWhen];
  const when = l.accidentDate || (oldest ? new Date(now.getTime() - oldest * 86_400_000).toISOString().slice(0, 10) : "");
  const due = deadline(l.state, l.practice, when, now);
  // Only an exact date can say the deadline has passed. A range can only make it urgent.
  if (due && due.days < 0 && l.accidentDate) return out("low", false, [...drivers, "Filing deadline appears to have passed (staff to check)"]);
  const urgent = !!due && due.days <= URGENT_DAYS;
  if (urgent) drivers.push(l.accidentDate ? `Filing deadline in about ${due.days} days` : "Filing deadline may be very close: get the exact date");

  // The tier table.
  let tier: Tier = "medium";
  if (death || (treated && (commercial || heavy))) tier = "high";
  else if (l.injured === "no") tier = "low";
  // A private driver in a state that requires no injury cover pulls the ceiling down one step.
  if (tier === "high" && !death && limits?.noInjuryCover && l.otherPartyType === "person") tier = "medium";
  return out(tier, urgent, drivers);
}

/** Nobody waits longer than this because of a tier: after it, longest-waiting goes first. [CARLOS] */
export const MAX_WAIT_MIN = 30;
const RANK = { high: 0, medium: 1, low: 2 };

/** New leads in the order to call them. Every New lead is in it: the tier changes the order, never who gets a call. */
export function callbackOrder(leads: Lead[], now: Date = new Date()): Lead[] {
  const key = (l: Lead) => {
    const waited = now.getTime() - Date.parse(l.createdAt);
    const v = leadValue(valueInput(l), now);
    return waited > MAX_WAIT_MIN * 60_000 ? [0, 0, -waited] : [1, v.urgent ? -1 : v.tier ? RANK[v.tier] : RANK.low, -waited];
  };
  return leads.filter((l) => l.status === "new").map((l) => ({ l, k: key(l) }))
    .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.k[2] - b.k[2]).map((x) => x.l);
}
