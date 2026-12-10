// Inbox filters. Everything here is a plain function of (leads, filters) so it can be tested without a browser.
// The filters live in the URL so a view can be shared. The search box does NOT: it takes names and phone numbers,
// which must not end up in addresses, browser history or server logs.
import { STATUSES, type Lead, type LeadStatus } from "./types";

export interface Filters { state: string; practice: string; status: LeadStatus[]; language: "" | "en" | "es"; lawyer: "" | "yes" | "no" | "unknown"; from: string; to: string; source: string; spam: "" | "yes" }
export const NO_FILTERS: Filters = { state: "", practice: "", status: [], language: "", lawyer: "", from: "", to: "", source: "", spam: "" };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const oneOf = <T extends string>(v: string | null, all: readonly T[]) => (all.includes(v as T) ? (v as T) : ("" as const));

export function fromQuery(q: { get(k: string): string | null }): Filters {
  const day = (k: string) => (DAY.test(q.get(k) ?? "") ? q.get(k)! : "");
  return {
    state: q.get("state") ?? "", practice: q.get("practice") ?? "", source: q.get("source") ?? "",
    status: (q.get("status") ?? "").split(",").filter((s): s is LeadStatus => (STATUSES as readonly string[]).includes(s)),
    language: oneOf(q.get("language"), ["en", "es"] as const), lawyer: oneOf(q.get("lawyer"), ["yes", "no", "unknown"] as const),
    from: day("from"), to: day("to"), spam: oneOf(q.get("spam"), ["yes"] as const),
  };
}

export function toQuery(f: Filters): string {
  return new URLSearchParams(Object.entries({ ...f, status: f.status.join(",") }).filter(([, v]) => v) as [string, string][]).toString();
}

/** Path of the website page the lead came from ("" when unknown). */
export function sourcePage(l: Lead): string {
  try { return new URL(l.source.url).pathname; } catch { return ""; }
}

const localDay = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function applyFilters(leads: Lead[], f: Filters, search: string): Lead[] {
  const q = search.trim().toLowerCase(), digits = q.replace(/\D/g, "");
  return leads.filter((l) => {
    if (q && !(l.name.toLowerCase().includes(q) || l.id.toLowerCase().startsWith(q) || (digits.length >= 3 && /^[\d\s()+.-]+$/.test(q) && l.phone.replace(/\D/g, "").includes(digits)))) return false;
    if (f.state && l.state !== f.state) return false;
    if (f.practice && l.source.practice !== f.practice) return false;
    if (f.status.length && !f.status.includes(l.status)) return false;
    if (f.language && l.language !== f.language) return false;
    if (f.lawyer && (f.lawyer === "unknown" ? l.represented !== "" : l.represented !== f.lawyer)) return false;
    if (f.from && localDay(l.createdAt) < f.from) return false;
    if (f.to && localDay(l.createdAt) > f.to) return false;
    if (f.source && sourcePage(l) !== f.source) return false;
    if (f.spam && !l.spamSuspect) return false;
    return true;
  });
}

/** "just now", "7 min", "3 h", "2 d". */
export function age(iso: string, now: number): string {
  const min = Math.floor((now - Date.parse(iso)) / 60000);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : min < 1440 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / 1440)} d ago`;
}

/** Speed to lead: still "New" more than 5 minutes after it came in. */
export const isLate = (l: Lead, now: number) => l.status === "new" && now - Date.parse(l.createdAt) > 5 * 60000;
