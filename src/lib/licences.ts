// Bar licences, per state, checked and entered by an FFC admin. A firm that signed itself up gets no lead from a state
// without one, however the lead is sent. Firms FFC added by hand keep the older single "licence checked" flag.
// SAMPLE MODE ONLY: in memory.
export interface Licence { state: string; holder: string; number: string; verifiedOn: string; via: string; by: string }
const g = globalThis as unknown as { __ffcLicences?: { required: Set<string>; records: Map<string, Licence> } };
const state_ = () => (g.__ffcLicences ??= { required: new Set(), records: new Map() });

export const requireLicences = (attorneyId: string) => void state_().required.add(attorneyId);
export const licencesOf = (attorneyId: string) => [...state_().records].filter(([k]) => k.startsWith(`${attorneyId}:`)).map(([, v]) => v);
export const licenceOk = (attorneyId: string, state: string) => !state_().required.has(attorneyId) || state_().records.has(`${attorneyId}:${state}`);
export const saveLicence = (attorneyId: string, l: Licence) => void state_().records.set(`${attorneyId}:${l.state}`, l);

export function parseLicence(b: unknown, by: string, now = Date.now()): Licence | null {
  const d = b as Partial<Licence> | null;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const [state, holder, number, verifiedOn, via] = [text(d?.state, 2), text(d?.holder, 120), text(d?.number, 40), text(d?.verifiedOn, 10), text(d?.via, 120)];
  if (!state || !holder || !/^[A-Za-z0-9][A-Za-z0-9 .#-]{1,39}$/.test(number) || via.length < 3) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(verifiedOn) || Number.isNaN(Date.parse(verifiedOn)) || verifiedOn > new Date(now).toISOString().slice(0, 10)) return null;
  return { state, holder, number, verifiedOn, via, by };
}
