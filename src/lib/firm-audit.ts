import type { Attorney } from "./types";

/** Audit detail for a firm edit: coverage and account changes are written old -> new (business facts, not personal data). */
export function firmAudit(before: Attorney, patch: Partial<Attorney>): Record<string, string> {
  const shown = ["states", "accidentTypes", "languages", "cities", "active"] as const;
  // An empty list means "all" for accident types and cities.
  const text = (k: string, v: unknown) => (Array.isArray(v) ? v.join(",") || (k === "accidentTypes" ? "All types" : k === "cities" ? "All cities" : "(none)") : String(v));
  const changes = shown.filter((k) => patch[k] !== undefined && text(k, before[k]) !== text(k, patch[k])).map((k) => `${k}: ${text(k, before[k])} -> ${text(k, patch[k])}`);
  return { attorneyId: before.id, fields: Object.keys(patch).join(","), ...(changes.length ? { changes: changes.join("; ") } : {}) };
}
