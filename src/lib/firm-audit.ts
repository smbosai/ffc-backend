import type { Attorney } from "./types";

/** Audit detail for a firm edit: coverage and account changes are written old -> new (business facts, not personal data). */
export function firmAudit(before: Attorney, patch: Partial<Attorney>): Record<string, string> {
  const shown = ["states", "accidentTypes", "languages", "cities", "active"] as const;
  // An empty list of types or cities means every one of them.
  const empty: Record<string, string> = { accidentTypes: "All types", cities: "All cities" };
  const text = (v: unknown, k: string) => (Array.isArray(v) ? v.join(",") || (empty[k] ?? "(none)") : String(v));
  const changes = shown.filter((k) => patch[k] !== undefined && text(before[k], k) !== text(patch[k], k)).map((k) => `${k}: ${text(before[k], k)} -> ${text(patch[k], k)}`);
  return { attorneyId: before.id, fields: Object.keys(patch).join(","), ...(changes.length ? { changes: changes.join("; ") } : {}) };
}
