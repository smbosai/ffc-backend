import { parseLicence, type Licence } from "@/lib/licences";
import { addLicence, decide, decideProfile } from "@/lib/practice/onboarding";
import { practicesOn } from "@/lib/practice/store";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// FFC admin, one of:
//   { approve, requestedAt, note?, licences? }         the coverage request (approval needs a licence per state)
//   { profile: true, approve, requestedAt }             a profile change asked for after approval
//   { licence: { state, holder, number, verifiedOn, via } }   a licence for a state added later
export async function POST(req: Request, ctx: RouteContext<"/api/v1/onboarding/[id]">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  const b = await req.json().catch(() => null);
  const { id } = await ctx.params;
  const invalid = (error = "invalid_body") => json({ ok: false, error }, 422);
  const done = (out: string) => (out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, out === "changed" ? 409 : out === "licence_required" ? 422 : 404));
  if (b?.licence) {
    const l = parseLicence(b.licence, actor.id);
    return l ? done(await addLicence(id, l, actor.id)) : invalid("invalid_licence");
  }
  if (typeof b?.approve !== "boolean" || typeof b?.requestedAt !== "string") return invalid();
  if (b.profile === true) return done(await decideProfile(id, b.approve, actor.id, b.requestedAt));
  const why = typeof b.note === "string" ? b.note.trim().slice(0, 300) : "";
  if (!b.approve && !why) return invalid();
  const licences = Array.isArray(b.licences) ? b.licences.slice(0, 20).map((x: unknown) => parseLicence(x, actor.id)) : [];
  if (licences.includes(null)) return invalid("invalid_licence");
  return done(await decide(id, b.approve, why, actor.id, b.requestedAt, licences as Licence[]));
}
