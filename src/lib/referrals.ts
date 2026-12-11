import { termsOk } from "./billing/terms";
import { isReceiving } from "./receiving";
import type { Attorney, Lead, ShareableField } from "./types";

/** Pure matching rules (accident types are practice slugs, compared with the lead's normalised practice), shared by both stores. States and languages must match; empty cities/types mean "all". */
export function matchAttorneys(all: Attorney[], l: Lead): Attorney[] {
  return all.filter((a) => isReceiving(a.id) && termsOk(a.id) && covers(a, l));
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

