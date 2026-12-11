// When a firm takes new leads, and how many. Admin sets it; a firm owner may change their own hours and vacation.
// SAMPLE MODE: kept in memory, like pauses. A firm with nothing set is open 24/7 with no caps.
export const TIME_ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles"] as const;
export const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export interface Span { open: string; close: string } // "HH:MM", close may be "24:00"
export interface Schedule {
  always: boolean; // 24/7: `days` is kept but ignored
  tz: (typeof TIME_ZONES)[number];
  days: (Span | null)[]; // 7 entries, Sunday first; null = closed
  vacations: { from: string; to: string }[]; // YYYY-MM-DD, both days included
  dailyCap: number; // 0 = no cap
  monthlyCap: number;
}
export const DEFAULT_SCHEDULE: Schedule = { always: true, tz: "America/New_York", days: [null, ...Array(5).fill({ open: "09:00", close: "17:00" }), null], vacations: [], dailyCap: 0, monthlyCap: 0 };

const g = globalThis as unknown as { __ffcSchedules?: Map<string, Schedule> };
const map = () => (g.__ffcSchedules ??= new Map());
export const scheduleOf = (attorneyId: string): Schedule => map().get(attorneyId) ?? DEFAULT_SCHEDULE;
export const setSchedule = (attorneyId: string, s: Schedule) => { map().set(attorneyId, s); };

const formats = new Map<string, Intl.DateTimeFormat>(); // building one is slow, and opensAt asks thousands of times
const format = (tz: string) => formats.get(tz) ?? formats.set(tz, new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" })).get(tz)!;

/** The date, weekday and time on the firm's own clock. */
export function localTime(now: number, tz: string): { date: string; day: number; time: string } {
  const p = Object.fromEntries(format(tz).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, day: DAYS.indexOf(p.weekday as (typeof DAYS)[number]), time: `${p.hour}:${p.minute}` };
}

export function closedNow(s: Schedule, now: number): "vacation" | "outside_hours" | null {
  const t = localTime(now, s.tz);
  if (s.vacations.some((v) => t.date >= v.from && t.date <= v.to)) return "vacation";
  if (s.always) return null;
  const span = s.days[t.day];
  return span && t.time >= span.open && t.time < span.close ? null : "outside_hours";
}

/** A lead is only held for an opening this close (a weekend plus a holiday). Anything later goes to staff. */
export const MAX_HOLD_MS = 4 * 86_400_000;

/** The first minute after `from` when the firm is open, or null if there is none within the hold limit. */
export function opensAt(s: Schedule, from: number): number | null {
  for (let t = Math.floor(from / 60_000 + 1) * 60_000; t <= from + MAX_HOLD_MS; t += 60_000) if (!closedNow(s, t)) return t;
  return null;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const date = (v: unknown): v is string => typeof v === "string" && DATE.test(v) && !Number.isNaN(Date.parse(v));
const cap = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10_000;

/** A full new schedule from a request body, or the name of what is wrong. `caps` false = the firm's own edit. */
export function parseSchedule(b: Record<string, unknown>, current: Schedule, caps: boolean): Schedule | string {
  if (!caps && (b.dailyCap !== undefined || b.monthlyCap !== undefined)) return "caps_are_set_by_ffc";
  if (typeof b.always !== "boolean") return "always";
  const tz = TIME_ZONES.find((z) => z === b.tz);
  if (!tz) return "tz";
  if (!Array.isArray(b.days) || b.days.length !== 7) return "days";
  const days: (Span | null)[] = [];
  for (const d of b.days as (Partial<Span> | null)[]) {
    if (d === null) { days.push(null); continue; }
    const { open, close } = d ?? {};
    if (typeof open !== "string" || typeof close !== "string" || !TIME.test(open) || !(TIME.test(close) || close === "24:00") || open >= close) return "days";
    days.push({ open, close });
  }
  if (!b.always && days.every((d) => d === null)) return "no_open_day"; // pausing is the switch, not an empty week
  if (!Array.isArray(b.vacations) || b.vacations.length > 20) return "vacations";
  const vacations: Schedule["vacations"] = [];
  for (const v of b.vacations as { from?: unknown; to?: unknown }[]) {
    if (!date(v?.from) || !date(v?.to) || v.from > v.to) return "vacations";
    vacations.push({ from: v.from, to: v.to });
  }
  const dailyCap = caps ? b.dailyCap : current.dailyCap, monthlyCap = caps ? b.monthlyCap : current.monthlyCap;
  if (!cap(dailyCap) || !cap(monthlyCap)) return "caps";
  return { always: b.always, tz, days, vacations, dailyCap, monthlyCap };
}

/** "old -> new" for the audit. Built only from validated values, so it holds no free text. */
export function scheduleChanges(a: Schedule, b: Schedule): string {
  const hours = (s: Schedule) => (s.always ? "24/7" : s.days.map((d, i) => (d ? `${DAYS[i]} ${d.open}-${d.close}` : "")).filter(Boolean).join(", "));
  const away = (s: Schedule) => s.vacations.map((v) => `${v.from} to ${v.to}`).join(", ") || "(none)";
  const rows: [string, string, string][] = [
    ["hours", hours(a), hours(b)], ["time zone", a.tz, b.tz], ["vacation", away(a), away(b)],
    ["daily cap", String(a.dailyCap || "none"), String(b.dailyCap || "none")], ["monthly cap", String(a.monthlyCap || "none"), String(b.monthlyCap || "none")],
  ];
  return rows.filter(([, x, y]) => x !== y).map(([k, x, y]) => `${k}: ${x} -> ${y}`).join("; ");
}
