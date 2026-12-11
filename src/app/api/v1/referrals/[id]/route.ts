import { referralState } from "@/lib/practice/referral-state";
import { store } from "@/lib/store";
import { isLive, SYSTEM_OUTCOMES } from "@/lib/types";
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
  const { id } = await ctx.params;
  const current = await store.referral(id);
  if (!current) return json({ ok: false, error: "not_found" }, 404);
  // A closed referral must not come back to life if the lead was taken from the firm, or is live elsewhere.
  if (isLive(outcome) && !isLive(current.outcome) && (SYSTEM_OUTCOMES.includes(current.outcome) || referralState(id).revokedAt || (await store.referrals(current.leadId)).some((x) => x.id !== id && isLive(x.outcome))))
    return json({ ok: false, error: "referral_closed" }, 409);
  const r = await store.setReferralOutcome(id, outcome, actor.id, typeof b.note === "string" ? b.note.slice(0, 2000) : undefined);
  return r ? json({ ok: true, referral: r }) : json({ ok: false, error: "not_found" }, 404);
}
