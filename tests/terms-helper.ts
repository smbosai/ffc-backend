// Firms only receive leads once their terms are accepted and a state's bar licence is recorded, so test firms get both
// (a licence in every state; the licence tests make their firms without this helper).
import { saveLicence } from "../src/lib/licences";
import { STATES } from "../src/lib/practices";
import { addAcceptance, addTerms, BILLING_DEFAULTS, textHash, type TermsInput } from "../src/lib/billing/terms";

export function acceptTerms<T extends { id: string }>(firm: T, over: Partial<TermsInput> = {}): T {
  const t = addTerms(firm.id, { effectiveOn: "2026-01-01", leadFeeCents: 10000, signedFeeCents: 50000, monthlyFeeCents: 0, monthlyStart: "", monthlyEnd: "", ...BILLING_DEFAULTS, overrides: [], notes: "", ...over }, "t");
  addAcceptance({ attorneyId: firm.id, version: t.version, memberId: "t", ip: "", userAgent: "t", textHash: textHash(t) });
  for (const state of STATES) saveLicence(firm.id, { state, holder: "FAKE", number: "FAKE-1", verifiedOn: "2026-01-01", via: "FAKE", by: "t" });
  return firm;
}
