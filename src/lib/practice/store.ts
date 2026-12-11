// Attorney practice users. SAMPLE MODE ONLY: members, invites and sessions live in memory and nothing here runs with
// a database or in production. Before real firms: DB tables, an email sender and REQUIRED 2FA (design review).
// Tenant rule: practiceStore(actor) is the only way practice routes reach data, and the firm id comes from the session.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { invoiceById, invoices, view as invoiceView, type Invoice } from "../billing/invoices";
import { billingStatus, charges, chargeLeadFee, leadRef, openDispute } from "../billing/ledger";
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
import { checkSecondFactor, confirmEnrolment, isEnrolled, removeSecondFactor, startEnrolment } from "./two-factor";
import { deviceLabel, devicesOf, forgetDevices, trustDevice, trustedDevice } from "./trusted-devices";
import { mailNewDevice } from "../account-mail";

export const practicesOn = () => !usingDatabase() && process.env.NODE_ENV !== "production";
export const SAMPLE_PASSWORD = "sample-password-1"; // fake accounts on fake data only
export type MemberRole = "owner" | "staff";
export interface PracticeActor { kind: "practice"; memberId: string; practiceId: string; memberRole: MemberRole }
interface Member { seen?: string[]; id: string; practiceId: string; email: string; name: string; role: MemberRole; active: boolean; salt: string; hash: string }
interface Invite { practiceId: string; email: string; name: string; role: MemberRole; invitedBy: string; expires: number }
interface FirmNote { practiceId: string; referralId: string; memberId: string; body: string; at: string }

/** `verified` = the second step is done. Until then a session can only set up two-step sign-in. */
interface Session { memberId: string; expires: number; verified: boolean; deviceId: string }

const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const hashPassword = (password: string, salt: string) => scryptSync(password, salt, 32).toString("hex");
const newMember = (id: string, practiceId: string, email: string, name: string, role: MemberRole, password: string): Member => {
  const salt = randomBytes(16).toString("hex");
  return { id, practiceId, email, name, role, active: true, salt, hash: hashPassword(password, salt) };
};

