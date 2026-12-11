// Attorney practice users. SAMPLE MODE ONLY: members, invites and sessions live in memory and nothing here runs with
// a database or in production. Before real firms: DB tables, an email sender and REQUIRED 2FA (design review).
// Tenant rule: practiceStore(actor) is the only way practice routes reach data, and the firm id comes from the session.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { invoiceById, invoices, view as invoiceView, type Invoice } from "../billing/invoices";
import { billingStatus, charges, chargeLeadFee, chargeOf, leadRef, openDispute } from "../billing/ledger";
import { isFinal } from "../messaging/followups";
import { recordUpdate, type UpdateKind } from "../messaging/outcomes";
import { addMessage, containsContact, markRead, thread, unread } from "../messaging/threads";
import { acceptable, acceptanceOf, addAcceptance, billingOn, inForce, termsFor, termsText, textHash } from "../billing/terms";
import { usingDatabase } from "../mode";
import { PRACTICE_TOKEN_PREFIX, json } from "../session";
import { acknowledged, release } from "../routing/router";
import { SAMPLE_ATTORNEYS, store } from "../store";
import type { Referral } from "../types";
import { ackDeadline, referralState } from "./referral-state";

export const practicesOn = () => !usingDatabase() && process.env.NODE_ENV !== "production";
export const SAMPLE_PASSWORD = "sample-password-1"; // fake accounts on fake data only
export type MemberRole = "owner" | "staff";
export interface PracticeActor { kind: "practice"; memberId: string; practiceId: string; memberRole: MemberRole }
interface Member { id: string; practiceId: string; email: string; name: string; role: MemberRole; active: boolean; salt: string; hash: string }
interface Invite { practiceId: string; email: string; name: string; role: MemberRole; invitedBy: string; expires: number }
interface FirmNote { practiceId: string; referralId: string; memberId: string; body: string; at: string }

const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const hashPassword = (password: string, salt: string) => scryptSync(password, salt, 32).toString("hex");
const newMember = (id: string, practiceId: string, email: string, name: string, role: MemberRole, password: string): Member => {
  const salt = randomBytes(16).toString("hex");
  return { id, practiceId, email, name, role, active: true, salt, hash: hashPassword(password, salt) };
};

const g = globalThis as unknown as { __ffcPractice?: { members: Map<string, Member>; invites: Map<string, Invite>; sessions: Map<string, { memberId: string; expires: number }>; notes: FirmNote[] } };
function state() {
  if (!g.__ffcPractice) {
    g.__ffcPractice = { members: new Map(), invites: new Map(), sessions: new Map(), notes: [] };
    // Two fake people per fake firm: owner1@example.com, intake1@example.com, ...
    SAMPLE_ATTORNEYS.forEach((a, i) => {
      for (const [who, role] of [["owner", "owner"], ["intake", "staff"]] as const) {
        const m = newMember(`sample-member-${who}${i + 1}`, a.id, `${who}${i + 1}@example.com`, `Sample ${who === "owner" ? "Owner" : "Intake"} ${i + 1}`, role, SAMPLE_PASSWORD);
        g.__ffcPractice!.members.set(m.id, m);
      }
    });
  }
  return g.__ffcPractice;
}

export function eraseFirmNotes(referralIds: string[]) {
  for (const n of state().notes) if (referralIds.includes(n.referralId)) n.body = "[erased on request]";
}

const audit = (a: { memberId: string }, action: Parameters<typeof store.record>[0]["action"], leadId: string | null, detail: Record<string, string> = {}) =>
  store.record({ leadId, actor: `practice:${a.memberId}`, action, detail });
const firmActive = async (id: string) => Boolean((await store.attorney(id))?.active);

export async function signIn(email: string, password: string): Promise<{ token: string } | null> {
  const m = [...state().members.values()].find((x) => x.email === email.trim().toLowerCase());
  const given = Buffer.from(hashPassword(password, m?.salt ?? "none"), "hex"); // same work whether or not the email exists
  if (!m || !m.active || !timingSafeEqual(given, Buffer.from(m.hash, "hex")) || !(await firmActive(m.practiceId))) return null;
  const token = PRACTICE_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  state().sessions.set(sha(token), { memberId: m.id, expires: Date.now() + 12 * 3600_000 });
  await audit({ memberId: m.id }, "practice.login", null);
  return { token };
}

