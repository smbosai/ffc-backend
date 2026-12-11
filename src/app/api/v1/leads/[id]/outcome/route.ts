import { noteKeptWithFirm, OUTCOMES, recordOutcome, type Outcome } from "@/lib/outcomes";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// Staff only. Body: { outcome: "has_lawyer" | "asked_to_stop", takeBack? }. While a firm has the lead the first call
// answers 409 firm_has_it with the firm names; only takeBack: true takes it from them.
// { outcome: "has_lawyer", keep: true } records that staff left it with the firm.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const body = await req.json().catch(() => null);
  const outcome = body?.outcome;
  if (typeof outcome !== "string" || !Object.hasOwn(OUTCOMES, outcome)) return json({ ok: false, error: "invalid_outcome" }, 422);
  const { id } = await params;
  if (body.keep === true && outcome === "has_lawyer")
    return (await noteKeptWithFirm(id, actor.id)) ? json({ ok: true }) : json({ ok: false, error: "no_firm" }, 409);
  const out = await recordOutcome(id, outcome as Outcome, actor.id, body.takeBack === true);
  const notified = (await store.audit(id)).some((e) => e.action === "firm.notified_stop"); // the screen says it only if it happened
  if (typeof out === "object") return json({ ok: false, error: "firm_has_it", firms: out.firms, notified }, 409);
  if (out === "not_found") return json({ ok: false, error: out }, 404);
  return out === "ok" ? json({ ok: true, notified }) : json({ ok: false, error: out }, 409);
}
