import { afterSafely } from "@/lib/safe-after";
import { autoAssignOn, reprocess } from "@/lib/routing/router";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";
import { STOP_LIFT_VERIFICATIONS } from "@/lib/types";

// Lift a stop for a new request, only once the person has been confirmed. A form or chat proves nothing about who
// holds the number, so it never counts by itself. Any staff; audited. [COUNSEL] whether we may message them to confirm.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const verification = typeof b.verification === "string" && Object.hasOwn(STOP_LIFT_VERIFICATIONS, b.verification) ? b.verification : "";
  const note = typeof b.note === "string" ? b.note.trim().slice(0, 300) : "";
  if (!verification || b.confirm !== true || (verification === "spoke_confirmed" && !note)) return json({ ok: false, error: "invalid_request" }, 422);
  const id = (await params).id;
  if (!(await store.clearStop(id, actor.id, verification))) return json({ ok: false, error: "not_a_new_request" }, 409);
  if (note) await store.addNote(id, actor.id, `Stop lifted: ${note}`); // typed text stays in an erasable note
  if (autoAssignOn()) afterSafely("lead_reprocess_failed", () => reprocess(id));
  return json({ ok: true });
}
