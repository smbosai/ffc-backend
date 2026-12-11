import { resolveDispute } from "@/lib/billing/ledger";
import { withTxDb } from "@/db";
import { billingOn } from "@/lib/billing/terms";
import { usingDatabase } from "@/lib/mode";
import { resolveDispute as resolveInDatabase } from "@/lib/repo/disputes";
import type { Db } from "@/lib/repo/firm";
import { forbidden, json, requireStaff, unauthorized } from "@/lib/session";

// FFC admin only. Body: { chargeId, resolution: "keep" | "void" | "adjust", amountCents?, note? }
export async function POST(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]/disputes">) {
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (!billingOn() && !usingDatabase()) return json({ ok: false, error: "not_available" }, 404);
  const b = await req.json().catch(() => null);
  if (typeof b?.chargeId !== "string" || !["keep", "void", "adjust"].includes(b?.resolution)) return json({ ok: false, error: "invalid_body" }, 422);
  const { id } = await ctx.params;
  const note = typeof b.note === "string" ? b.note.trim().slice(0, 1000) : "";
  const out = usingDatabase()
    ? await withTxDb((d) => resolveInDatabase(d as unknown as Db, id, b.chargeId, b.resolution, b.amountCents, note, actor.id))
    : await resolveDispute(id, b.chargeId, b.resolution, b.amountCents, note, actor.id);
  if (out === "not_found") return json({ ok: false, error: out }, 404);
  return out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, 422);
}
