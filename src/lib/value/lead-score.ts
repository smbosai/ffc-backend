// Lead score v1: 0-100, how likely this lead is to become a signed case. Rules only, computed when shown, STAFF ONLY.
// It orders calls. It never blocks service, goes to no firm and plays no part in pricing. [COUNSEL]
// It does not read name, ZIP, city, language or anything about who the person is.
import { qualify } from "../routing/qualify";
import { deadline } from "../qualifier/rules";
import type { Lead } from "../types";
import { leadValue, valueInput, MAX_WAIT_MIN } from "./lead-value";
import { BASE, DRIVERS_SHOWN, SCORE_VERSION, TIER_FACTOR, WEIGHTS, type Signal } from "./score-config";

const TEXT: Record<Signal, string> = {
  rules_qualified: "Passes the qualification rules", rules_needs_review: "Rules want a staff review", rules_not_qualified: "Fails the qualification rules",
  treated: "Injured and got treatment", injured: "Injured", not_injured: "No injury reported",
  other_side_at_fault: "Says the other side was at fault", partly_at_fault: "Says partly their own fault", mostly_at_fault: "Says mostly their own fault",
  accident_this_week: "Accident within a week", accident_this_month: "Accident within a month", accident_this_year: "Accident within a year", accident_older: "Accident over a year ago",
  against_company: "Against a company", step2_complete: "Answered the follow-up questions", chat_engaged: "Used the chat",
  email_given: "Gave an email", phone_invalid: "Phone number looks wrong", deadline_passed: "Filing deadline appears to have passed", possible_spam: "Flagged as possible spam", duplicate: "Second request from the same person",
};

export interface LeadScore { score: number; drivers: { text: string; points: number }[]; version: string }

const validPhone = (p: string) => /^1?[2-9]\d{2}[2-9]\d{6}$/.test(p.replace(/\D/g, ""));
const FAULT: Record<string, Signal> = { no: "other_side_at_fault", other_side_mostly: "other_side_at_fault", partly: "partly_at_fault", partly_me: "partly_at_fault", mostly: "mostly_at_fault", mostly_me: "mostly_at_fault" };

export function signals(l: Lead, now: Date = new Date()): Signal[] {
  const s: Signal[] = [`rules_${qualify(l, now).outcome}`];
  if (l.injured === "yes") s.push(l.treatment === "yes" ? "treated" : "injured");
  else if (l.injured === "no") s.push("not_injured");
  if (FAULT[l.fault]) s.push(FAULT[l.fault]);
  const days = l.accidentDate ? (now.getTime() - Date.parse(l.accidentDate)) / 86_400_000 : null;
  const when = days === null ? l.accidentWhen : days <= 7 ? "week" : days <= 31 ? "month" : days <= 365 ? "year" : "older";
  if (when) s.push(`accident_${when === "older" ? "older" : (`this_${when}` as const)}`);
  if (l.accidentDate && (deadline(l.state, l.source.practice, l.accidentDate, now)?.days ?? 0) < 0) s.push("deadline_passed");
  if (l.otherPartyType === "company") s.push("against_company");
  if (l.injured && l.represented && l.fault && (l.accidentDate || l.accidentWhen)) s.push("step2_complete");
  if (l.chatEngaged) s.push("chat_engaged");
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(l.email)) s.push("email_given");
  if (!validPhone(l.phone)) s.push("phone_invalid");
  if (l.spamSuspect) s.push("possible_spam");
  if (l.duplicateOf) s.push("duplicate");
  return s;
}

export function leadScore(l: Lead, now: Date = new Date()): LeadScore {
  // A person with a lawyer cannot become our case, whatever else they answered.
  if (l.represented === "yes") return { score: 0, drivers: [{ text: "Already has a lawyer", points: -100 }], version: SCORE_VERSION };
  const found = signals(l, now).map((k) => ({ text: TEXT[k], points: WEIGHTS[k] as number }));
  const score = Math.max(0, Math.min(100, found.reduce((n, d) => n + d.points, BASE)));
  const drivers = found.filter((d) => d.points).sort((a, b) => Math.abs(b.points) - Math.abs(a.points)).slice(0, DRIVERS_SHOWN);
  return { score, drivers, version: SCORE_VERSION };
}

/**
 * New leads in the order to call them. Anyone waiting past the cap goes first, longest first; then a close or unchecked
 * deadline; then score x value tier. Do not contact and possible-spam leads are held out.
 */
export function callbackOrder(leads: Lead[], now: Date = new Date()): Lead[] {
  const key = (l: Lead) => {
    const waited = now.getTime() - Date.parse(l.createdAt);
    if (waited > MAX_WAIT_MIN * 60_000) return [0, 0, -waited];
    const v = leadValue(valueInput(l), now);
    return v.urgent ? [1, 0, -waited] : [2, -leadScore(l, now).score * TIER_FACTOR[v.tier ?? "low"], -waited];
  };
  const seen = new Set<string>(); // one call per case, at its most pressing lead
  return leads.filter((l) => l.status === "new" && !l.doNotContact && !l.spamSuspect).map((l) => ({ l, k: key(l) }))
    .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.k[2] - b.k[2]).map((x) => x.l)
    .filter((l) => !seen.has(l.duplicateOf ?? l.id) && !!seen.add(l.duplicateOf ?? l.id));
}
