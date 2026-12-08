import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditEvents, intakeHits, leads, notes } from "@/db/schema";
import type { AuditEvent, Lead, LeadFilters, LeadStatus, Note } from "./types";
import type { IntakeInput } from "./validate";
import type { IntakeMeta, LeadStore } from "./store";

type Row = typeof leads.$inferSelect;
const iso = (d: Date) => d.toISOString();

function toLead(r: Row): Lead {
  return {
    id: r.id, createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt), status: r.status,
    name: r.name, phone: r.phone, email: r.email, bestTime: r.bestTime as Lead["bestTime"], language: r.language as Lead["language"],
    accidentType: r.accidentType, state: r.state, city: r.city, accidentDate: r.accidentDate ?? "", where: r.where,
    description: r.description, injured: r.injured as Lead["injured"], treatment: r.treatment as Lead["treatment"],
    fault: r.fault as Lead["fault"], represented: r.represented as Lead["represented"],
    consent: { given: r.consentGiven, version: r.consentVersion, text: r.consentText, ip: r.consentIp, userAgent: r.consentUserAgent, at: iso(r.consentAt), sourceUrl: r.consentSourceUrl },
    source: {
      url: r.sourceUrl, state: r.state, city: r.city, practice: r.sourcePractice, lang: r.language as Lead["language"],
      utm: r.utm as Lead["source"]["utm"], channel: r.sourceChannel as Lead["source"]["channel"],
    },
  };
}

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class DbStore implements LeadStore {
  async list(f: LeadFilters) {
    const c = [
      f.status && eq(leads.status, f.status), f.state && eq(leads.state, f.state),
      f.accidentType && eq(leads.accidentType, f.accidentType), f.language && eq(leads.language, f.language),
    ].filter(Boolean) as ReturnType<typeof eq>[];
    const rows = await db().select().from(leads).where(c.length ? and(...c) : undefined).orderBy(desc(leads.createdAt)).limit(500);
    return rows.map(toLead);
  }
  async get(id: string) {
    if (!uuidRe.test(id)) return null;
    const [r] = await db().select().from(leads).where(eq(leads.id, id));
    return r ? toLead(r) : null;
  }
  async create(input: IntakeInput, channel: Lead["source"]["channel"], meta: IntakeMeta) {
    const t = new Date();
    const [r] = await db().insert(leads).values({
      name: input.name, phone: input.phone, email: input.email, bestTime: input.bestTime, language: input.source.lang,
      accidentType: input.accidentType, state: input.source.state, city: input.source.city,
      accidentDate: input.date || null, where: input.where, description: input.description,
      injured: input.injured, treatment: input.treatment, fault: input.fault, represented: input.represented,
      consentGiven: true, consentVersion: input.consentVersion, consentText: input.consentText, consentIp: meta.ip, consentUserAgent: meta.userAgent, consentAt: t, consentSourceUrl: input.source.url,
      sourceUrl: input.source.url, sourceChannel: channel, sourcePractice: input.source.practice, utm: input.source.utm,
    }).returning();
    await this.record({ leadId: r.id, actor: "intake", action: "lead.created", detail: { channel } });
    return toLead(r);
  }
  async setStatus(id: string, status: LeadStatus, actor: string) {
    const before = await this.get(id);
    if (!before) return null;
    const [r] = await db().update(leads).set({ status, updatedAt: new Date() }).where(eq(leads.id, id)).returning();
    await this.record({ leadId: id, actor, action: "lead.status_changed", detail: { from: before.status, to: status } });
    return toLead(r);
  }
  async notes(leadId: string): Promise<Note[]> {
    if (!uuidRe.test(leadId)) return [];
    const rows = await db().select().from(notes).where(eq(notes.leadId, leadId)).orderBy(asc(notes.createdAt));
    return rows.map((n) => ({ id: n.id, leadId: n.leadId, author: n.author, body: n.body, createdAt: iso(n.createdAt) }));
  }
  async addNote(leadId: string, author: string, body: string) {
    if (!(await this.get(leadId))) return null;
    const [n] = await db().insert(notes).values({ leadId, author, body }).returning();
    await this.record({ leadId, actor: author, action: "note.added", detail: {} });
    return { id: n.id, leadId, author, body, createdAt: iso(n.createdAt) };
  }
  async audit(leadId: string): Promise<AuditEvent[]> {
    if (!uuidRe.test(leadId)) return [];
    const rows = await db().select().from(auditEvents).where(eq(auditEvents.leadId, leadId)).orderBy(asc(auditEvents.at));
    return rows.map((e) => ({ id: e.id, leadId: e.leadId, actor: e.actor, action: e.action as AuditEvent["action"], detail: e.detail, at: iso(e.at) }));
  }
  async record(e: Omit<AuditEvent, "id" | "at">) {
    await db().insert(auditEvents).values({ leadId: e.leadId, actor: e.actor, action: e.action, detail: e.detail });
  }
  async allow(key: string, limit: number, windowSec: number) {
    // One atomic upsert: start a new window if the old one expired, else increment.
    const [r] = await db().insert(intakeHits).values({ key, windowStart: new Date(), count: 1 })
      .onConflictDoUpdate({
        target: intakeHits.key,
        set: {
          windowStart: sql`CASE WHEN ${intakeHits.windowStart} < now() - make_interval(secs => ${windowSec}) THEN now() ELSE ${intakeHits.windowStart} END`,
          count: sql`CASE WHEN ${intakeHits.windowStart} < now() - make_interval(secs => ${windowSec}) THEN 1 ELSE ${intakeHits.count} + 1 END`,
        },
      }).returning({ count: intakeHits.count });
    return r.count <= limit;
  }
}
