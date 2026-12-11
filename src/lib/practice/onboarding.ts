// A new firm sets itself up: FFC invites the owner; they give a profile, ask for coverage, accept terms, see the 2FA
// step and invite their team. It receives nothing until an admin approves the coverage (until then the record covers no
// state) AND it has accepted terms (termsOk). SAMPLE MODE ONLY: in memory.
import { acceptanceOf, inForce, termsFor } from "../billing/terms";
import { licencesOf, requireLicences, saveLicence, type Licence } from "../licences";
import { profileOf, setProfile } from "../routing/router";
import { store } from "../store";
import { parseAttorney, type AttorneyInput } from "../validate";
import { createFirstOwner, emailTaken, members, type PracticeActor } from "./store";

export interface CoverageRequest { states: string[]; accidentTypes: string[]; allAccidentTypes: boolean; languages: string[]; requestedAt: string }
export interface Onboarding {
  attorneyId: string; invitedAt: string; profileAt: string; request: CoverageRequest | null;
  approvedAt: string; changesNote: string; twoFactorAt: string;
  profileChange: (Profile & { requestedAt: string }) | null; // asked for after approval; the old values stay live
}
export interface Profile { firm: string; contactName: string; phone: string; email: string }
const g = globalThis as unknown as { __ffcOnboarding?: Map<string, Onboarding> };
const all = (): Map<string, Onboarding> => (g.__ffcOnboarding ??= new Map());
export const onboardingOf = (attorneyId: string) => all().get(attorneyId) ?? null;

export const termsAccepted = (attorneyId: string) => { const t = inForce(attorneyId); return Boolean(t && acceptanceOf(attorneyId, t.version)); };
export const status = (o: Onboarding) => ({
  ...o, termsSent: termsFor(o.attorneyId).length > 0, termsAccepted: termsAccepted(o.attorneyId),
  done: Boolean(o.profileAt && o.approvedAt && o.twoFactorAt && termsAccepted(o.attorneyId)),
});

/** FFC admin: a firm record that covers nothing yet, and a one-time invite for its first owner. */
export async function startOnboarding(firm: string, email: string, name: string, staffId: string): Promise<{ attorneyId: string; token: string } | "email_taken"> {
  if (emailTaken(email)) return "email_taken";
  const a = await store.createAttorney({ firm, contactName: name, phone: "", email, states: [], cities: [], accidentTypes: [], languages: [], active: true, notes: "Signing up." }, staffId);
  all().set(a.id, { attorneyId: a.id, invitedAt: new Date().toISOString(), profileAt: "", request: null, approvedAt: "", changesNote: "", twoFactorAt: "", profileChange: null });
  requireLicences(a.id); // no lead from any state until its bar licence is recorded
  return { attorneyId: a.id, token: await createFirstOwner(a.id, email, name, staffId) };
}

const note = (actor: PracticeActor, step: string) =>
  store.record({ leadId: null, actor: `practice:${actor.memberId}`, action: "onboarding.step", detail: { attorneyId: actor.practiceId, step } });

/** One step by the firm's owner. The firm id always comes from the session. */
export async function ownerStep(actor: PracticeActor, b: Record<string, unknown>): Promise<"ok" | "invalid" | "not_found" | "already_approved"> {
  const o = onboardingOf(actor.practiceId);
  if (!o) return "not_found";
  if (b.step === "profile") {
    const r = parseAttorney({ firm: b.firm, contactName: b.contactName, phone: b.phone, email: b.email }, true);
    if (!r.ok || !r.value.firm || !r.value.phone) return "invalid";
    const { firm, contactName, phone, email } = r.value as AttorneyInput;
    const address = email?.toLowerCase() ?? "";
    if (address && emailTaken(address) && !members(actor.practiceId).some((m) => m.email === address)) return "invalid"; // someone else's login
    // FaultFreeClaims approved this firm by its name and contact, so after that a change waits for an admin.
    if (o.approvedAt) {
      o.profileChange = { firm, contactName, phone, email, requestedAt: new Date().toISOString() };
      await store.record({ leadId: null, actor: `practice:${actor.memberId}`, action: "onboarding.profile_requested", detail: { attorneyId: o.attorneyId } });
      return "ok";
    }
    await store.updateAttorney(o.attorneyId, { firm, contactName, phone, email }, `practice:${actor.memberId}`);
    o.profileAt = new Date().toISOString();
  } else if (b.step === "coverage") {
    if (o.approvedAt) return "already_approved"; // later changes go through FaultFreeClaims
    const r = parseAttorney({ states: b.states, accidentTypes: b.accidentTypes, allAccidentTypes: b.allAccidentTypes, languages: b.languages }, true);
    if (!r.ok || !r.value.states || !r.value.languages || !r.value.accidentTypes) return "invalid";
    o.request = { states: r.value.states, accidentTypes: r.value.accidentTypes, allAccidentTypes: b.allAccidentTypes === true, languages: r.value.languages, requestedAt: new Date().toISOString() };
    o.changesNote = "";
  } else if (b.step === "2fa") {
    o.twoFactorAt = new Date().toISOString(); // a stub until two-step sign-in exists; it must be required before real leads
  } else return "invalid";
  await note(actor, String(b.step));
  return "ok";
}

