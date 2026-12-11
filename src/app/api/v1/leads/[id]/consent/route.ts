import { verifyProofs } from "@/lib/consent-proof";
import { store } from "@/lib/store";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// The consent certificate. Staff only; a firm or a dispute gets the printout.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const lead = await store.get((await params).id);
  if (!lead) return json({ ok: false, error: "not_found" }, 404);
  const check = verifyProofs(lead, await store.audit(lead.id));
  await store.record({ leadId: lead.id, actor: actor.id, action: "lead.viewed", detail: { what: "consent_certificate" } });
  return json({ ok: true, check, proofs: lead.consentProofs ?? [] });
}
