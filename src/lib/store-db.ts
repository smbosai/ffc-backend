import { isTestLead, TEST_KEY } from "./test-lead";
import { canComplete, emptyOnly, practiceFor, windowOpen } from "./intake-complete";
import type { Answers } from "./validate";
import { ACTIVITY_ACTIONS } from "./activity";
import { firmAudit } from "./firm-audit";
import { and, asc, desc, eq, ne, or, sql, inArray, notInArray, gte, isNotNull, isNull, lt } from "drizzle-orm";
import { db, withTxDb } from "@/db";
import { chatSessions, aiSuggestions, attorneys, auditEvents, doNotContact, intakeHits, leads, notes, referrals, calls } from "@/db/schema";
import { auditChanges, LIST_PAGE, type AiSuggestion, type AuditEvent, type Lead, type LeadFilters, type LeadStatus, type Note, type ReferralMethod, type ReferralOutcome, type ReferralTrail, type Revoke, type ShareableField } from "./types";
import { eraseAlertRows } from "./repo/alerts";
import { eraseThreadRows } from "./repo/threads";
import { activeStops, liftStop, numberStopped, stopNumber } from "./repo/do-not-contact";
import { isNewAfterStop, STOP_ACTIONS, type StopEvent } from "./dnc";
import type { AuditAction } from "./types";
import { ERASED_NAME, ERASED_TEXT, PERSONAL_FIELDS, type DeletionRequest } from "./types";
import { clickIdCutoff } from "./click-ids";
import { answersProof, consentProof, dncHash } from "./consent-proof";
import type { AttorneyInput, IntakeInput, QualifierPatch } from "./validate";
import { practiceSlug } from "./practices";
import { covers, firmBlock } from "./referrals";
import type { IntakeMeta, LeadStore } from "./store";
import { iso, toAttorney, toLead, toReferral } from "./repo/rows";
import { callerHash, forgetCaller } from "./calls";
import { firmRepo } from "./repo/firm";
import { termsRepo } from "./repo/terms";
import { lockCase, lockKey, releaseAll, revokeReferral, sendReferral } from "./repo/referrals";
import { contactMatches, leadsCase, linkNewLead, mergeCases, unmergeFromCase } from "./repo/duplicates";
import { sameName } from "./duplicates";
import type { Db } from "./repo/firm";

