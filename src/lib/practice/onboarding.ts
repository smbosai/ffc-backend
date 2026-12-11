// A new firm sets itself up: FFC invites the owner; they give a profile, ask for coverage, accept terms, see the 2FA
// step and invite their team. It receives nothing until an admin approves the coverage (until then the record covers no
// state) AND it has accepted terms (termsOk). SAMPLE MODE ONLY: in memory.
import { acceptanceOf, inForce, termsFor } from "../billing/terms";
import { store } from "../store";
import { parseAttorney, type AttorneyInput } from "../validate";
import { createFirstOwner, emailTaken, type PracticeActor } from "./store";

export interface CoverageRequest { states: string[]; accidentTypes: string[]; allAccidentTypes: boolean; languages: string[]; requestedAt: string }
export interface Onboarding {
  attorneyId: string; invitedAt: string; profileAt: string; request: CoverageRequest | null;
  approvedAt: string; changesNote: string; twoFactorAt: string;
}
const g = globalThis as unknown as { __ffcOnboarding?: Map<string, Onboarding> };
const all = () => (g.__ffcOnboarding ??= new Map());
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
  all().set(a.id, { attorneyId: a.id, invitedAt: new Date().toISOString(), profileAt: "", request: null, approvedAt: "", changesNote: "", twoFactorAt: "" });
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

export const pendingRequests = async () => {
  const out = [];
  for (const o of all().values()) out.push({ ...status(o), firm: (await store.attorney(o.attorneyId))?.firm ?? "" });
  return out.filter((o) => !o.done);
};

/** FFC admin: approve the requested coverage (it is only now written to the firm), or send it back with a note. */
export async function decide(attorneyId: string, approve: boolean, why: string, staffId: string, requestedAt: string): Promise<"ok" | "not_found" | "changed"> {
  const o = onboardingOf(attorneyId);
  if (!o?.request || o.approvedAt) return "not_found";
  if (o.request.requestedAt !== requestedAt) return "changed"; // never approve something the admin has not seen
  const { states, accidentTypes, languages } = o.request;
  if (approve) {
    o.approvedAt = new Date().toISOString(); // claimed before any await
    await store.updateAttorney(attorneyId, { states, accidentTypes, languages: languages as AttorneyInput["languages"], notes: "" }, staffId);
  } else { o.changesNote = why; o.request = null; }
  await store.record({ leadId: null, actor: staffId, action: "onboarding.decided", detail: { attorneyId, approved: String(approve) } });
  return "ok";
}
