// Rules qualifier (rules-v1): pure, instant, auditable. No AI here, so it can never hold up the 90-second path.
// [COUNSEL] must confirm these rules and the deadline table before any real lead is assigned automatically.
import { computeFlags } from "../qualifier/rules";
import { isMinor, isThirdParty, namesOtherState } from "../qualifier/keywords";
import { PRACTICE_SLUGS, STATES, practiceSlug } from "../practices";
import type { Lead } from "../types";

export const RULES_VERSION = "rules-v1";
const CONTRIBUTORY = ["NC", "AL"];
const OVER_HALF_BARRED = ["FL", "GA", "TN", "SC"]; // modified comparative; MS is pure comparative
export type Outcome = "qualified" | "not_qualified" | "needs_review";
export interface Qualification { outcome: Outcome; reasons: string[] }

export function qualify(l: Lead, now: Date = new Date()): Qualification {
  const no: string[] = [];
  const review: string[] = [];
  const death = l.source.practice === "wrongful-death" || practiceSlug("", l.accidentType) === "wrongful-death" || /wrongful|muerte/i.test(l.accidentType);
  if (l.represented === "yes") no.push("has_lawyer");
  if (l.injured === "no" && !death) no.push("not_injured"); // on wrongful death the question is about a family member: staff review
  const fault = l.fault === "partly" ? "partly_me" : l.fault === "unsure" ? "not_sure" : l.fault;
  // Fault bar by state (website states.json). [COUNSEL] to confirm.
  if (CONTRIBUTORY.includes(l.state)) { // any fault at all bars recovery
    if (fault === "mostly_me") no.push("fault_bars_recovery");
    else if (fault && fault !== "no") review.push("contributory_fault");
  } else if (fault === "mostly_me") {
    if (OVER_HALF_BARRED.includes(l.state)) no.push("over_fault_bar");
    else if (l.state === "LA") review.push("la_fault_bar_check"); // 51% bar for accidents from 2026; states.json predates it
  }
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
  for (const f of computeFlags({ ...l, accidentDate: when }, now))
    if (f.code === "deadline_passed" || f.code === "deadline_close") review.push(f.code);
  const text = `${l.description} ${l.where}`;
  if (isMinor(l.description)) review.push("minor");
  if (isThirdParty(l.description)) review.push("third_party");
  if (namesOtherState(text, false) || (l.source.state && l.state && l.source.state !== l.state)) review.push("crash_state_unclear");
  return review.length ? { outcome: "needs_review", reasons: review } : { outcome: "qualified", reasons: [] };
}
