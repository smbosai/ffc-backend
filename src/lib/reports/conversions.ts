// Offline conversions for Google Ads: tell Google which ad clicks became good leads and signed cases. The file holds a
// click id, a conversion name, a time and an optional value: never a name, phone or any other personal detail.
// One case per person, only with a recorded consent, a click id still inside its 90 days, and not spam or opted out.
// "Exported" is written to each lead's audit trail, so a conversion goes out once unless an admin asks again.
import { db, withTxDb } from "../../db";
import { auditEvents, conversionSettings as table } from "../../db/schema";
import { usingDatabase } from "../mode";
import { store } from "../store";
import type { AuditEvent, Lead } from "../types";
import { reportCases, type ReportCase } from "./read";

export const EVENTS = ["qualified", "accepted", "signed"] as const;
export type EventKey = (typeof EVENTS)[number];
export type FileKind = "gclid" | "braid";
export type Settings = Record<EventKey, { name: string; value: string }>; // value "" = none sent
export const CURRENCY = "USD";
export const TIME_ZONE = "America/New_York";
export const DEFAULT_SETTINGS: Settings = {
  qualified: { name: "FFC Qualified Lead", value: "" },
  accepted: { name: "FFC Firm Accepted", value: "" },
  signed: { name: "FFC Signed Case", value: "" },
};

// A database table in database mode, memory with sample data.
const g = globalThis as unknown as { __ffcConversions?: Settings };
export async function conversionSettings(): Promise<Settings> {
  if (!usingDatabase()) return g.__ffcConversions ?? DEFAULT_SETTINGS;
  const out = structuredClone(DEFAULT_SETTINGS);
  for (const r of await db().select().from(table)) if (r.event in out) out[r.event as EventKey] = { name: r.name, value: r.value };
  return out;
}

/** Names must not break the file or run as a spreadsheet formula; values are plain amounts. Audited with the change. */
export async function saveConversionSettings(b: unknown, actor: string): Promise<Settings | null> {
  const d = b as Partial<Record<EventKey, { name?: unknown; value?: unknown }>> | null;
  const out = {} as Settings;
  for (const k of EVENTS) {
    const name = typeof d?.[k]?.name === "string" ? (d[k]!.name as string).trim() : "";
    const value = typeof d?.[k]?.value === "string" ? (d[k]!.value as string).trim() : "";
    if (!/^[A-Za-z0-9][A-Za-z0-9 _().-]{0,99}$/.test(name) || !(value === "" || /^\d{1,7}(\.\d{1,2})?$/.test(value))) return null;
    out[k] = { name, value };
  }
  if (new Set(EVENTS.map((k) => out[k].name)).size !== EVENTS.length) return null;
  const event = { leadId: null, actor, action: "conversion.settings" as const, detail: Object.fromEntries(EVENTS.map((k) => [k, `${out[k].name} / ${out[k].value || "no value"}`])) };
  if (!usingDatabase()) {
    g.__ffcConversions = out;
    await store.record(event);
  } else {
    await withTxDb((d2) => d2.transaction(async (tx) => {
      await tx.delete(table); // all three at once, so swapping two names cannot trip the unique rule
      await tx.insert(table).values(EVENTS.map((k) => ({ event: k, ...out[k] })));
      await tx.insert(auditEvents).values(event);
    }));
  }
  return out;
}

