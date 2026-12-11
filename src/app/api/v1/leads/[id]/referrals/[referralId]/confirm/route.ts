import { usingDatabase } from "@/lib/mode";
import { CONFIRM_METHODS, confirmByStaff } from "@/lib/practice/staff-confirm";
import { practicesOn } from "@/lib/practice/store";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// FFC admin only. Body: { how: "phone" | "email", note }. The note (who at the firm) is the evidence for the charge.
export async function POST(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/referrals/[referralId]/confirm">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (!practicesOn() && !usingDatabase()) return json({ ok: false, error: "not_available" }, 404);
  const b = await req.json().catch(() => null);
  const note = typeof b?.note === "string" ? b.note.trim().slice(0, 500) : "";
  if (!CONFIRM_METHODS.includes(b?.how)) return json({ ok: false, error: "invalid_body" }, 422);
  if (!note) return json({ ok: false, error: "note_required" }, 422);
  const { id, referralId } = await ctx.params;
  const out = await confirmByStaff(id, referralId, actor.id, b.how, note);
  if (out === "not_found") return json({ ok: false, error: out }, 404);
  return out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, 409);
}
