import type { Attorney } from "./types";

/** Audit detail for a firm edit: coverage and account changes are written old -> new (business facts, not personal data). */
export function firmAudit(before: Attorney, patch: Partial<Attorney>): Record<string, string> {
  const shown = ["states", "accidentTypes", "languages", "cities", "active"] as const;
  const text = (v: unknown) => (Array.isArray(v) ? v.join(",") || "(none)" : String(v));
  const changes = shown.filter((k) => patch[k] !== undefined && text(before[k]) !== text(patch[k])).map((k) => `${k}: ${text(before[k])} -> ${text(patch[k])}`);
  return { attorneyId: before.id, fields: Object.keys(patch).join(","), ...(changes.length ? { changes: changes.join("; ") } : {}) };
}
