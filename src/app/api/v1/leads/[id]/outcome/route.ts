import { OUTCOMES, recordOutcome, type Outcome } from "@/lib/outcomes";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Staff only. Body: { outcome: "has_lawyer" | "asked_to_stop" }.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const outcome = (await req.json().catch(() => null))?.outcome;
  if (typeof outcome !== "string" || !Object.hasOwn(OUTCOMES, outcome)) return json({ ok: false, error: "invalid_outcome" }, 422);
  const out = await recordOutcome((await params).id, outcome as Outcome, actor.id);
  if (out === "not_found") return json({ ok: false, error: out }, 404);
  return out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, 409);
}
