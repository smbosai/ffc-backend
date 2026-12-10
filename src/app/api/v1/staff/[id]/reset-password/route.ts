import { forbidden, requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { usingDatabase } from "@/lib/mode";
import { resetPassword } from "@/lib/staff";

// Admin only. Issues a NEW one-time password (returned once, never logged or stored), signs the user out everywhere,
// and forces a change at next sign-in. You reset your own password with change-password instead.
export async function POST(req: Request, ctx: RouteContext<"/api/v1/staff/[id]/reset-password">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (!usingDatabase()) return json({ ok: false, error: "staff_requires_database" }, 501);
  const { id } = await ctx.params;
  if (id === actor.id) return json({ ok: false, error: "use_change_password" }, 409);
  const tempPassword = await resetPassword(id, actor.id);
  return tempPassword ? json({ ok: true, tempPassword }) : json({ ok: false, error: "not_found" }, 404);
}