const noQuery = (url: string) => url.split(/[?#]/)[0];
const dncNumber = (phone: string) => phone.replace(/\D/g, "").slice(-10);

type SRow = typeof aiSuggestions.$inferSelect;
const toSuggestion = (r: SRow): AiSuggestion => ({ id: r.id, leadId: r.leadId, createdAt: iso(r.createdAt), source: r.source, fields: r.fields as AiSuggestion["fields"], unmapped: r.unmapped,
  transcript: r.transcript, status: r.status as AiSuggestion["status"], reviewedBy: r.reviewedBy, reviewedAt: r.reviewedAt ? iso(r.reviewedAt) : null });

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * FAIL CLOSED: guards that exist on sample data and not yet in the database. While any is listed, nothing is sent to a
 * firm with a database, by hand or by the router. Empty since DB slice 2: bar license, duplicate case, do not contact and
 * accepted terms are all checked inside the send transaction (tests/db-referrals.test.cts). A firm with no license or
 * terms ON RECORD in the database is still refused, and nothing in the app writes those records yet.
 * List a guard here again to switch sending off.
 */
export const DB_REFERRAL_GUARDS_MISSING: string[] = [];

export class DbStore implements LeadStore {
  private filtered(f: LeadFilters) {
    const c = [
      f.status && eq(leads.status, f.status), f.state && eq(leads.state, f.state),
      f.practice && eq(leads.sourcePractice, f.practice), f.language && eq(leads.language, f.language),
    ].filter(Boolean) as ReturnType<typeof eq>[];
    if (!f.includeTest) c.push(sql`(${leads.utm} ->> ${TEST_KEY}) is distinct from 'yes'` as ReturnType<typeof eq>);
    return c.length ? and(...c) : undefined;
  }
  private async markAll(rows: (typeof leads.$inferSelect)[]) {
    const [events, stops] = await Promise.all([this.stops(), activeStops(db())]);
    return rows.map((r) => this.marked(toLead(r), events, stops));
  }
  async list(f: LeadFilters) {
    return this.markAll(await db().select().from(leads).where(this.filtered(f)).orderBy(desc(leads.createdAt), desc(leads.id)).limit(LIST_PAGE));
  }
  async page(f: LeadFilters, after?: string, size = LIST_PAGE) {
    const where = this.filtered(f);
    // Compared inside the database: its times are finer than the ones a page carries.
    const older = after && uuidRe.test(after) ? sql`(${leads.createdAt}, ${leads.id}) < (select created_at, id from leads where id = ${after})` : undefined;
    const [rows, [{ total }]] = await Promise.all([
      db().select().from(leads).where(and(where, older)).orderBy(desc(leads.createdAt), desc(leads.id)).limit(size + 1),
      db().select({ total: sql<number>`count(*)::int` }).from(leads).where(where),
    ]);
    const shown = await this.markAll(rows.slice(0, size));
    return { leads: shown, total, next: rows.length > size ? shown[shown.length - 1].id : null };
  }
  async everyLead(since: string) {
    const all: (typeof leads.$inferSelect)[] = [];
    for (let after: string | null = null; ; ) {
      const rows: (typeof leads.$inferSelect)[] = await db().select().from(leads)
        .where(and(this.filtered({}), since ? gte(leads.createdAt, new Date(since)) : undefined, after ? sql`${leads.id} > ${after}` : undefined)).orderBy(asc(leads.id)).limit(LIST_PAGE);
      all.push(...rows);
      if (rows.length < LIST_PAGE) return (await this.markAll(all)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      after = rows[rows.length - 1].id;
    }
  }
  async get(id: string) {
    if (!uuidRe.test(id)) return null;
    const [r] = await db().select().from(leads).where(eq(leads.id, id));
    return r ? this.marked(toLead(r), await this.stops(), await activeStops(db())) : null;
  }
  async completeIntake(key: string, answers: Answers, formId = "get-started-step2") {
    const [row] = await db().select().from(leads).where(eq(leads.intakeKey, key));
    if (!row) return "not_found" as const;
    const l = toLead(row);
    if (!canComplete(l, (await this.referrals(l.id)).length)) return "closed" as const;
    const patch = emptyOnly(l, answers);
    // "Only if still empty" is part of the UPDATE itself, so a staff edit made meanwhile is never overwritten.
    const set = Object.fromEntries(Object.entries(patch).map(([k, v]) => {
      const col = leads[k as keyof Answers];
      return [k, k === "accidentDate" ? sql`coalesce(${col}, ${v}::date)` : sql`case when ${col} = '' then ${v} else ${col} end`];
    }));
    const proof = answersProof(l, answers, formId, new Date().toISOString());
    const added = proof ? { consentProofs: sql`${leads.consentProofs} || ${JSON.stringify([proof])}::jsonb` } : {};
    // The practice is set like the other answers: only if still empty, inside the UPDATE. Routing and fees read it.
    const practice = practiceFor(l, answers);
    const slug = practice ? { sourcePractice: sql`case when ${leads.sourcePractice} = '' then ${practice} else ${leads.sourcePractice} end` } : {};
    const fields = [...Object.keys(patch), ...(practice ? ["practice"] : [])].join(",");
    // The update and its audit rows commit together, or not at all. Nothing is sent from in here (it may run twice on a deadlock).
    const r = await withTxDb((d) => d.transaction(async (tx) => {
      // Look again under the lead's row lock (a referral and an erasure take the same lock): a firm sent the lead, or a
      // deletion request, a moment after the check above must not have the lead changed or written over.
      const [held] = await tx.select({ id: leads.id, erasure: leads.erasure, createdAt: leads.createdAt }).from(leads).where(eq(leads.id, l.id)).for("update");
      if (!held || held.erasure || !windowOpen(held.createdAt)) return null;
      if ((await tx.select({ id: referrals.id }).from(referrals).where(eq(referrals.leadId, l.id)).limit(1)).length) return null;
      const [row2] = await tx.update(leads).set({ ...set, ...added, ...slug, updatedAt: new Date() }).where(eq(leads.id, l.id)).returning();
      if (proof) await tx.insert(auditEvents).values({ leadId: l.id, actor: "system", action: "consent.recorded", detail: { hash: proof.hash } });
      await tx.insert(auditEvents).values({ leadId: l.id, actor: "intake", action: "lead.updated", detail: { fields } });
      return row2;
    }));
    return r ? toLead(r) : ("closed" as const);
  }
  async clearSpam(id: string, actor: string, reason: string) {
    const before = await this.get(id);
    if (!before?.spamSuspect) return null;
    const [r] = await db().update(leads).set({ spamSuspect: "", updatedAt: new Date() }).where(and(eq(leads.id, id), ne(leads.spamSuspect, ""))).returning();
    if (!r) return null; // someone else cleared it first: one audit entry, not two
    await this.record({ leadId: id, actor, action: "lead.spam_cleared", detail: { was: before.spamSuspect, reason } });
    return toLead(r);
  }
  async clickIds(leadId: string) {
    if (!uuidRe.test(leadId)) return {};
    const [r] = await db().select({ ids: leads.clickIds }).from(leads).where(and(eq(leads.id, leadId), gte(leads.createdAt, clickIdCutoff())));
    return r?.ids ?? {};
  }
  async eraseConsentPii(leadId: string, actor: string) {
    const l = await this.get(leadId);
    if (!l) return false;
    await forgetCaller(l.phone);
    await db().update(leads).set({ consentProofs: (l.consentProofs ?? []).map(({ record, hash }) => ({ record, hash })), clickIds: null }).where(eq(leads.id, leadId));
    await this.record({ leadId, actor, action: "consent.pii_erased", detail: {} });
    return true;
  }
  async purgeClickIds(now: number = Date.now()) {
    const gone = await db().update(leads).set({ clickIds: null }).where(and(isNotNull(leads.clickIds), lt(leads.createdAt, clickIdCutoff(now)))).returning({ id: leads.id });
    return gone.length;
  }
  async testLead(key: string) {
    const [r] = await db().select().from(leads).where(eq(leads.intakeKey, key));
    const l = r ? toLead(r) : null;
    return l && isTestLead(l) ? l : null;
  }
  async create(input: IntakeInput, channel: Lead["source"]["channel"], meta: IntakeMeta) {
    const t = new Date();
    const key = meta.key || null;
    if (key) {
      const [dup] = await db().select().from(leads).where(eq(leads.intakeKey, key));
      if (dup) return { ...toLead(dup), duplicate: true };
    }
    const id = crypto.randomUUID();
    const proof = consentProof(id, input, channel, meta, t.toISOString());
    const [r] = await db().insert(leads).values({
      id, consentProofs: [proof],
      clickIds: channel === "website" && input.clickIds && Object.keys(input.clickIds).length ? input.clickIds : null,
      intakeKey: key,
      name: input.name, phone: input.phone, email: input.email, bestTime: input.bestTime, language: input.source.lang,
      accidentType: input.accidentType, state: input.source.state, city: input.source.city,
      accidentDate: input.date || null, where: input.where, description: input.description,
      injured: input.injured, treatment: input.treatment, fault: input.fault, represented: input.represented, policeReport: input.policeReport,
      accidentWhen: input.accidentWhen ?? "", otherPartyType: input.otherPartyType ?? "", otherPartyCompany: input.otherPartyCompany ?? "", spamSuspect: input.spamSuspect ?? "",
      consentGiven: true, consentVersion: input.consentVersion, consentText: input.consentText, consentIp: "", consentUserAgent: meta.userAgent, consentAt: t, consentSourceUrl: input.source.url,
      sourceUrl: input.source.url, sourceChannel: channel, sourcePractice: input.source.practice, utm: input.source.utm,
    }).onConflictDoNothing({ target: leads.intakeKey }).returning();
    if (!r) { // lost a race with a concurrent retry of the same submission: return the lead that won
      const [won] = await db().select().from(leads).where(eq(leads.intakeKey, key as string));
      return { ...toLead(won), duplicate: true };
    }
    await this.record({ leadId: r.id, actor: meta.actor ?? "intake", action: "lead.created", detail: { channel } });
    await this.record({ leadId: r.id, actor: "system", action: "consent.recorded", detail: { hash: proof.hash } });
    try {
      await this.link(r.id);
    } catch (e) {
      console.error("duplicate check failed; the lead is saved and cannot be sent until it runs", r.id, (e as Error).name);
    }
    return (await this.get(r.id)) ?? toLead(r);
  }
  async moveAndRelease(id: string, move: { from: LeadStatus; to: LeadStatus }, actor: string, detail: Record<string, string>) {
    if (!uuidRe.test(id)) return "conflict" as const;
    // The new status and the firm losing the lead happen together, or not at all.
    const taken = await withTxDb((d) => d.transaction(async (t) => {
      const tx = t as unknown as Db;
      const c = await lockCase(tx, id);
      if (!c || c.row.status !== move.from) return null;
      await tx.update(leads).set({ status: move.to, updatedAt: new Date() }).where(eq(leads.id, id));
      const ids = await releaseAll(tx, id, actor, detail);
      await tx.insert(auditEvents).values({ leadId: id, actor, action: "lead.status_changed", detail: { from: move.from, to: move.to } });
      return ids;
    }));
    return taken ? (await this.referrals(id)).filter((r) => taken.includes(r.id)) : ("conflict" as const);
  }
  async setStatus(id: string, status: LeadStatus, actor: string, expected?: LeadStatus) {
    const before = await this.get(id);
    if (!before) return null;
    // The expected status is part of the UPDATE, so two people moving the same lead cannot both succeed.
    const [r] = await db().update(leads).set({ status, updatedAt: new Date() }).where(and(eq(leads.id, id), expected ? eq(leads.status, expected) : undefined)).returning();
    if (!r) return "conflict" as const;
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
  async activity(of: { leadId: string } | { attorneyId: string }, limit: number): Promise<AuditEvent[]> {
    if ("leadId" in of && !uuidRe.test(of.leadId)) return [];
    const about = "leadId" in of ? eq(auditEvents.leadId, of.leadId) : sql`${auditEvents.detail}->>'attorneyId' = ${of.attorneyId}`;
    const rows = await db().select().from(auditEvents).where(and(inArray(auditEvents.action, [...ACTIVITY_ACTIONS]), about)).orderBy(desc(auditEvents.at)).limit(limit);
    return rows.map((e) => ({ id: e.id, leadId: e.leadId, actor: e.actor, action: e.action as AuditEvent["action"], detail: e.detail, at: iso(e.at) }));
  }
  // Not built: needs the by-number DNC table (roadmap, with the DB tables). Nothing writes an opt-out in DB mode yet.
  private async stops(): Promise<StopEvent[]> {
    const rows = await db().select({ e: auditEvents, phone: leads.phone }).from(auditEvents).leftJoin(leads, eq(leads.id, auditEvents.leadId))
      .where(inArray(auditEvents.action, [...STOP_ACTIONS])).orderBy(asc(auditEvents.at));
    return rows.map(({ e, phone }) => ({ action: e.action, at: iso(e.at), leadId: e.leadId ?? "", number: dncNumber(phone ?? ""), hash: (e.detail as Record<string, string>).phone ?? "" }));
  }
  // The by-number list is the one source of "stopped"; the audit events only say which request carried the stop.
  async isDoNotContact(phone: string): Promise<boolean> {
    return numberStopped(db(), phone);
  }
  private marked(l: Lead, events: StopEvent[], stops: Map<string, string>): Lead {
    const hash = dncHash(l.phone);
    const stop = stops.get(hash) ?? null;
    const unknown = !hash && /\d/.test(l.phone); // no key: we cannot know, so do not contact
    return { ...l, doNotContact: Boolean(l.erasure) || unknown || stop !== null, newAfterStop: stop !== null && isNewAfterStop(l, stop, events) ? stop : undefined };
  }
  async addStop(hash: string, actor: string, reason: string) {
    // One at a time per number, so two admins adding it at once write one audit row: the second finds it standing.
    return withTxDb((d) => d.transaction(async (t) => {
      const tx = t as unknown as Db;
      await lockKey(tx, `dnc:${hash}`);
      const [row] = await tx.select({ liftedAt: doNotContact.liftedAt }).from(doNotContact).where(eq(doNotContact.numberHash, hash));
      if (row && row.liftedAt === null) return false;
      await tx.insert(auditEvents).values({ leadId: null, actor, action: "dnc.hashed", detail: { phone: hash, channel: "staff_number", ...(reason ? { reason } : {}) } });
      await stopNumber(tx, hash, actor);
      return true;
    }));
  }
  // A scan over the leads (the phone is stored as typed). Fine at today's size; add an index on the 10 digits if it grows.
  async leadsWithNumber(ten: string) {
    return this.markAll(await db().select().from(leads).where(sql`right(regexp_replace(${leads.phone}, '\\D', '', 'g'), 10) = ${ten}`));
  }
  async clearStop(leadId: string, actor: string, verification: string) {
    const l = await this.get(leadId);
    if (!l?.newAfterStop) return false;
    await this.record({ leadId, actor, action: "dnc.cleared", detail: { verification, phone: dncHash(l.phone) } });
    await withTxDb((d) => leadsCase(d as unknown as Db, leadId));
    return true;
  }
  // One transaction, the "erased" marker last: a failure changes nothing, and a retry works.
  async eraseLead(leadId: string, actor: string, request: DeletionRequest, tasks: string[] = []) {
    const l = await this.get(leadId);
    if (!l) return false;
    const stopNumberToo = request.neverContact || (await this.isDoNotContact(l.phone)); // judged on what we read; hashed from the locked row below
    const { note: _note, ...codes } = request; // eslint-disable-line @typescript-eslint/no-unused-vars
    return withTxDb((d) => d.transaction(async (tx) => {
      // Lock the case first, as sending a lead and step 2 do, and read everything the erasure rewrites from the locked row:
      // a consent proof added, or a firm sent the lead, a moment before is kept in step with what is erased, not dropped.
      const locked = await lockCase(tx as unknown as Db, leadId);
      if (!locked) return false;
      const row = locked.row;
      if (row.erasure) return true; // a repeated request: already erased, so no second audit row, note or notice
      const hash = stopNumberToo ? dncHash(row.phone) : "";
      const shared = await tx.select().from(referrals).where(eq(referrals.leadId, leadId));
      const { utm_term: _term, utm_content: _content, ...utm } = row.utm; // eslint-disable-line @typescript-eslint/no-unused-vars
      const log = (action: AuditAction, detail: Record<string, string>) => tx.insert(auditEvents).values({ leadId, actor, action, detail });
      await eraseAlertRows(tx as unknown as Parameters<typeof eraseAlertRows>[0], leadId);
      await eraseThreadRows(tx as unknown as Parameters<typeof eraseThreadRows>[0], leadId);
      for (const step of [
        log("consent.pii_erased", {}),
        log("lead.erased", { requestedBy: request.requestedBy, channel: request.channel, verification: request.verification }),
        ...(hash ? [log("dnc.hashed", { phone: hash })] : []),
        tx.update(notes).set({ body: ERASED_TEXT }).where(eq(notes.leadId, leadId)),
        tx.update(aiSuggestions).set({ fields: {}, unmapped: {}, transcript: [] }).where(eq(aiSuggestions.leadId, leadId)),
        tx.update(aiSuggestions).set({ status: "rejected" }).where(and(eq(aiSuggestions.leadId, leadId), eq(aiSuggestions.status, "pending"))),
        ...shared.map((r) => {
          const snapshot = { ...r.snapshot };
          for (const k of PERSONAL_FIELDS) if (snapshot[k]) snapshot[k] = ERASED_TEXT;
          return tx.update(referrals).set({ snapshot, note: "" }).where(eq(referrals.id, r.id));
        }),
        ...tasks.map((body) => tx.insert(notes).values({ leadId, author: actor, body })),
        tx.update(leads).set({
          name: ERASED_NAME, phone: "", email: "", where: "", description: "", otherPartyCompany: "", consentUserAgent: "", consentIp: "", utm,
          sourceUrl: noQuery(row.sourceUrl), consentSourceUrl: noQuery(row.consentSourceUrl),
          consentProofs: (row.consentProofs ?? []).map(({ record, hash: sealed }) => ({ record, hash: sealed })), clickIds: null,
          erasure: { ...codes, at: new Date().toISOString(), by: actor }, updatedAt: new Date(),
        }).where(eq(leads.id, leadId)),
      ]) await step; // in order, one at a time: one connection
      await tx.delete(chatSessions).where(eq(chatSessions.leadId, leadId));
      const caller = callerHash(row.phone);
      if (caller) await tx.update(calls).set({ callerHash: "", last4: "" }).where(eq(calls.callerHash, caller));
      if (hash) await stopNumber(tx, hash, actor);
      return true;
    }));
  }
  async caseOf(leadId: string) {
    const l = await this.get(leadId);
    return l ? this.some(or(eq(leads.id, l.duplicateOf ?? l.id), eq(leads.duplicateOf, l.duplicateOf ?? l.id))) : [];
  }
  async duplicateCandidates(leadId: string) {
    const l = await this.get(leadId);
    if (!l) return [];
    const mine = new Set((await this.caseOf(leadId)).map((x) => x.id));
    const ids = (await contactMatches(db() as unknown as Db, { ...l, utm: l.source.utm })).filter((x) => !mine.has(x.id) && sameName(x.name, l.name)).map((x) => x.id);
    return ids.length ? this.some(inArray(leads.id, ids)) : [];
  }
  async relatedLeads(leadId: string) {
    const l = await this.get(leadId);
    if (!l) return [];
    const mine = (await this.caseOf(leadId)).map((x) => x.id);
    // Leads that point at this case, and the case this one points at.
    const theirs = l.relatedTo ? (await this.caseOf(l.relatedTo)).map((x) => x.id) : [];
    return (await this.some(or(inArray(leads.relatedTo, mine), theirs.length ? inArray(leads.id, theirs) : undefined))).filter((x) => !mine.includes(x.id));
  }
  async mergeLeads(leadId: string, otherId: string, actor: string, reason: string, nameDiffers = false) {
    if (!uuidRe.test(leadId) || !uuidRe.test(otherId)) return "nothing" as const;
    return withTxDb((d) => mergeCases(d as unknown as Db, leadId, otherId, actor, reason, nameDiffers));
  }
  async unmergeLead(leadId: string, actor: string, reason: string) {
    return uuidRe.test(leadId) && withTxDb((d) => unmergeFromCase(d as unknown as Db, leadId, actor, reason));
  }
  private async some(where: ReturnType<typeof or>) {
    const [rows, events, stops] = await Promise.all([db().select().from(leads).where(where).orderBy(asc(leads.createdAt)), this.stops(), activeStops(db())]);
    return rows.map((r) => this.marked(toLead(r), events, stops));
  }
  private async link(leadId: string) {
    await withTxDb((d) => linkNewLead(d as unknown as Db, leadId));
  }
  // Not built with a database yet: filling empty answers needs somewhere to record where each one came from.
  async fillFromDuplicate(): Promise<string[]> { return []; }
  async record(e: Omit<AuditEvent, "id" | "at">) {
    const row = { leadId: e.leadId, actor: e.actor, action: e.action, detail: e.detail };
    if (!(STOP_ACTIONS as readonly string[]).includes(e.action)) { await db().insert(auditEvents).values(row); return; }
    // A stop or its lift: the audit row and the by-number list change together.
    const lead = e.detail.phone || !e.leadId ? undefined : await this.get(e.leadId);
    const hash = e.detail.phone || (lead ? dncHash(lead.phone) : "");
    await withTxDb((d) => d.transaction(async (tx) => {
      await tx.insert(auditEvents).values(row);
      if (!hash) return;
      if (e.action === "dnc.cleared") await liftStop(tx, hash, e.actor, e.detail.verification ?? "");
      else await stopNumber(tx, hash, e.actor);
    }));
  }
  async addSuggestion(leadId: string, x: { source: string; fields: AiSuggestion["fields"]; unmapped: Record<string, string>; transcript: AiSuggestion["transcript"] }) {
    if (!(await this.get(leadId))) return null;
    const [r] = await db().insert(aiSuggestions).values({ leadId, source: x.source, fields: x.fields as Record<string, string>, unmapped: x.unmapped, transcript: x.transcript }).returning();
    await this.record({ leadId, actor: x.source, action: "ai.suggestion_created", detail: { fields: Object.keys(x.fields).join(",") } });
    return toSuggestion(r);
  }
  async suggestions(leadId: string) {
    if (!uuidRe.test(leadId)) return [];
    return (await db().select().from(aiSuggestions).where(eq(aiSuggestions.leadId, leadId)).orderBy(asc(aiSuggestions.createdAt))).map(toSuggestion);
  }
  async reviewSuggestion(id: string, decision: "accept" | "reject", actor: string, edits?: AiSuggestion["fields"]) {
    if (!uuidRe.test(id)) return "not_found" as const;
    // Claim the review atomically so two staff members cannot both apply it.
    const [r] = await db().update(aiSuggestions).set({ status: decision === "accept" ? "accepted" : "rejected", reviewedBy: actor, reviewedAt: new Date() })
      .where(and(eq(aiSuggestions.id, id), eq(aiSuggestions.status, "pending"))).returning();
    if (!r) { const [e] = await db().select().from(aiSuggestions).where(eq(aiSuggestions.id, id)); return e ? ("already_reviewed" as const) : ("not_found" as const); }
    const kept: string[] = [];
    let changes = "";
    if (decision === "accept") {
      const { represented, ...patch } = edits ?? (r.fields as AiSuggestion["fields"]);
      const before = await this.get(r.leadId);
      // The suggestion may be stale: it can never undo "already has a lawyer". The condition is in the UPDATE itself,
      // so a lawyer recorded between the read and the write still wins. Staff change that answer on the lead itself.
      let applied: AiSuggestion["fields"] = patch;
      if (represented !== undefined) {
        const set = await db().update(leads).set({ represented, updatedAt: new Date() })
          .where(and(eq(leads.id, r.leadId), represented === "yes" ? undefined : ne(leads.represented, "yes"))).returning({ id: leads.id });
        if (set.length) applied = { ...patch, represented };
        else kept.push("represented");
      }
      if (before) changes = auditChanges(before, applied);
      if (Object.keys(applied).length) await this.updateQualifier(r.leadId, patch, actor);
    }
    await this.record({ leadId: r.leadId, actor, action: decision === "accept" ? "ai.review_approved" : "ai.review_rejected", detail: { suggestionId: id, changes, kept: kept.join(",") } });
    return { ...toSuggestion(r), kept };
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
  async updateQualifier(id: string, patch: QualifierPatch, actor: string) {
    if (!uuidRe.test(id)) return null;
    const before = await this.get(id);
    if (before?.erasure) return null;
    const { accidentDate, ...rest } = patch;
    const [r] = await db().update(leads).set({
      ...rest, ...(rest.accidentType !== undefined ? { sourcePractice: practiceSlug("", rest.accidentType) } : {}), ...(accidentDate !== undefined ? { accidentDate: accidentDate || null } : {}),
      updatedAt: new Date(), qualifiedAt: new Date(), qualifiedBy: actor === "ai" ? "ai" : "staff",
    }).where(eq(leads.id, id)).returning();
    if (!r) return null;
    await this.record({ leadId: id, actor, action: "lead.updated", detail: { fields: Object.keys(patch).join(","), changes: before ? auditChanges(before, patch) : "" } });
    return toLead(r);
  }
  async attorneys() { return (await db().select().from(attorneys).orderBy(asc(attorneys.firm))).map(toAttorney); }
  async attorney(id: string) {
    if (!uuidRe.test(id)) return null;
    const [a] = await db().select().from(attorneys).where(eq(attorneys.id, id));
    return a ? toAttorney(a) : null;
  }
  async createAttorney(i: AttorneyInput, actor: string) {
    const [a] = await db().insert(attorneys).values(i).returning();
    await db().insert(auditEvents).values({ leadId: null, actor, action: "attorney.created", detail: { attorneyId: a.id } });
    return toAttorney(a);
  }
  async updateAttorney(id: string, patch: Partial<AttorneyInput>, actor: string) {
    if (!uuidRe.test(id)) return null;
    const before = await this.attorney(id);
    if (!before) return null;
    const [a] = await db().update(attorneys).set(patch).where(eq(attorneys.id, id)).returning();
    if (!a) return null;
    if (patch.active === false) await (await import("./firm-users")).endFirmSessions(id); // imported late: auth needs the store
    await db().insert(auditEvents).values({ leadId: null, actor, action: "attorney.updated", detail: firmAudit(before, patch) });
    return toAttorney(a);
  }
  async firmStanding(lead: Lead) {
    const fit = (await this.attorneys()).filter((a) => covers(a, lead));
    return withTxDb(async (d) => {
      const out = [];
      for (const a of fit) {
        const mine = firmRepo(d as unknown as Db, a.id);
        const can = { paused: Boolean(await mine.pause()), terms: (await termsRepo(d as unknown as Db, a.id).acceptedVersion()) !== null, licensed: await mine.licenceOk(lead.state) };
        out.push({ attorney: a, block: firmBlock(a, lead, can) });
      }
      return out;
    });
  }
  async matches(lead: Lead) { return (await this.isDoNotContact(lead.phone)) ? [] : (await this.firmStanding(lead)).filter((x) => !x.block).map((x) => x.attorney); }
  async refer(leadId: string, attorneyId: string, actor: string, o: { fields: ShareableField[] | null; method: ReferralMethod; note: string; alsoReason?: string }) {
    if (DB_REFERRAL_GUARDS_MISSING.length) return "referrals_off" as const;
    if (!uuidRe.test(leadId)) return "no_lead" as const;
    if (!uuidRe.test(attorneyId)) return "no_attorney" as const;
    const lead = await this.get(leadId); if (lead && isTestLead(lead)) return "test_lead" as const; // a go-live check is never sent
    await this.link(leadId); // does nothing if the duplicate check already ran
    return withTxDb((d) => sendReferral(d as unknown as Db, leadId, attorneyId, actor, o));
  }
  async referral(id: string) {
    if (!uuidRe.test(id)) return null;
    const [x] = await db().select({ r: referrals, firm: attorneys.firm }).from(referrals).innerJoin(attorneys, eq(attorneys.id, referrals.attorneyId)).where(eq(referrals.id, id)).limit(1);
    return x ? toReferral(x.r, x.firm) : null;
  }
  async referrals(leadId: string) {
    if (!uuidRe.test(leadId)) return [];
    const rows = await db().select({ r: referrals, firm: attorneys.firm }).from(referrals).innerJoin(attorneys, eq(attorneys.id, referrals.attorneyId))
      .where(eq(referrals.leadId, leadId)).orderBy(asc(referrals.sentAt));
    return rows.map((x) => toReferral(x.r, x.firm));
  }
  async referralHistory(attorneyId?: string) {
    if (attorneyId && !uuidRe.test(attorneyId)) return [];
    const rows = await db().select({ r: referrals, firm: attorneys.firm, leadStatus: leads.status }).from(referrals)
      .innerJoin(attorneys, eq(attorneys.id, referrals.attorneyId)).innerJoin(leads, eq(leads.id, referrals.leadId))
      .where(attorneyId ? eq(referrals.attorneyId, attorneyId) : undefined);
    return rows.map((x) => ({
      r: toReferral(x.r, x.firm), leadStatus: x.leadStatus,
      st: { acknowledgedAt: x.r.acknowledgedAt ? iso(x.r.acknowledgedAt) : null, revokedAt: x.r.revokedAt ? iso(x.r.revokedAt) : null, confirmedBy: (x.r.confirmedBy || undefined) as "phone" | "email" | undefined, excused: x.r.excused, autoReassign: x.r.autoReassign, windowMs: x.r.windowMs ?? undefined },
    }));
  }
  async heldReferrals(attorneyId?: string) {
    if (attorneyId && !uuidRe.test(attorneyId)) return [];
    const live = and(isNull(referrals.revokedAt), notInArray(referrals.outcome, ["declined", "expired", "withdrawn"]), attorneyId ? eq(referrals.attorneyId, attorneyId) : undefined);
    const holding = db().select({ id: referrals.leadId }).from(referrals).where(live);
    // Filtered in the database, in a fixed number of queries however many there are.
    const [rows, all, ids, events, stops] = await Promise.all([
      db().select().from(leads).where(inArray(leads.id, holding)),
      db().select({ r: referrals, firm: attorneys.firm }).from(referrals).innerJoin(attorneys, eq(attorneys.id, referrals.attorneyId)).where(inArray(referrals.leadId, holding)).orderBy(asc(referrals.sentAt)),
      db().select({ id: referrals.id }).from(referrals).where(live),
      this.stops(), activeStops(db()),
    ]);
    const byId = new Map(rows.map((r) => [r.id, this.marked(toLead(r), events, stops)]));
    const refs = all.map((x) => toReferral(x.r, x.firm)), held = new Set(ids.map((x) => x.id));
    const byLead = Map.groupBy(refs, (r) => r.leadId);
    return refs.filter((r) => held.has(r.id)).map((referral) => ({ lead: byId.get(referral.leadId)!, referral, all: byLead.get(referral.leadId)! }));
  }
  async referralTrail(leadId: string) {
    if (!uuidRe.test(leadId)) return new Map<string, ReferralTrail>();
    const rows = await db().select().from(referrals).where(eq(referrals.leadId, leadId));
    return new Map(rows.map((r) => [r.id, { acknowledgedAt: r.acknowledgedAt ? iso(r.acknowledgedAt) : null, revokedAt: r.revokedAt ? iso(r.revokedAt) : null, confirmedBy: r.confirmedBy }]));
  }
  async revokeReferral(referralId: string, actor: string, o: Revoke) {
    return uuidRe.test(referralId) && withTxDb((d) => revokeReferral(d as unknown as Db, referralId, actor, o));
  }
  async setReferralOutcome(id: string, outcome: ReferralOutcome, actor: string, note?: string) {
    if (!uuidRe.test(id)) return null;
    const [r] = await db().update(referrals).set({ outcome, outcomeAt: new Date(), ...(note ? { note } : {}) }).where(eq(referrals.id, id)).returning();
    if (!r) return null;
    await this.record({ leadId: r.leadId, actor, action: "referral.outcome", detail: { referralId: id, outcome } });
    const a = await this.attorney(r.attorneyId);
    return toReferral(r, a?.firm ?? "");
  }
}