/** The practice user behind a request, or null: unknown or expired session, inactive member, or inactive firm. */
export async function requirePractice(req: Request): Promise<PracticeActor | null> {
  if (!practicesOn()) return null;
  const token = /^bearer (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1]?.trim() ?? "";
  if (!token.startsWith(PRACTICE_TOKEN_PREFIX)) return null;
  const s = state().sessions.get(sha(token));
  const m = s && s.expires > Date.now() ? state().members.get(s.memberId) : undefined;
  if (!m || !m.active || !(await firmActive(m.practiceId))) return null;
  return { kind: "practice", memberId: m.id, practiceId: m.practiceId, memberRole: m.role };
}
export const noPractice = () => json({ ok: false, error: "unauthorized" }, 401);

// ---- Leads, as one firm sees them

const SUMMARY = ["accidentType", "state", "city", "accidentDate", "accidentWhen", "injured", "treatment", "language"] as const; // nothing identifying

export function practiceStore(actor: PracticeActor) {
  const mine = async (): Promise<Referral[]> => {
    const out: Referral[] = [];
    // Second wall: whatever the referral says, a firm sees a lead only while it is marked sent or signed.
    for (const l of (await store.list({})).filter((x) => x.status === "sent_to_attorney" || x.status === "signed"))
      out.push(...(await store.referrals(l.id)).filter((r) => r.attorneyId === actor.practiceId && !referralState(r.id).revokedAt));
    return out.sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  };
  const who = () => state().members.get(actor.memberId)?.name ?? "";
  const find = async (referralId: string) => (await mine()).find((r) => r.id === referralId) ?? null;
  const ackBy = (r: Referral) => { const t = ackDeadline(r); return t === null ? null : new Date(t).toISOString(); };
  const view = (r: Referral) => ({
    id: r.id, ref: leadRef(r.id), assignedAt: r.sentAt, acknowledgeBy: ackBy(r), acknowledgedAt: referralState(r.id).acknowledgedAt, outcome: r.outcome,
    summary: Object.fromEntries(SUMMARY.map((k) => [k, r.snapshot[k] ?? ""])),
    final: isFinal(r),
    unread: referralState(r.id).acknowledgedAt ? unread(actor.memberId, r.id, "firm") : 0, // the thread opens on acknowledge
    billing: actor.memberRole === "owner" ? billingStatus(r.id, isFinal(r)) : null,
  });

  return {
    /** Summaries only, even for acknowledged leads: contact details are read one at a time, so each read is audited. */
    async list() {
      const rows = (await mine()).map(view);
      await audit(actor, "practice.listed", null, { count: String(rows.length) });
      return rows;
    },
    /** Is this referral the firm's? Reads nothing out, so it is not logged as a view. */
    has: async (referralId: string) => Boolean(await find(referralId)),
    async get(referralId: string) {
      const r = await find(referralId);
      if (!r) return null;
      const v = view(r);
      if (!v.acknowledgedAt) return { ...v, contact: null, notes: [], messages: [] };
      await audit(actor, "practice.viewed", r.leadId, { referralId });
      const notes = state().notes.filter((n) => n.practiceId === actor.practiceId && n.referralId === referralId).map((n) => ({ body: n.body, at: n.at, by: state().members.get(n.memberId)?.name ?? "" }));
      markRead(actor.memberId, r.id);
      // The firm sees FFC as one voice, not individual staff.
      const messages = thread(r.id).map((m) => ({ seq: m.seq, from: m.from, author: m.from === "firm" ? m.author : m.from === "ffc" ? "FaultFreeClaims" : m.author, body: m.body, at: m.at }));
      return { ...v, unread: 0, contact: r.snapshot, notes, messages };
    },
    async acknowledge(referralId: string): Promise<"ok" | "not_found" | "window_closed" | "possible_spam"> {
      const r = await find(referralId);
      if (!r) return "not_found";
      // A flagged lead should never have a referral; if one slipped through, the firm gets no details and no fee.
      if ((await store.get(r.leadId))?.spamSuspect) return "possible_spam";
      const st = referralState(r.id);
      if (st.revokedAt) return "not_found"; // taken back while we were looking: no details, no fee
      if (st.acknowledgedAt) return "ok";
      const by = ackBy(r);
      if (by && Date.now() > Date.parse(by)) return "window_closed";
      st.acknowledgedAt = new Date(Date.now()).toISOString();
      await store.setReferralOutcome(r.id, "accepted", `practice:${actor.memberId}`);
      acknowledged(r.leadId, st.acknowledgedAt);
      await audit(actor, "practice.acknowledged", r.leadId, { referralId });
      await chargeLeadFee(r, `practice:${actor.memberId}`);
      return "ok";
    },
    async decline(referralId: string): Promise<"ok" | "not_found" | "already_charged"> {
      const r = await find(referralId);
      if (!r) return "not_found";
      if (chargeOf(r.id, "lead_fee")) return "already_charged"; // after acknowledging, a charge is disputed, not declined away
      await audit(actor, "practice.declined", r.leadId, { referralId });
      await release(r.id, r.leadId, "declined");
      return "ok";
    },
    async outcome(referralId: string, kind: UpdateKind, date: string, reason: string) {
      const r = await find(referralId);
      if (!r) return "not_found" as const;
      if (!referralState(r.id).acknowledgedAt) return "acknowledge_first" as const;
      return recordUpdate(r, kind, date, reason, `practice:${actor.memberId}`, who());
    },
    async message(referralId: string, body: string): Promise<"ok" | "not_found" | "acknowledge_first" | "has_contact"> {
      const r = await find(referralId);
      if (!r) return "not_found";
      if (!referralState(r.id).acknowledgedAt) return "acknowledge_first";
      const lead = await store.get(r.leadId);
      if (lead && containsContact(body, lead)) return "has_contact";
      addMessage(r, "firm", who(), body);
      await audit(actor, "message.sent", r.leadId, { referralId });
      return "ok";
    },
    async note(referralId: string, body: string): Promise<"ok" | "not_found" | "acknowledge_first"> {
      const r = await find(referralId);
      if (!r) return "not_found";
      if (!referralState(r.id).acknowledgedAt) return "acknowledge_first";
      state().notes.push({ practiceId: actor.practiceId, referralId, memberId: actor.memberId, body, at: new Date().toISOString() });
      await audit(actor, "practice.note", r.leadId, { referralId });
      return "ok";
    },
  };
}

