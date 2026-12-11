// Database rows to the app's shapes. Shared by the store and the repositories.
import { attorneys, leads, referrals } from "../../db/schema";
import type { Attorney, Lead, Referral, ReferralMethod, ReferralOutcome, ShareableField } from "../types";

export type Row = typeof leads.$inferSelect;
export const iso = (d: Date) => d.toISOString();

type ARow = typeof attorneys.$inferSelect;
export function toLead(r: Row): Lead {
  return {
    id: r.id, createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt), status: r.status,
    name: r.name, phone: r.phone, email: r.email, bestTime: r.bestTime as Lead["bestTime"], language: r.language as Lead["language"],
    accidentType: r.accidentType, state: r.state, city: r.city, accidentDate: r.accidentDate ?? "", where: r.where,
    description: r.description, injured: r.injured as Lead["injured"], treatment: r.treatment as Lead["treatment"],
    fault: r.fault as Lead["fault"], represented: r.represented as Lead["represented"],
    policeReport: r.policeReport as Lead["policeReport"], accidentWhen: r.accidentWhen as Lead["accidentWhen"], otherPartyType: r.otherPartyType as Lead["otherPartyType"], otherPartyCompany: r.otherPartyCompany, spamSuspect: r.spamSuspect as Lead["spamSuspect"], qualifiedAt: r.qualifiedAt ? iso(r.qualifiedAt) : null, qualifiedBy: r.qualifiedBy as Lead["qualifiedBy"],
    consent: { given: r.consentGiven, version: r.consentVersion, text: r.consentText, ip: r.consentIp, userAgent: r.consentUserAgent, at: iso(r.consentAt), sourceUrl: r.consentSourceUrl },
    consentProofs: r.consentProofs,
    erasure: r.erasure ?? undefined,
    duplicateOf: r.duplicateOf ?? undefined, relatedTo: r.relatedTo ?? undefined,
    source: {
      url: r.sourceUrl, state: r.state, city: r.city, practice: r.sourcePractice, lang: r.language as Lead["language"],
      utm: r.utm as Lead["source"]["utm"], channel: r.sourceChannel as Lead["source"]["channel"],
    },
  };
}

export const toAttorney = (a: ARow): Attorney => ({ id: a.id, createdAt: iso(a.createdAt), firm: a.firm, contactName: a.contactName, phone: a.phone, email: a.email,
  states: a.states, cities: a.cities, accidentTypes: a.accidentTypes, languages: a.languages as Attorney["languages"], active: a.active, notes: a.notes });
type RRow = typeof referrals.$inferSelect;
export const toReferral = (r: RRow, firm: string): Referral => ({ id: r.id, leadId: r.leadId, attorneyId: r.attorneyId, firm, sentAt: iso(r.sentAt), sentBy: r.sentBy,
  method: r.method as ReferralMethod, sharedFields: r.sharedFields as ShareableField[], snapshot: r.snapshot, outcome: r.outcome as ReferralOutcome,
  outcomeAt: r.outcomeAt ? iso(r.outcomeAt) : null, note: r.note });
