import type { Attorney, Lead, ShareableField } from "./types";

/** Pure matching rules, shared by both stores. States and languages must match; empty cities/types mean "all". */
export function matchAttorneys(all: Attorney[], l: Lead): Attorney[] {
  const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return all.filter((a) => a.active && a.states.includes(l.state) && a.languages.includes(l.language)
    && (a.cities.length === 0 || a.cities.map(slug).includes(slug(l.city)))
    && (a.accidentTypes.length === 0 || a.accidentTypes.map(slug).includes(slug(l.accidentType))));
}

/** Copies only the chosen shareable fields (values as of now). */
export function snapshotOf(l: Lead, fields: readonly ShareableField[]): Record<string, string> {
  return Object.fromEntries(fields.map((f) => [f, String(l[f] ?? "")]));
}

