import { store } from "@/lib/store";
import { requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { parseOutcome } from "@/lib/validate";

// PATCH { outcome, note? } : pending | accepted | declined | signed | no_response | expired
export async function PATCH(req: Request, ctx: RouteContext<"/api/v1/referrals/[id]">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  let b: { outcome?: unknown; note?: unknown };
  try { b = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  const outcome = parseOutcome(b.outcome);
  if (!outcome) return json({ ok: false, error: "invalid_outcome" }, 422);
  const r = await store.setReferralOutcome((await ctx.params).id, outcome, actor.id, typeof b.note === "string" ? b.note.slice(0, 2000) : undefined);
  return r ? json({ ok: true, referral: r }) : json({ ok: false, error: "not_found" }, 404);
}
