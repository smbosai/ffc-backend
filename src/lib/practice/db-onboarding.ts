// Firm sign-up with a database: the same steps and answers as onboarding.ts, kept in firm_onboarding. Every change is
// made under a lock on the firm's row, so an admin only ever approves what is on their screen, once. A new firm covers
// no state until an admin approves it with a checked license per state; it also needs accepted terms before a lead.
import { eq } from "drizzle-orm";
import { db, withTxDb } from "@/db";
import { attorneys, auditEvents, firmOnboarding, user } from "@/db/schema";
import { firmAudit } from "../firm-audit";
import type { Licence } from "../licences";
import { firmRepo, type Db, type OnboardingRow } from "../repo/firm";
import { termsRepo } from "../repo/terms";
import type { Attorney, AuditAction } from "../types";
import { parseAttorney, type AttorneyInput } from "../validate";
import { inviteFirmUser } from "./db-invites";
import type { PracticeActor } from "./store";

type Patch = Partial<AttorneyInput>;
const iso = (d: Date | null) => d?.toISOString() ?? "";
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const audit = (tx: Db, actor: string, action: AuditAction, detail: Record<string, string>) =>
  tx.insert(auditEvents).values({ leadId: null, actor, action, detail });

/** Run with the firm's row locked. Null if the firm never started signing up. */
const withFirm = <T>(attorneyId: string, run: (tx: Db, firm: typeof attorneys.$inferSelect, o: OnboardingRow) => Promise<T>): Promise<T | null> =>
  !uuidRe.test(attorneyId) ? Promise.resolve(null) : withTxDb((d) => (d as unknown as Db).transaction(async (t) => {
    const tx = t as unknown as Db;
    const [firm] = await tx.select().from(attorneys).where(eq(attorneys.id, attorneyId)).for("update");
    const o = firm && (await firmRepo(tx, attorneyId).onboarding());
    return o ? run(tx, firm, o) : null;
  }));

async function change(tx: Db, firm: typeof attorneys.$inferSelect, patch: Patch & { notes?: string }, actor: string) {
  await tx.update(attorneys).set(patch).where(eq(attorneys.id, firm.id));
  await audit(tx, actor, "attorney.updated", firmAudit(firm as unknown as Attorney, patch as Partial<Attorney>));
}

async function status(tx: Db, o: OnboardingRow) {
  const terms = termsRepo(tx, o.attorneyId);
  const termsAccepted = (await terms.acceptedVersion()) !== null;
  return {
    attorneyId: o.attorneyId, invitedAt: iso(o.invitedAt), profileAt: iso(o.profileAt), request: o.request, approvedAt: iso(o.approvedAt),
    changesNote: o.changesNote, profileChange: o.profileChange, termsSent: (await terms.history()).length > 0, termsAccepted,
    done: Boolean(o.profileAt && o.approvedAt && termsAccepted),
  };
}
const profileOfRow = (a: typeof attorneys.$inferSelect) => ({ firm: a.firm, contactName: a.contactName, phone: a.phone, email: a.email });

/** FFC admin: a firm record that covers nothing yet, and a one-time invite for its first owner. */
export async function startOnboarding(firm: string, email: string, name: string, staffId: string) {
  const [taken] = await db().select({ role: user.role }).from(user).where(eq(user.email, email));
  if (taken && taken.role !== "none") return "email_taken" as const;
  const id = await withTxDb((d) => (d as unknown as Db).transaction(async (tx) => {
    const [a] = await tx.insert(attorneys).values({ firm, contactName: name, phone: "", email, states: [], cities: [], accidentTypes: [], languages: [], active: true, notes: "Signing up." }).returning({ id: attorneys.id });
    await tx.insert(firmOnboarding).values({ attorneyId: a.id });
    await audit(tx as unknown as Db, staffId, "attorney.created", { attorneyId: a.id });
    return a.id;
  }));
  const invite = await inviteFirmUser(id, { email, name, role: "owner" }, staffId); // sends mail: after the commit
  if (typeof invite === "string") return "email_taken" as const;
  return { attorneyId: id, mail: invite.mail, ...("token" in invite ? { token: invite.token } : {}) };
}

/** Where the signed-in owner's own firm stands. */
export const ownOnboarding = (attorneyId: string) =>
  withFirm(attorneyId, async (tx, firm, o) => ({ onboarding: await status(tx, o), profile: profileOfRow(firm) }));

