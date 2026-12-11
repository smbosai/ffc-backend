// THE list of withdrawal reason codes that credit an acknowledged lead back to the firm. The reason code is the only
// thing billing looks at: whoever takes a lead back (staff, router, AI chat) passes one of these codes, or the lead
// stays billable. Plain data, safe to import anywhere.
export const CREDIT_REASONS = {
  duplicate: "Duplicate lead",
  invalid_contact: "Wrong or invalid contact details",
  test: "Test lead",
  mistake: "Moved by mistake",
  client_has_lawyer: "The person already has a lawyer",
  do_not_contact: "The person asked not to be contacted",
} as const;
export type CreditReason = keyof typeof CREDIT_REASONS;
/**
 * The firm got a lead it could not work, or was billed twice for one person: credited under every terms version. Fixed
 * here, not editable per version. duplicate_person is written only by a staff merge and license_revoked only by revoking a bar license, so neither is a
 * withdrawal choice.
 */
export const ALWAYS_CREDITED: readonly string[] = ["client_has_lawyer", "do_not_contact", "duplicate_person", "license_revoked", "deletion_request"]; // the last is written only by an erase
