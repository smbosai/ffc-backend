import { resolveDispute } from "@/lib/billing/ledger";
import { billingOn } from "@/lib/billing/terms";
import { forbidden, json, requireStaff, unauthorized } from "@/lib/session";

// FFC admin only. Body: { chargeId, resolution: "keep" | "void" | "adjust", amountCents?, note? }
export async function POST(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]/disputes">) {
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (!billingOn()) return json({ ok: false, error: "not_available" }, 404);
  const b = await req.json().catch(() => null);
  if (typeof b?.chargeId !== "string" || !["keep", "void", "adjust"].includes(b?.resolution)) return json({ ok: false, error: "invalid_body" }, 422);
  const out = await resolveDispute((await ctx.params).id, b.chargeId, b.resolution, b.amountCents, typeof b.note === "string" ? b.note.trim().slice(0, 1000) : "", actor.id);
  if (out === "not_found") return json({ ok: false, error: out }, 404);
  return out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, 422);
}