const g = globalThis as unknown as { __ffcPractice?: { members: Map<string, Member>; invites: Map<string, Invite>; sessions: Map<string, Session>; challenges: Map<string, { memberId: string; expires: number }>; notes: FirmNote[] } };
function state() {
  if (!g.__ffcPractice) {
    g.__ffcPractice = { members: new Map(), invites: new Map(), sessions: new Map(), challenges: new Map(), notes: [] };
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

const bearer = (req: Request) => {
  const token = /^bearer (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1]?.trim() ?? "";
  return token.startsWith(PRACTICE_TOKEN_PREFIX) ? token : "";
};
function openSession(memberId: string, verified: boolean, deviceId = ""): string {
  const token = PRACTICE_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  state().sessions.set(sha(token), { memberId, expires: Date.now() + (verified ? 12 * 3600_000 : 15 * 60_000), verified, deviceId });
  return token;
}
const usable = async (id: string | undefined) => {
  const m = id ? state().members.get(id) : undefined;
  return m?.active && (await firmActive(m.practiceId)) ? m : null;
};

/**
 * Password step. Enrolled: no session yet, only a short-lived challenge to answer with a code. Not enrolled: a session
 * that can do nothing but set up two-step sign-in (`enrol`).
 */
export async function signIn(email: string, password: string, cookies = ""): Promise<{ challenge: string } | { token: string; enrol?: true } | null> {
  const m = [...state().members.values()].find((x) => x.email === email.trim().toLowerCase());
  const given = Buffer.from(hashPassword(password, m?.salt ?? "none"), "hex"); // same work whether or not the email exists
  if (!m || !m.active || !timingSafeEqual(given, Buffer.from(m.hash, "hex")) || !(await firmActive(m.practiceId))) return null;
  if (!isEnrolled(m.id)) return { token: openSession(m.id, false), enrol: true };
  const device = trustedDevice(m.id, cookies); // the password was still needed
  if (device) {
    const token = openSession(m.id, true, device);
    await audit({ memberId: m.id }, "practice.login", null, { with: "trusted_device" });
    return { token };
  }
  const challenge = randomBytes(32).toString("base64url");
  state().challenges.set(sha(challenge), { memberId: m.id, expires: Date.now() + 5 * 60_000 });
  return { challenge };
}

/** What the browser sent, when "trust this device" was ticked. */
export interface Trust { userAgent: string; secure: boolean }

/** A browser and system this person has not signed in from before gets them an email. The first one is only noted. */
async function noteDevice(m: Member, userAgent: string) {
  const device = deviceLabel(userAgent);
  if (m.seen?.includes(device)) return;
  const first = !m.seen;
  (m.seen ??= []).push(device);
  if (!first) await mailNewDevice(m.email, device);
}

/** For a notice to one person of one firm. */
export const memberEmail = (practiceId: string, memberId: string) => { const m = state().members.get(memberId); return m?.practiceId === practiceId ? m.email : ""; };

/** Code step of sign-in. */
export async function completeSignIn(challenge: string, input: { code?: string; backupCode?: string }, trust?: Trust, userAgent = ""): Promise<{ token: string; cookie?: string } | "wrong" | "locked" | "gone"> {
  const key = sha(challenge), c = state().challenges.get(key);
  const m = c && c.expires > Date.now() ? await usable(c.memberId) : null;
  if (!m) return "gone";
  const r = await checkSecondFactor(m.id, input);
  if (r === "locked") await audit({ memberId: m.id }, "practice.two_factor_locked", null);
  if (r !== "ok") return r;
  if (!state().challenges.delete(key)) return "gone"; // answered once
  const device = trust ? trustDevice(m.id, trust.userAgent, trust.secure) : null;
  const token = openSession(m.id, true, device?.id);
  await noteDevice(m, userAgent);
  await audit({ memberId: m.id }, "practice.login", null, input.backupCode ? { with: "backup_code" } : {});
  return { token, cookie: device?.cookie };
}

/** Setting up, step 1 (no code) and step 2 (with a code). Only for a password-only session. */
export async function enrol(req: Request, code?: string, trust?: Trust, userAgent = ""): Promise<{ key: string; uri: string } | { backupCodes: string[]; cookie?: string } | "unauthorized" | "wrong" | "locked" | "not_started" | "already_enrolled"> {
  const key = sha(bearer(req)), s = state().sessions.get(key);
  const m = practicesOn() && s && s.expires > Date.now() ? await usable(s.memberId) : null;
  if (!m) return "unauthorized";
  if (code === undefined) return startEnrolment(m.id, m.email);
  const codes = await confirmEnrolment(m.id, code);
  if (typeof codes === "string") return codes;
  // Every other session for this person was opened with the password alone: end them.
  for (const [k, other] of state().sessions) if (other.memberId === m.id && k !== key) state().sessions.delete(k);
  forgetDevices(m.id);
  const device = trust ? trustDevice(m.id, trust.userAgent, trust.secure) : null;
  Object.assign(s!, { verified: true, expires: Date.now() + 12 * 3600_000, deviceId: device?.id ?? "" });
  await noteDevice(m, userAgent);
  await audit({ memberId: m.id }, "practice.two_factor_enrolled", null);
  await audit({ memberId: m.id }, "practice.login", null);
  return { backupCodes: codes, cookie: device?.cookie };
}

// ---- A member's own devices

export function myDevices(req: Request, actor: PracticeActor) {
  const current = state().sessions.get(sha(bearer(req)))?.deviceId ?? "";
  return devicesOf(actor.memberId).map((d) => ({ ...d, current: d.id === current }));
}

/** Ends every other session and untrusts every other device. */
export async function signOutOtherDevices(req: Request, actor: PracticeActor) {
  const mine = sha(bearer(req));
  for (const [k, s] of state().sessions) if (s.memberId === actor.memberId && k !== mine) state().sessions.delete(k);
  forgetDevices(actor.memberId, state().sessions.get(mine)?.deviceId);
  await audit(actor, "practice.devices_signed_out", null);
}

/** FFC admin reset, for someone who lost their authenticator and backup codes. Audited; they enrol again. */
export async function resetMemberTwoFactor(practiceId: string, memberId: string, staffId: string): Promise<boolean> {
  const m = state().members.get(memberId);
  if (!m || m.practiceId !== practiceId) return false;
  removeSecondFactor(m.id);
  forgetDevices(m.id);
  for (const [k, s] of state().sessions) if (s.memberId === m.id) state().sessions.delete(k);
  for (const [k, c] of state().challenges) if (c.memberId === m.id) state().challenges.delete(k);
  await store.record({ leadId: null, actor: staffId, action: "practice.two_factor_reset", detail: { attorneyId: practiceId, memberId } });
  return true;
}

/** The practice user behind a request, or null: unknown or expired session, second step not done, inactive member or firm. */
export async function requirePractice(req: Request): Promise<PracticeActor | null> {
  if (!practicesOn() || !bearer(req)) return null;
  const s = state().sessions.get(sha(bearer(req)));
  const m = s?.verified && s.expires > Date.now() ? await usable(s.memberId) : null;
  return m ? { kind: "practice", memberId: m.id, practiceId: m.practiceId, memberRole: m.role } : null;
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
      await acknowledged(r.leadId, st.acknowledgedAt);
      await audit(actor, "practice.acknowledged", r.leadId, { referralId });
      await chargeLeadFee(r, `practice:${actor.memberId}`);
      return "ok";
    },
    async decline(referralId: string): Promise<"ok" | "not_found" | "already_acknowledged"> {
      const r = await find(referralId);
      if (!r) return "not_found";
      const accepted = () => Boolean(referralState(r.id).acknowledgedAt) || r.outcome === "accepted" || r.outcome === "signed";
      if (accepted()) return "already_acknowledged";
      // release() takes it back only if still unaccepted: only then is it declined.
      if (!(await release(r.id, r.leadId, "declined"))) return referralState(r.id).acknowledgedAt ? "already_acknowledged" : "not_found";
      await audit(actor, "practice.declined", r.leadId, { referralId });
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
  [...state().members.values()].filter((m) => m.practiceId === practiceId).map(({ id, email, name, role, active }) => ({ id, email, name, role, active, twoFactor: isEnrolled(id) }));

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
  return (await join(token, password)) ? "ok" : "gone";
}

/** The invite page: join and go straight on to two-step set-up, so nobody else can set it up first. */
export async function acceptInviteAndEnrol(token: string, password: string): Promise<{ token: string } | "gone"> {
  const memberId = await join(token, password);
  return memberId ? { token: openSession(memberId, false) } : "gone";
}

async function join(token: string, password: string): Promise<string | null> {
  const key = sha(token), i = state().invites.get(key);
  state().invites.delete(key); // single use, claimed before any await
  if (!i || i.expires < Date.now()) return null;
  if (i.invitedBy && !state().members.get(i.invitedBy)?.active) return null;
  if (!(await firmActive(i.practiceId)) || [...state().members.values()].some((m) => m.email === i.email)) return null;
  const m = newMember(crypto.randomUUID(), i.practiceId, i.email, i.name, i.role, password);
  state().members.set(m.id, m);
  await audit({ memberId: m.id }, "practice.joined", null, { role: m.role });
  return m.id;
}

/** A deactivated firm loses every session and unused invite for good, so reactivating it brings none of them back. */
export function voidFirm(practiceId: string) {
  for (const m of state().members.values()) if (m.practiceId === practiceId) forgetDevices(m.id);
  for (const [k, s] of state().sessions) if (state().members.get(s.memberId)?.practiceId === practiceId) state().sessions.delete(k);
  for (const [k, i] of state().invites) if (i.practiceId === practiceId) state().invites.delete(k);
}

export async function setMemberActive(actor: PracticeActor, memberId: string, active: boolean): Promise<"ok" | "not_found" | "last_owner"> {
  const m = state().members.get(memberId);
  if (!m || m.practiceId !== actor.practiceId) return "not_found";
  if (!active && m.role === "owner" && ![...state().members.values()].some((x) => x.id !== m.id && x.practiceId === m.practiceId && x.role === "owner" && x.active)) return "last_owner";
  m.active = active;
  if (!active) {
    forgetDevices(m.id);
    for (const [k, s] of state().sessions) if (s.memberId === m.id) state().sessions.delete(k);
    for (const [k, i] of state().invites) if (i.invitedBy === m.id) state().invites.delete(k); // stays void if they return
  }
  await audit(actor, active ? "practice.member_reactivated" : "practice.member_deactivated", null, { memberId });
  return "ok";
}