/** One step by the firm's owner. The firm id always comes from the session. */
export async function ownerStep(actor: PracticeActor, b: Record<string, unknown>): Promise<"ok" | "invalid" | "not_found" | "already_approved"> {
  const who = `practice:${actor.memberId}`;
  const out = await withFirm(actor.practiceId, async (tx, firm, o) => {
    const repo = firmRepo(tx, firm.id);
    if (b.step === "profile") {
      const r = parseAttorney({ firm: b.firm, contactName: b.contactName, phone: b.phone, email: b.email }, true);
      if (!r.ok || !r.value.firm || !r.value.phone) return "invalid" as const;
      const { firm: name, contactName, phone, email } = r.value as AttorneyInput;
      // The office address is contact information, never a sign-in, so nothing is looked up about other accounts.
      // FaultFreeClaims approved this firm by its name and contact, so after that a change waits for an admin.
      if (o.approvedAt) {
        await repo.saveOnboarding({ profileChange: { firm: name, contactName, phone, email, requestedAt: new Date().toISOString() } });
        await audit(tx, who, "onboarding.profile_requested", { attorneyId: firm.id });
        return "ok" as const;
      }
      await change(tx, firm, { firm: name, contactName, phone, email }, who);
      await repo.saveOnboarding({ profileAt: new Date() });
    } else if (b.step === "coverage") {
      if (o.approvedAt) return "already_approved" as const; // later changes go through FaultFreeClaims
      const r = parseAttorney({ states: b.states, accidentTypes: b.accidentTypes, allAccidentTypes: b.allAccidentTypes, languages: b.languages }, true);
      if (!r.ok || !r.value.states || !r.value.languages || !r.value.accidentTypes) return "invalid" as const;
      await repo.saveOnboarding({ request: { states: r.value.states, accidentTypes: r.value.accidentTypes, allAccidentTypes: b.allAccidentTypes === true, languages: r.value.languages, requestedAt: new Date().toISOString() }, changesNote: "" });
    } else return "invalid" as const;
    await audit(tx, who, "onboarding.step", { attorneyId: firm.id, step: String(b.step) });
    return "ok" as const;
  });
  return out ?? "not_found";
}

/** Firms still signing up, with a change waiting, or covering a state whose license is not recorded. FFC admin only. */
export const pendingRequests = () =>
  withTxDb(async (d) => {
    const tx = d as unknown as Db;
    const rows = await tx.select().from(firmOnboarding).innerJoin(attorneys, eq(attorneys.id, firmOnboarding.attorneyId)).orderBy(firmOnboarding.invitedAt);
    const out = [];
    for (const { firm_onboarding: o, attorneys: a } of rows) {
      const unlicensed = [];
      for (const s of a.states) if (!(await firmRepo(tx, a.id).licenceOk(s))) unlicensed.push(s);
      const row = { ...(await status(tx, o)), firm: a.firm, unlicensed, current: profileOfRow(a) };
      if (!row.done || row.profileChange || unlicensed.length) out.push(row);
    }
    return out;
  });

/**
 * FFC admin: approve the requested coverage (it is only now written to the firm), with a checked bar license for every
 * state in it, or send it back with a note. Licenses, coverage and the approval are saved together or not at all.
 */
export async function decide(attorneyId: string, approve: boolean, why: string, staffId: string, requestedAt: string, licences: Licence[] = []): Promise<"ok" | "not_found" | "changed" | "licence_required"> {
  const out = await withFirm(attorneyId, async (tx, firm, o) => {
    if (!o.request || o.approvedAt) return "not_found" as const;
    if (o.request.requestedAt !== requestedAt) return "changed" as const; // never approve something the admin has not seen
    const { states, accidentTypes, languages } = o.request;
    const repo = firmRepo(tx, firm.id);
    if (approve) {
      if (!states.every((s) => licences.some((l) => l.state === s))) return "licence_required" as const;
      for (const l of licences.filter((x) => states.includes(x.state))) await repo.saveLicence(l);
      await change(tx, firm, { states, accidentTypes, languages: languages as AttorneyInput["languages"], notes: "" }, staffId);
      await repo.saveOnboarding({ approvedAt: new Date() });
    } else await repo.saveOnboarding({ changesNote: why, request: null });
    await audit(tx, staffId, "onboarding.decided", { attorneyId: firm.id, approved: String(approve) });
    return "ok" as const;
  });
  return out ?? "not_found";
}

/** FFC admin: apply or refuse a profile change the firm asked for after approval. */
export async function decideProfile(attorneyId: string, approve: boolean, staffId: string, requestedAt: string): Promise<"ok" | "not_found" | "changed"> {
  const out = await withFirm(attorneyId, async (tx, firm, o) => {
    if (!o.profileChange) return "not_found" as const;
    if (o.profileChange.requestedAt !== requestedAt) return "changed" as const;
    const { firm: name, contactName, phone, email } = o.profileChange;
    if (approve) await change(tx, firm, { firm: name, contactName, phone, email }, staffId);
    await firmRepo(tx, firm.id).saveOnboarding({ profileChange: null });
    await audit(tx, staffId, "onboarding.profile_decided", { attorneyId: firm.id, approved: String(approve) });
    return "ok" as const;
  });
  return out ?? "not_found";
}
