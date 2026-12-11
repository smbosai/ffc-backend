import { licencesOf, parseLicence } from "@/lib/licences";
import { recordLicences } from "@/lib/practice/onboarding";
import { practicesOn } from "@/lib/practice/store";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// A firm's checked bar licences. Staff read them; an admin records one per state.
export async function GET(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]/licences">) {
  const down = unavailable(); if (down) return down;
  if (!(await requireStaff(req))) return unauthorized(req);
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  return json({ ok: true, licences: licencesOf((await ctx.params).id) });
}

export async function POST(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]/licences">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const { id } = await ctx.params;
  if (!practicesOn() || !(await store.attorney(id))) return json({ ok: false, error: "not_found" }, 404);
  const licence = parseLicence(await req.json().catch(() => null), actor.id);
  if (!licence) return json({ ok: false, error: "invalid_licence" }, 422);
  await recordLicences(id, [licence], actor.id);
  return json({ ok: true }, 201);
}
