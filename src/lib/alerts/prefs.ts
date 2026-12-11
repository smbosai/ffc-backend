// How and when each firm member wants to hear about a new lead. In memory (sample mode): no migration before review.
export const TIME_ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles"] as const;
export interface Prefs { email: boolean; sms: boolean; phone: string; days: number[]; from: string; to: string; timeZone: (typeof TIME_ZONES)[number] }
/** On duty all week, all day (same start and end), by email. */
export const DEFAULT_PREFS: Prefs = { email: true, sms: false, phone: "", days: [0, 1, 2, 3, 4, 5, 6], from: "00:00", to: "00:00", timeZone: "America/New_York" };

const g = globalThis as unknown as { __ffcAlertPrefs?: Map<string, Prefs> };
const map = () => (g.__ffcAlertPrefs ??= new Map());
export const prefsOf = (memberId: string): Prefs => map().get(memberId) ?? DEFAULT_PREFS;
export const savePrefs = (memberId: string, p: Prefs) => void map().set(memberId, p);

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export function parsePrefs(b: unknown): Prefs | null {
  const d = b as Partial<Prefs> | null;
  if (!d || typeof d.email !== "boolean" || typeof d.sms !== "boolean" || typeof d.phone !== "string") return null;
  const phone = d.phone.replace(/[^\d+]/g, "").slice(0, 16);
  if (!Array.isArray(d.days) || !d.days.every((x) => Number.isInteger(x) && x >= 0 && x <= 6)) return null;
  if (!TIME.test(d.from ?? "") || !TIME.test(d.to ?? "") || !TIME_ZONES.includes(d.timeZone!)) return null;
  if (d.sms && phone.replace(/\D/g, "").length < 10) return null;
  return { email: d.email, sms: d.sms, phone, days: [...new Set(d.days)], from: d.from!, to: d.to!, timeZone: d.timeZone! };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Is this moment inside the member's hours, in their own time zone? An overnight shift belongs to the day it started. */
export function onDuty(p: Prefs, now = Date.now()): boolean {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: p.timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now).map((x) => [x.type, x.value]));
  const day = WEEKDAYS.indexOf(parts.weekday), t = `${parts.hour}:${parts.minute}`;
  if (p.from === p.to) return p.days.includes(day);
  if (p.from < p.to) return p.days.includes(day) && t >= p.from && t < p.to;
  return (p.days.includes(day) && t >= p.from) || (p.days.includes((day + 6) % 7) && t < p.to);
}
