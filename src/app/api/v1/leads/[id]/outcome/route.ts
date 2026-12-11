import { OUTCOMES, recordOutcome, type Outcome } from "@/lib/outcomes";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Staff only. Body: { outcome: "has_lawyer" | "asked_to_stop", takeBack? }. While a firm has the lead the first call
// answers 409 firm_has_it with the firm names; only takeBack: true takes it from them.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const body = await req.json().catch(() => null);
  const outcome = body?.outcome;
  if (typeof outcome !== "string" || !Object.hasOwn(OUTCOMES, outcome)) return json({ ok: false, error: "invalid_outcome" }, 422);
  const out = await recordOutcome((await params).id, outcome as Outcome, actor.id, body.takeBack === true);
  if (typeof out === "object") return json({ ok: false, error: "firm_has_it", firms: out.firms }, 409);
  if (out === "not_found") return json({ ok: false, error: out }, 404);
  return out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, 409);
}
