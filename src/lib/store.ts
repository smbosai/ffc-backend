// Repository interface + in-memory implementation with FAKE sample data.
// Nothing outside this file knows where leads live.
import type { AuditEvent, Lead, LeadFilters, LeadStatus, Note } from "./types";
import type { IntakeInput } from "./validate";
import { usingDatabase } from "./mode";
import { DbStore } from "./store-db";

export interface IntakeMeta { ip: string; userAgent: string }

export interface LeadStore {
  list(f: LeadFilters): Promise<Lead[]>;
  get(id: string): Promise<Lead | null>;
  create(input: IntakeInput, channel: Lead["source"]["channel"], meta: IntakeMeta): Promise<Lead>;
  setStatus(id: string, status: LeadStatus, actor: string): Promise<Lead | null>;
  notes(leadId: string): Promise<Note[]>;
  addNote(leadId: string, author: string, body: string): Promise<Note | null>;
  audit(leadId: string): Promise<AuditEvent[]>;
  record(e: Omit<AuditEvent, "id" | "at">): Promise<void>;
  /** Fixed-window rate limit. Returns false when `key` has used up `limit` hits in the current window. */
  allow(key: string, limit: number, windowSec: number): Promise<boolean>;
}

const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

function sample(i: number, p: Partial<Lead> & { name: string }): Lead {
  const created = ago(i * 7 + 1);
  return {
    id: `sample-${i}`, createdAt: created, updatedAt: created, status: "new",
    phone: "(555) 010-01" + String(10 + i), email: "", bestTime: "", language: "en",
    accidentType: "Car accident", state: "FL", city: "Miami", accidentDate: "", where: "", description: "",
    injured: "yes", treatment: "yes", fault: "no", represented: "no",
    consent: { given: true, version: "2026-12-v1", text: "FAKE SAMPLE consent text.", ip: "", userAgent: "", at: created, sourceUrl: "https://faultfreeclaims.com/get-started" },
    source: { url: "https://faultfreeclaims.com/get-started", state: "FL", city: "miami", practice: "car-accident", lang: "en", utm: {}, channel: "website" },
    ...p,
  };
}

// FAKE people and 555 numbers only.
const seed: Lead[] = [
  sample(0, { name: "Test Person One", description: "Rear-ended at a red light, neck pain.", accidentDate: "2026-12-05" }),
  sample(1, { name: "Prueba Dos", language: "es", state: "TX", city: "Houston", accidentType: "Truck accident", fault: "unsure", description: "Choque con camión en la autopista.", source: { url: "https://faultfreeclaims.com/es/get-started", state: "TX", city: "houston", practice: "truck-accident", lang: "es", utm: { utm_source: "google" }, channel: "website" } }),
  sample(2, { name: "Test Person Three", status: "contacted", state: "GA", city: "Atlanta", accidentType: "Motorcycle accident", treatment: "notyet" }),
  sample(3, { name: "Test Person Four", status: "qualified", state: "FL", city: "Tampa", accidentType: "Slip and fall", fault: "partly" }),
  sample(4, { name: "Test Person Five", status: "sent_to_attorney", state: "NC", city: "Charlotte", represented: "no" }),
  sample(5, { name: "Test Person Six", status: "closed_lost", state: "FL", city: "Orlando", represented: "yes" }),
];

class MemoryStore implements LeadStore {
  private leads = new Map<string, Lead>(seed.map((l) => [l.id, l]));
  private _notes: Note[] = [];
  private _audit: AuditEvent[] = [];

  async list(f: LeadFilters) {
    return [...this.leads.values()]
      .filter((l) => (!f.status || l.status === f.status) && (!f.state || l.state === f.state) &&
        (!f.accidentType || l.accidentType === f.accidentType) && (!f.language || l.language === f.language))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async get(id: string) { return this.leads.get(id) ?? null; }
  async create(input: IntakeInput, channel: Lead["source"]["channel"], meta: IntakeMeta) {
    const t = now();
    const place = input.source.state || "";
    const lead: Lead = {
      id: uid(), createdAt: t, updatedAt: t, status: "new",
      name: input.name, phone: input.phone, email: input.email, bestTime: input.bestTime, language: input.source.lang,
      accidentType: input.accidentType, state: place, city: input.source.city, accidentDate: input.date, where: input.where,
      description: input.description, injured: input.injured, treatment: input.treatment, fault: input.fault, represented: input.represented,
      consent: { given: true, version: input.consentVersion, text: input.consentText, ip: meta.ip, userAgent: meta.userAgent, at: t, sourceUrl: input.source.url },
      source: { url: input.source.url, state: input.source.state, city: input.source.city, practice: input.source.practice, lang: input.source.lang, utm: input.source.utm, channel },
    };
    this.leads.set(lead.id, lead);
    await this.record({ leadId: lead.id, actor: "intake", action: "lead.created", detail: { channel } });
    return lead;
  }
  async setStatus(id: string, status: LeadStatus, actor: string) {
    const l = this.leads.get(id);
    if (!l) return null;
    const from = l.status;
    l.status = status; l.updatedAt = now();
    await this.record({ leadId: id, actor, action: "lead.status_changed", detail: { from, to: status } });
    return l;
  }
  async notes(leadId: string) { return this._notes.filter((n) => n.leadId === leadId); }
  async addNote(leadId: string, author: string, body: string) {
    if (!this.leads.has(leadId)) return null;
    const n: Note = { id: uid(), leadId, author, body, createdAt: now() };
    this._notes.push(n);
    await this.record({ leadId, actor: author, action: "note.added", detail: {} });
    return n;
  }
  async audit(leadId: string) { return this._audit.filter((e) => e.leadId === leadId); }
  async record(e: Omit<AuditEvent, "id" | "at">) { this._audit.push({ ...e, id: uid(), at: now() }); }
  private hits = new Map<string, { start: number; n: number }>();
  async allow(key: string, limit: number, windowSec: number) {
    const t = Date.now(), h = this.hits.get(key);
    if (!h || t - h.start >= windowSec * 1000) { this.hits.set(key, { start: t, n: 1 }); return true; }
    h.n += 1;
    return h.n <= limit;
  }
}

const g = globalThis as unknown as { __ffcStore?: LeadStore };
// FFC_LEADS_DATABASE_URL set -> Postgres (Neon); otherwise fake in-memory sample data.
export const store: LeadStore = (g.__ffcStore ??= usingDatabase() ? new DbStore() : new MemoryStore());
