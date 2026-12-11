// Bar licences, per state, checked and entered by an FFC admin. NO firm gets a lead from a state without one, however
// the lead is sent. SAMPLE MODE ONLY: in memory. With a database this needs its own table and the same check in refer().
import { STATES } from "./practices";

export const REVOKE_REASONS = { lapsed: "Lapsed", suspended: "Suspended", disbarred: "Disbarred", other: "Other" } as const;
export type RevokeReason = keyof typeof REVOKE_REASONS;
/** The firm may not practice: its unsigned leads in that state are taken back at once. [COUNSEL] to confirm. */
export const pullsBack = (reason: RevokeReason) => reason === "suspended" || reason === "disbarred";
export const REMIND_DAYS = 14;
export interface Licence {
  state: string; holder: string; number: string; verifiedOn: string; via: string; by: string;
  reverifyBy?: string; // last day it counts; empty = no date
  revoked?: { reason: RevokeReason; note: string; by: string; at: string };
}
const g = globalThis as unknown as { __ffcLicences?: Map<string, Licence> };
const records = (): Map<string, Licence> => (g.__ffcLicences ??= new Map());

export const licencesOf = (attorneyId: string) => [...records()].filter(([k]) => k.startsWith(`${attorneyId}:`)).map(([, v]) => v);
const day = (now: number) => new Date(now).toISOString().slice(0, 10);
export type LicenceState = "ok" | "due" | "expired" | "revoked" | "none";
export function licenceState(l: Licence | undefined, now = Date.now()): LicenceState {
  if (!l) return "none";
  if (l.revoked) return "revoked";
  if (!l.reverifyBy) return "ok";
  if (l.reverifyBy < day(now)) return "expired";
  return l.reverifyBy <= day(now + REMIND_DAYS * 86_400_000) ? "due" : "ok";
}
export const licenceOk = (attorneyId: string, state: string, now = Date.now()) =>
  ["ok", "due"].includes(licenceState(records().get(`${attorneyId}:${state}`), now));
export const allLicences = () => [...records()].map(([k, l]) => ({ attorneyId: k.slice(0, k.lastIndexOf(":")), ...l }));
/** A revocation can be made more serious (lapsed/other -> suspended -> disbarred), never less. */
export const severity = (reason: RevokeReason) => (reason === "disbarred" ? 2 : reason === "suspended" ? 1 : 0);
/** Takes effect at once. Recording the licence again (after a new check) restores the state. */
export function revokeLicence(attorneyId: string, state: string, reason: RevokeReason, note: string, by: string) {
  const l = records().get(`${attorneyId}:${state}`);
  if (!l || (l.revoked && severity(reason) <= severity(l.revoked.reason))) return false;
  l.revoked = { reason, note: note.trim().slice(0, 300), by, at: new Date().toISOString() };
  return true;
}
export const saveLicence = (attorneyId: string, l: Licence) => void records().set(`${attorneyId}:${l.state}`, l);

/** Made-up records for the made-up sample firms. */
export const seedSampleLicences = (firms: { id: string; states: string[] }[]) => {
  for (const f of firms) for (const state of f.states)
    if (!records().has(`${f.id}:${state}`)) saveLicence(f.id, { state, holder: "SAMPLE attorney", number: `SAMPLE-${state}-${f.id.split("-").at(-1)}`, verifiedOn: "sample", via: "sample", by: "sample" });
};

export function parseLicence(b: unknown, by: string, now = Date.now()): Licence | null {
  const d = b as Partial<Licence> | null;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const [state, holder, number, verifiedOn, via] = [text(d?.state, 2), text(d?.holder, 120), text(d?.number, 40), text(d?.verifiedOn, 10), text(d?.via, 120)];
  if (!(STATES as readonly string[]).includes(state) || !holder || !/^[A-Za-z0-9][A-Za-z0-9 .#-]{1,39}$/.test(number) || via.length < 3) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(verifiedOn) || Number.isNaN(Date.parse(verifiedOn)) || verifiedOn > day(now)) return null;
  const reverifyBy = text(d?.reverifyBy, 10);
  if (reverifyBy && (!/^\d{4}-\d{2}-\d{2}$/.test(reverifyBy) || Number.isNaN(Date.parse(reverifyBy)) || reverifyBy < day(now))) return null;
  return { state, holder, number, verifiedOn, via, by, reverifyBy };
}
