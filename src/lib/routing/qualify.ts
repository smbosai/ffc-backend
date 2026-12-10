// Rules qualifier (rules-v1): pure, instant, auditable. No AI here, so it can never hold up the 90-second path.
// [COUNSEL] must confirm these rules and the deadline table before any real lead is assigned automatically.
import { faultRule } from "./fault-rules";
import { computeFlags } from "../qualifier/rules";
import { isMinor, isThirdParty, namesOtherState } from "../qualifier/keywords";
import { PRACTICE_SLUGS, STATES, practiceSlug } from "../practices";
import type { Lead } from "../types";

export const RULES_VERSION = "rules-v1";
export type Outcome = "qualified" | "not_qualified" | "needs_review";
export interface Qualification { outcome: Outcome; reasons: string[] }

export function qualify(l: Lead, now: Date = new Date()): Qualification {
  // Possible spam is looked at by a person first. Every routing path (first run, step 2, the sweeper) comes through here.
  if (l.spamSuspect) return { outcome: "needs_review", reasons: ["possible_spam"] };
  const no: string[] = [];
  const review: string[] = [];
  const death = l.source.practice === "wrongful-death" || practiceSlug("", l.accidentType) === "wrongful-death" || /wrongful|muerte/i.test(l.accidentType);
  // Only hard facts turn a lead away.
  if (l.represented === "yes") no.push("has_lawyer");
  if (l.state && !(STATES as readonly string[]).includes(l.state)) no.push("state_not_covered");
  if (no.length) return { outcome: "not_qualified", reasons: no };

  // Without an exact date, check the deadline against the OLDEST day their answer allows. Nothing is stored.
  const oldest = { week: 7, month: 31, year: 365, older: 0, "": 0 }[l.accidentWhen];
  const when = l.accidentDate || (oldest ? new Date(now.getTime() - oldest * 86_400_000).toISOString().slice(0, 10) : "");
  if (!l.accidentDate && l.accidentWhen === "older") review.push("over_a_year");
  for (const [name, value] of [["state", l.state], ["accident_type", l.accidentType], ["accident_date", when || l.accidentWhen], ["injured", l.injured], ["has_lawyer", l.represented], ["fault", l.fault]])
    if (!value) review.push(`missing_${name}`);
  if (l.accidentType && !PRACTICE_SLUGS.includes(l.source.practice)) review.push("unknown_accident_type");
  if (death) review.push("wrongful_death");
  // The fault answer is a layperson's guess: it can send a lead to staff, never turn it away. [COUNSEL] to confirm.
  const rule = faultRule(l.state);
  if (l.fault === "mostly_me") review.push("self_reported_fault");
  else if (rule?.kind === "contributory" && l.fault && l.fault !== "no") review.push("contributory_fault");
  // A rule with a start date: earlier accidents fall under the old one, so staff look at them.
  if (rule?.kind === "bar" && rule.since && when && when < rule.since) review.push("older_fault_rule");
  if (l.injured === "no" && !death) review.push("not_injured");
  for (const f of computeFlags({ ...l, accidentDate: when }, now))
    if (f.code === "deadline_passed" || f.code === "deadline_close") review.push(f.code);
  const text = `${l.description} ${l.where}`;
  if (isMinor(l.description)) review.push("minor");
  if (isThirdParty(l.description)) review.push("third_party");
  if (namesOtherState(text, false) || (l.source.state && l.state && l.source.state !== l.state)) review.push("crash_state_unclear");
  return review.length ? { outcome: "needs_review", reasons: review } : { outcome: "qualified", reasons: [] };
}