// Staff-only details (who raised a credit note, provider ids) stay out of the firm's copy.
const view_ = (i: Invoice) => {
  const { number, period, status, lines, issuedAt, dueOn, paidAt, creditNotes, totalCents, dueCents, shown, id, firm } = invoiceView(i);
  return { id, firm, number, period, status, shown, issuedAt, dueOn, paidAt, totalCents, dueCents, lines: lines.map(({ text, ref, amountCents, termsVersion }) => ({ text, ref, amountCents, termsVersion })), creditNotes: creditNotes.map(({ number, amountCents, reason, at }) => ({ number, amountCents, reason, at })) };
};

// ---- Billing, as the firm's owner sees it. The firm id comes from the session; no lead ids or personal details.

export function practiceBilling(actor: PracticeActor) {
  const firm = actor.practiceId;
  return {
    view() {
      const current = inForce(firm);
      const versions = termsFor(firm).filter((t) => t.version >= (current?.version ?? 1)).map((t) => {
        const a = acceptanceOf(firm, t.version);
        return { version: t.version, effectiveOn: t.effectiveOn, current: t.version === current?.version, text: termsText(t), hash: textHash(t), acceptedAt: a?.at ?? null };
      });
      const ledger = charges(firm).map(({ id, ref, type, amountCents, termsVersion, status, at, policy, dispute, invoiceId }) => ({ id, ref, type, amountCents, termsVersion, status, at, policy, invoiced: Boolean(invoiceId && invoiceById(invoiceId)?.status !== "draft"), dispute: dispute ? { note: dispute.note, resolution: dispute.resolution, resolutionNote: dispute.resolutionNote } : null }));
      return { versions, ledger };
    },
    // Invoices: only ones that were issued (they have a number; never drafts or discarded drafts), and only this firm's.
    invoices: () => invoices(firm).filter((i) => i.number).map(view_),
    invoice(id: string) {
      const i = invoiceById(id);
      return i && i.attorneyId === firm && i.number ? view_(i) : null;
    },
    dispute: (chargeId: string, note: string) => openDispute(firm, chargeId, note, `practice:${actor.memberId}`),
    /** `hash` is of the words they were shown, so nobody accepts text they did not see. */
    async accept(version: number, hash: string, meta: { ip: string; userAgent: string }): Promise<"ok" | "not_found" | "text_changed"> {
      const t = acceptable(firm, version) ? termsFor(firm).find((x) => x.version === version) : null;
      if (!billingOn() || !t) return "not_found";
      if (textHash(t) !== hash) return "text_changed";
      if (addAcceptance({ attorneyId: firm, version, memberId: actor.memberId, textHash: hash, ...meta }))
        await audit(actor, "billing.terms_accepted", null, { attorneyId: firm, version: String(version) });
      return "ok";
    },
  };
}

