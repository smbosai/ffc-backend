import { store } from "@/lib/store";
import { requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { parseReferral } from "@/lib/validate";

export async function GET(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/referrals">) {
  const down = unavailable(); if (down) return down;
  if (!(await requireStaff(req))) return unauthorized(req);
  const { id } = await ctx.params;
  if (!(await store.get(id))) return json({ ok: false, error: "not_found" }, 404);
  return json({ ok: true, referrals: await store.referrals(id) });
}

// Body: { attorneyId, fields?: ShareableField[], method?, note? }. Records what was shared (snapshot),
// when and by whom, and moves the lead to "sent_to_attorney". Sending itself (email etc.) is a later step.
export async function POST(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/referrals">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  let body: unknown;
  try { body = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  const r = parseReferral(body);
  if (!r.ok) return json({ ok: false, error: r.error }, 422);
  const out = await store.refer((await ctx.params).id, r.value.attorneyId, actor.id, r.value);
  if (out === "no_lead" || out === "no_attorney") return json({ ok: false, error: "not_found" }, 404);
  if (out === "no_consent") return json({ ok: false, error: "consent_required" }, 409);
  if (out === "needs_review") return json({ ok: false, error: "ai_review_required" }, 409);
  if (out === "represented") return json({ ok: false, error: "already_represented" }, 409);
  if (out === "not_qualified") return json({ ok: false, error: "not_qualified" }, 409);
  if (out === "inactive") return json({ ok: false, error: "attorney_inactive" }, 409);
  if (out === "paused") return json({ ok: false, error: "attorney_paused" }, 409);
  if (out === "no_terms") return json({ ok: false, error: "terms_not_accepted" }, 409);
  if (out === "not_a_match") return json({ ok: false, error: "attorney_not_a_match" }, 409);
  return json({ ok: true, referral: out }, 201);
}
