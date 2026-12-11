// Bar licences, per state, checked and entered by an FFC admin. NO firm gets a lead from a state without one, however
// the lead is sent. SAMPLE MODE ONLY: in memory. With a database this needs its own table and the same check in refer().
import { STATES } from "./practices";

export interface Licence { state: string; holder: string; number: string; verifiedOn: string; via: string; by: string }
const g = globalThis as unknown as { __ffcLicences?: Map<string, Licence> };
const records = (): Map<string, Licence> => (g.__ffcLicences ??= new Map());

export const licencesOf = (attorneyId: string) => [...records()].filter(([k]) => k.startsWith(`${attorneyId}:`)).map(([, v]) => v);
export const licenceOk = (attorneyId: string, state: string) => records().has(`${attorneyId}:${state}`);
export const saveLicence = (attorneyId: string, l: Licence) => void records().set(`${attorneyId}:${l.state}`, l);

/** Made-up records for the made-up sample firms. */
export const seedSampleLicences = (firms: { id: string; states: string[] }[]) => {
  for (const f of firms) for (const state of f.states)
    if (!licenceOk(f.id, state)) saveLicence(f.id, { state, holder: "SAMPLE attorney", number: `SAMPLE-${state}-${f.id.split("-").at(-1)}`, verifiedOn: "sample", via: "sample", by: "sample" });
};

export function parseLicence(b: unknown, by: string, now = Date.now()): Licence | null {
  const d = b as Partial<Licence> | null;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const [state, holder, number, verifiedOn, via] = [text(d?.state, 2), text(d?.holder, 120), text(d?.number, 40), text(d?.verifiedOn, 10), text(d?.via, 120)];
  if (!(STATES as readonly string[]).includes(state) || !holder || !/^[A-Za-z0-9][A-Za-z0-9 .#-]{1,39}$/.test(number) || via.length < 3) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(verifiedOn) || Number.isNaN(Date.parse(verifiedOn)) || verifiedOn > new Date(now).toISOString().slice(0, 10)) return null;
  return { state, holder, number, verifiedOn, via, by };
}
