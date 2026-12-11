import { after } from "next/server";
import { hasOwnConsent } from "@/lib/consent-proof";
import { autoAssignOn, reprocess } from "@/lib/routing/router";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// Lift a stop because the same person has since sent a new request. Any staff may, when that request carries their
// own recorded consent; without it, admins only.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (b.reason !== "new_consent" || b.confirm !== true) return json({ ok: false, error: "invalid_request" }, 422);
  const id = (await params).id;
  const lead = await store.get(id);
  if (!lead?.newAfterStop) return json({ ok: false, error: "not_a_new_request" }, 409);
  const own = hasOwnConsent(lead, await store.audit(id));
  if (!own && actor.role !== "admin") return json({ ok: false, error: "admin_only" }, 403);
  if (!(await store.clearStop(id, actor.id, own ? lead.consentProofs![0].hash : "none"))) return json({ ok: false, error: "not_a_new_request" }, 409);
  if (autoAssignOn()) after(() => reprocess(id));
  return json({ ok: true });
}
