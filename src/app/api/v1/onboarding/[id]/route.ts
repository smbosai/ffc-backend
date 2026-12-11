import { parseLicence, type Licence } from "@/lib/licences";
import { usingDatabase } from "@/lib/mode";
import { decide as decideInDatabase, decideProfile as decideProfileInDatabase } from "@/lib/practice/db-onboarding";
import { decide, decideProfile } from "@/lib/practice/onboarding";
import { practicesOn } from "@/lib/practice/store";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// FFC admin, one of:
//   { approve, requestedAt, note?, licences? }         the coverage request (approval needs a licence per state)
//   { profile: true, approve, requestedAt }             a profile change asked for after approval
// A licence for a state added later is recorded under attorneys/[id]/licences.
export async function POST(req: Request, ctx: RouteContext<"/api/v1/onboarding/[id]">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (!usingDatabase() && !practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  const b = await req.json().catch(() => null);
  const { id } = await ctx.params;
  const invalid = (error = "invalid_body") => json({ ok: false, error }, 422);
  const done = (out: string) => (out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, out === "changed" ? 409 : out === "licence_required" ? 422 : 404));
  if (typeof b?.approve !== "boolean" || typeof b?.requestedAt !== "string") return invalid();
  if (b.profile === true) return done(await (usingDatabase() ? decideProfileInDatabase : decideProfile)(id, b.approve, actor.id, b.requestedAt));
  const why = typeof b.note === "string" ? b.note.trim().slice(0, 300) : "";
  if (!b.approve && !why) return invalid();
  const licences = Array.isArray(b.licences) ? b.licences.slice(0, 20).map((x: unknown) => parseLicence(x, actor.id)) : [];
  if (licences.includes(null)) return invalid("invalid_licence");
  return done(await (usingDatabase() ? decideInDatabase : decide)(id, b.approve, why, actor.id, b.requestedAt, licences as Licence[]));
}