/** "2026-12-10 13:00:00-0500": one of Google's formats, with the offset on every row. */
export function adsTime(iso: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "longOffset" })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}${p.timeZoneName.replace("GMT", "").replace(":", "") || "+0000"}`;
}

export interface Conversion { leadId: string; event: EventKey; at: string; file: FileKind; id: { kind: "gclid" | "gbraid" | "wbraid"; value: string }; exportedAt: string | null; beforeClick: boolean }

const first = (list: (string | null | undefined)[]) => list.filter((x): x is string => Boolean(x)).sort()[0] ?? null;
// Deleted on request.
const erased = (c: ReportCase) => Boolean(c.lead.erasure) || c.audit.some((e) => e.action === "consent.pii_erased");
const consented = (l: Lead) => l.consent.given && Boolean(l.consentProofs?.some((p) => p.record.kind === "consent"));

export async function conversions(): Promise<Conversion[]> {
  const cases = await reportCases(), byId = new Map(cases.map((c) => [c.lead.id, c]));
  const leads = cases.map((c) => c.lead);
  const out: Conversion[] = [];
  for (const head of leads.filter((l) => !l.duplicateOf)) {
    const members = [head, ...leads.filter((l) => l.duplicateOf === head.id)];
    // Any one of their requests can rule the person out: the click id sent may come from any of them.
    if (head.spamSuspect || !members.every(consented)) continue;
    if (members.some((m) => erased(byId.get(m.id)!))) continue;
    if ((await Promise.all(members.map((m) => store.isDoNotContact(m.phone)))).some(Boolean)) continue;
    // The first request's click, else a later request's.
    let id: Conversion["id"] | null = null;
    let clickedBy = ""; // when the request carrying that click arrived: the click itself was no later
    for (const m of members.filter((x) => !x.spamSuspect)) {
      const c = await store.clickIds(m.id); // empty once past its retention
      const kind = (["gclid", "gbraid", "wbraid"] as const).find((k) => /^[A-Za-z0-9]/.test(c[k] ?? ""));
      if (kind) { id = { kind, value: c[kind]! }; clickedBy = m.createdAt; break; }
    }
    if (!id) continue;
    const audit = members.flatMap((m) => byId.get(m.id)!.audit), refs = members.flatMap((m) => byId.get(m.id)!.referrals);
    const when = (match: (e: AuditEvent) => boolean) => first(audit.filter(match).map((e) => e.at));
    const times: Record<EventKey, string | null> = {
      qualified: first([when((e) => e.action === "lead.status_changed" && e.detail.to === "qualified"), ...refs.map((r) => r.sentAt)]),
      // The firm acknowledging (in its portal, or confirmed by phone or email) is its acceptance; not one taken back.
      accepted: first(refs.filter((r) => !r.revokedAt).map((r) => r.acknowledgedAt)),
      // Only while it is still signed: a signing that was undone before export is not sent.
      signed: refs.some((r) => !r.revokedAt && r.outcome === "signed") || members.some((m) => m.status === "signed")
        ? first([when((e) => e.action === "practice.outcome" && e.detail.update === "signed"), when((e) => e.action === "lead.status_changed" && e.detail.to === "signed")])
        : null,
    };
    for (const event of EVENTS) {
      const at = times[event];
      if (at) out.push({ leadId: head.id, event, at, file: id.kind === "gclid" ? "gclid" : "braid", id, exportedAt: when((e) => e.action === "conversion.exported" && e.detail.event === event),
        beforeClick: Date.parse(at) < Date.parse(clickedBy) }); // e.g. a later click: it did not cause this, and Google refuses it
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * `gclid` is Google's documented column layout. Google's help pages do not give a file column for GBRAID or WBRAID, so
 * those rows go in their own file, to be checked against the current template, and can never spoil the main upload.
 */
export function csv(rows: Conversion[], file: FileKind, settings: Settings): string {
  const head = [...(file === "gclid" ? ["Google Click ID"] : ["GBRAID", "WBRAID"]), "Conversion Name", "Conversion Time", "Conversion Value", "Conversion Currency"];
  const lines = rows.map((r) => {
    const s = settings[r.event];
    return [...(file === "gclid" ? [r.id.value] : [r.id.kind === "gbraid" ? r.id.value : "", r.id.kind === "wbraid" ? r.id.value : ""]), s.name, adsTime(r.at), s.value, s.value ? CURRENCY : ""].join(",");
  });
  return [head.join(","), ...lines].join("\r\n") + "\r\n";
}

/** Build a file and mark what is in it. `again` also includes what was exported before. */
export async function exportConversions(file: FileKind, again: boolean, actor: string): Promise<{ csv: string; count: number }> {
  const rows = (await conversions()).filter((r) => r.file === file && !r.beforeClick && (again || !r.exportedAt));
  for (const r of rows) await store.record({ leadId: r.leadId, actor, action: "conversion.exported", detail: { event: r.event, file, ...(r.exportedAt ? { again: "yes" } : {}) } });
  return { csv: csv(rows, file, await conversionSettings()), count: rows.length };
}
