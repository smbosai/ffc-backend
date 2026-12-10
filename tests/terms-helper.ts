// Firms only receive leads once their terms are accepted, so test firms accept sample terms.
import { addAcceptance, addTerms, BILLING_DEFAULTS, textHash, type TermsInput } from "../src/lib/billing/terms";

export function acceptTerms<T extends { id: string }>(firm: T, over: Partial<TermsInput> = {}): T {
  const t = addTerms(firm.id, { effectiveOn: "2026-01-01", leadFeeCents: 10000, signedFeeCents: 50000, monthlyFeeCents: 0, monthlyStart: "", monthlyEnd: "", ...BILLING_DEFAULTS, overrides: [], notes: "", ...over }, "t");
  addAcceptance({ attorneyId: firm.id, version: t.version, memberId: "t", ip: "", userAgent: "t", textHash: textHash(t) });
  return firm;
}
