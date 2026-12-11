import { pullBack } from "@/lib/licence-tasks";
import { STATES } from "@/lib/practices";
import { licencesOf, licenceState, parseLicence, pullsBack, REVOKE_REASONS, revokeLicence, type RevokeReason } from "@/lib/licences";
import { recordLicences } from "@/lib/practice/onboarding";
import { practicesOn } from "@/lib/practice/store";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// A firm's checked bar licences. Staff read them; an admin records or revokes one per state.
//   POST { state, holder, number, verifiedOn, via, reverifyBy? }  |  { revoke: { state, reason, note } }
export async function GET(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]/licences">) {
  const down = unavailable(); if (down) return down;
  if (!(await requireStaff(req))) return unauthorized(req);
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  return json({ ok: true, licences: licencesOf((await ctx.params).id).map((l) => ({ ...l, status: licenceState(l) })) });
}

export async function POST(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]/licences">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const { id } = await ctx.params;
  if (!practicesOn() || !(await store.attorney(id))) return json({ ok: false, error: "not_found" }, 404);
  const b = await req.json().catch(() => null);
  if (b?.revoke) {
    const { state, reason, note = "" } = b.revoke;
    if (!(STATES as readonly string[]).includes(state) || !Object.hasOwn(REVOKE_REASONS, reason) || typeof note !== "string" || (reason === "other" && !note.trim()))
      return json({ ok: false, error: "invalid_body" }, 422);
    if (!revokeLicence(id, state, reason as RevokeReason, note, actor.id)) return json({ ok: false, error: "not_found" }, 404);
    await store.record({ leadId: null, actor: actor.id, action: "license.revoked", detail: { attorneyId: id, state, reason } });
    const moved = pullsBack(reason) ? await pullBack(id, state, (await store.attorney(id))!.firm, actor.id) : { withdrawn: 0, rerouted: 0 };
    return json({ ok: true, ...moved });
  }
  const licence = parseLicence(b, actor.id);
  if (!licence) return json({ ok: false, error: "invalid_licence" }, 422);
  await recordLicences(id, [licence], actor.id);
  return json({ ok: true }, 201);
}