/** Firms still signing up, with a change waiting, or covering a state whose licence is not recorded. */
export const pendingRequests = async () => {
  const out = [];
  for (const o of all().values()) {
    const a = await store.attorney(o.attorneyId);
    const licences = licencesOf(o.attorneyId);
    const unlicensed = (a?.states ?? []).filter((s) => !licences.some((l) => l.state === s));
    out.push({ ...status(o), firm: a?.firm ?? "", unlicensed, current: { firm: a?.firm ?? "", contactName: a?.contactName ?? "", phone: a?.phone ?? "", email: a?.email ?? "" } });
  }
  return out.filter((o) => !o.done || o.profileChange || o.unlicensed.length);
};

async function record(attorneyId: string, licences: Licence[], staffId: string) {
  for (const l of licences) {
    saveLicence(attorneyId, l);
    await store.record({ leadId: null, actor: staffId, action: "license.verified", detail: { attorneyId, state: l.state, verifiedOn: l.verifiedOn } });
  }
  setProfile(attorneyId, { ...profileOf(attorneyId), licenseVerified: true }); // refer() still checks state by state
}

/** FFC admin: a licence for a state the firm already covers (added after sign-up). */
export async function addLicence(attorneyId: string, licence: Licence, staffId: string): Promise<"ok" | "not_found"> {
  if (!onboardingOf(attorneyId)?.approvedAt) return "not_found";
  await record(attorneyId, [licence], staffId);
  return "ok";
}

/**
 * FFC admin: approve the requested coverage (it is only now written to the firm), with a checked bar licence for every
 * state in it, or send it back with a note.
 */
export async function decide(attorneyId: string, approve: boolean, why: string, staffId: string, requestedAt: string, licences: Licence[] = []): Promise<"ok" | "not_found" | "changed" | "licence_required"> {
  const o = onboardingOf(attorneyId);
  if (!o?.request || o.approvedAt) return "not_found";
  if (o.request.requestedAt !== requestedAt) return "changed"; // never approve something the admin has not seen
  const { states, accidentTypes, languages } = o.request;
  if (approve) {
    if (!states.every((s) => licences.some((l) => l.state === s))) return "licence_required";
    o.approvedAt = new Date().toISOString(); // claimed before any await
    await record(attorneyId, licences.filter((l) => states.includes(l.state)), staffId);
    await store.updateAttorney(attorneyId, { states, accidentTypes, languages: languages as AttorneyInput["languages"], notes: "" }, staffId);
  } else { o.changesNote = why; o.request = null; }
  await store.record({ leadId: null, actor: staffId, action: "onboarding.decided", detail: { attorneyId, approved: String(approve) } });
  return "ok";
}

/** FFC admin: apply or refuse a profile change the firm asked for after approval. */
export async function decideProfile(attorneyId: string, approve: boolean, staffId: string, requestedAt: string): Promise<"ok" | "not_found" | "changed"> {
  const o = onboardingOf(attorneyId), change = o?.profileChange;
  if (!o || !change) return "not_found";
  if (change.requestedAt !== requestedAt) return "changed";
  o.profileChange = null; // claimed before any await
  const { firm, contactName, phone, email } = change;
  if (approve) await store.updateAttorney(attorneyId, { firm, contactName, phone, email }, staffId);
  await store.record({ leadId: null, actor: staffId, action: "onboarding.profile_decided", detail: { attorneyId, approved: String(approve) } });
  return "ok";
}
