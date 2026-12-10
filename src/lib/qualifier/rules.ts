// INTERNAL rules step. Shown to STAFF only; never sent to the claimant, never given to the model.
// Rules first, AI only collects. Pure functions, no I/O.
// The deadline table is a copy of accident-lead-gen/web/src/data/states.json (sol_injury_years, sol_note; "confirmed as of 2026-07,
// treat as draft"). [COUNSEL] must verify every number and the effective dates before this is trusted. [VERIFY] FL HB 837 effective date.
import type { Lead } from "../types";

export const DEADLINE_CLOSE_DAYS = 90; // [COUNSEL] what "close to the deadline" means
interface Seg { from: string; years: number } // accident dates on/after `from` use `years`; segments sorted ascending, first has from "0000-00-00"
const injury: Record<string, Seg[]> = {
  FL: [{ from: "0000-00-00", years: 4 }, { from: "2023-03-24", years: 2 }], // HB 837 [VERIFY effective date]
  GA: [{ from: "0000-00-00", years: 2 }],
  NC: [{ from: "0000-00-00", years: 3 }],
  TN: [{ from: "0000-00-00", years: 1 }],
  SC: [{ from: "0000-00-00", years: 3 }],
  AL: [{ from: "0000-00-00", years: 2 }],
  MS: [{ from: "0000-00-00", years: 3 }],
  LA: [{ from: "0000-00-00", years: 1 }, { from: "2024-07-01", years: 2 }], // 2024-07-01 change per states.json
};
const wrongfulDeath: Record<string, Seg[]> = {
  FL: [{ from: "0000-00-00", years: 2 }], GA: [{ from: "0000-00-00", years: 2 }], NC: [{ from: "0000-00-00", years: 2 }],
  TN: [{ from: "0000-00-00", years: 1 }], SC: [{ from: "0000-00-00", years: 3 }], AL: [{ from: "0000-00-00", years: 2 }],
  MS: [{ from: "0000-00-00", years: 3 }], LA: injury.LA, // LA wrongful-death period not stated in states.json [VERIFY]
};
const CONTRIBUTORY = ["NC", "AL"]; // 1% at fault bars recovery (states.json comparative_rule)

export type FlagCode = "represented" | "deadline_passed" | "deadline_close" | "deadline_unknown" | "contributory_fault" | "third_party_or_death";
export interface Flag { code: FlagCode; level: "urgent" | "warn" | "info"; text: string }

export function limitYears(state: string, slug: string, accidentDate: string): number | null {
  const table = slug === "wrongful-death" ? wrongfulDeath : injury;
  const segs = table[state]; if (!segs || !/^\d{4}-\d{2}-\d{2}$/.test(accidentDate)) return null;
  let y: number | null = null; for (const s of segs) if (accidentDate >= s.from) y = s.years;
  return y;
}
const addYears = (d: string, n: number) => { const x = new Date(d + "T00:00:00Z"); x.setUTCFullYear(x.getUTCFullYear() + n); return x; };
const DAY = 86_400_000;

/** Whole days until the filing deadline (negative = passed), with the period used; null when it cannot be worked out. */
export function deadline(state: string, practice: string, accidentDate: string, now: Date = new Date()): { years: number; days: number } | null {
  const years = limitYears(state, practice, accidentDate);
  return years === null ? null : { years, days: Math.floor((addYears(accidentDate, years).getTime() - now.getTime()) / DAY) };
}

export function computeFlags(l: Pick<Lead, "represented" | "state" | "accidentDate" | "fault" | "source">, now: Date = new Date()): Flag[] {
  const out: Flag[] = [];
  if (l.represented === "yes") out.push({ code: "represented", level: "urgent", text: "Already has a lawyer: do not refer." });
  if (l.source.practice === "wrongful-death") out.push({ code: "third_party_or_death", level: "urgent", text: "Wrongful death: human contact only, careful wording." });
  const due = deadline(l.state, l.source.practice, l.accidentDate, now);
  if (due === null) {
    if (l.state) out.push({ code: "deadline_unknown", level: "info", text: "No accident date: deadline cannot be checked." });
  } else {
    const { years: yrs, days } = due;
    if (days < 0) out.push({ code: "deadline_passed", level: "urgent", text: `Filing deadline (${yrs} yr, draft table) appears to have passed ${-days} days ago. Staff/counsel to check.` });
    else if (days <= DEADLINE_CLOSE_DAYS) out.push({ code: "deadline_close", level: "urgent", text: `Filing deadline (${yrs} yr, draft table) is about ${days} days away. Prioritise.` });
  }
  if (CONTRIBUTORY.includes(l.state) && ["partly", "partly_me", "mostly", "mostly_me", "other_side_mostly", "not_sure"].includes(l.fault))
    out.push({ code: "contributory_fault", level: "warn", text: `${l.state}: any fault by the claimant can bar recovery (contributory negligence). Check before referring.` });
  return out;
}
