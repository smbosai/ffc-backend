import type { Attorney, Lead, ShareableField } from "./types";

/** Pure matching rules (accident types are practice slugs, compared with the lead's normalised practice), shared by both stores. States and languages must match; empty cities/types mean "all". */
export const FIRM_BLOCK_LABEL = { inactive: "Account is off", paused: "Paused", no_terms: "Terms not accepted", not_a_match: "Does not cover this lead", no_license: "No license for this state" } as const;
export type FirmBlock = keyof typeof FIRM_BLOCK_LABEL;
export interface FirmCan { paused: boolean; terms: boolean; licensed: boolean } // licensed: for the lead's state

/**
 * THE answer to "may this firm be sent this lead at all", used by sending (both stores) and by the match list, so they
 * cannot disagree. Hours and caps are not here: they are warnings a person can confirm past (router manualWarnings).
 */
export function firmBlock(a: Attorney, l: Lead, f: FirmCan): FirmBlock | null {
  if (!a.active) return "inactive";
  if (f.paused) return "paused";
  if (!f.terms) return "no_terms";
  if (!covers(a, l)) return "not_a_match";
  return f.licensed ? null : "no_license";
}

/** The firm's account is on and its coverage fits the lead, whatever else may be stopping it today. */
export function covers(a: Attorney, l: Lead): boolean {
  const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return a.active && a.states.includes(l.state) && a.languages.includes(l.language)
    && (a.cities.length === 0 || a.cities.map(slug).includes(slug(l.city)))
    && (a.accidentTypes.length === 0 || a.accidentTypes.includes(l.source.practice));
}

/** Copies only the chosen shareable fields (values as of now). */
export function snapshotOf(l: Lead, fields: readonly ShareableField[]): Record<string, string> {
  return Object.fromEntries(fields.map((f) => [f, String(l[f] ?? "")]));
}