// ---- Members and invites

export const members = (practiceId: string) =>
  [...state().members.values()].filter((m) => m.practiceId === practiceId).map(({ id, email, name, role, active }) => ({ id, email, name, role, active }));

// FFC staff and firm users are never the same account. With a database this must check the user table.
const isStaffEmail = (email: string) => email.endsWith("@faultfreeclaims.com");

export const emailTaken = (email: string) => isStaffEmail(email) || [...state().members.values()].some((m) => m.email === email) || [...state().invites.values()].some((i) => i.email === email && i.expires > Date.now());

function issue(invite: Omit<Invite, "expires">): string {
  const token = randomBytes(32).toString("base64url");
  state().invites.set(sha(token), { ...invite, expires: Date.now() + 48 * 3600_000 });
  return token; // only the hash is kept
}

export async function invite(actor: PracticeActor, email: string, name: string, role: MemberRole): Promise<string | "email_taken"> {
  if (isStaffEmail(email) || [...state().members.values()].some((m) => m.email === email)) return "email_taken";
  await audit(actor, "practice.invited", null, { role });
  return issue({ practiceId: actor.practiceId, email, name, role, invitedBy: actor.memberId });
}

/** The first owner of a firm is invited by FFC staff. */
export async function createFirstOwner(practiceId: string, email: string, name: string, staffId: string): Promise<string> {
  state();
  await store.record({ leadId: null, actor: staffId, action: "practice.invited", detail: { attorneyId: practiceId, role: "owner" } });
  return issue({ practiceId, email: email.toLowerCase(), name, role: "owner", invitedBy: "" });
}

export async function acceptInvite(token: string, password: string): Promise<"ok" | "gone"> {
  const key = sha(token), i = state().invites.get(key);
  state().invites.delete(key); // single use, claimed before any await
  if (!i || i.expires < Date.now()) return "gone";
  if (i.invitedBy && !state().members.get(i.invitedBy)?.active) return "gone";
  if (!(await firmActive(i.practiceId)) || [...state().members.values()].some((m) => m.email === i.email)) return "gone";
  const m = newMember(crypto.randomUUID(), i.practiceId, i.email, i.name, i.role, password);
  state().members.set(m.id, m);
  await audit({ memberId: m.id }, "practice.joined", null, { role: m.role });
  return "ok";
}

/** A deactivated firm loses every session and unused invite for good, so reactivating it brings none of them back. */
export function voidFirm(practiceId: string) {
  for (const [k, s] of state().sessions) if (state().members.get(s.memberId)?.practiceId === practiceId) state().sessions.delete(k);
  for (const [k, i] of state().invites) if (i.practiceId === practiceId) state().invites.delete(k);
}

export async function setMemberActive(actor: PracticeActor, memberId: string, active: boolean): Promise<"ok" | "not_found" | "last_owner"> {
  const m = state().members.get(memberId);
  if (!m || m.practiceId !== actor.practiceId) return "not_found";
  if (!active && m.role === "owner" && ![...state().members.values()].some((x) => x.id !== m.id && x.practiceId === m.practiceId && x.role === "owner" && x.active)) return "last_owner";
  m.active = active;
  if (!active) {
    for (const [k, s] of state().sessions) if (s.memberId === m.id) state().sessions.delete(k);
    for (const [k, i] of state().invites) if (i.invitedBy === m.id) state().invites.delete(k); // stays void if they return
  }
  await audit(actor, active ? "practice.member_reactivated" : "practice.member_deactivated", null, { memberId });
  return "ok";
}
