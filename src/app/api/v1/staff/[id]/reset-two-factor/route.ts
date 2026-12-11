import { forbidden, requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { usingDatabase } from "@/lib/mode";
import { resetTwoFactor, tellTwoFactorReset } from "@/lib/staff";

// Admin only, audited. See resetTwoFactor().
export async function POST(req: Request, ctx: RouteContext<"/api/v1/staff/[id]/reset-two-factor">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (!usingDatabase()) return json({ ok: false, error: "staff_requires_database" }, 501);
  const { id } = await ctx.params;
  const r = await resetTwoFactor(id, actor.id, actor.id);
  if (r === "not_found") return json({ ok: false, error: r }, 404);
  return r === "self" ? json({ ok: false, error: "cannot_reset_self" }, 409) : json({ ok: true, mail: await tellTwoFactorReset(id) });
}
