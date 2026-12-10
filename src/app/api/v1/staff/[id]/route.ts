import { forbidden, requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { usingDatabase } from "@/lib/mode";
import { changeRoleById, setActive } from "@/lib/staff";

// PATCH { role?: "admin"|"agent", active?: boolean }. Admin only. The last active admin cannot be demoted or deactivated;
// you cannot deactivate yourself; deactivating revokes every session. Each change is audited.
export async function PATCH(req: Request, ctx: RouteContext<"/api/v1/staff/[id]">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (!usingDatabase()) return json({ ok: false, error: "staff_requires_database" }, 501);
  const { id } = await ctx.params;
  let b: { role?: unknown; active?: unknown };
  try { b = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  if (b.role === undefined && b.active === undefined) return json({ ok: false, error: "nothing_to_update" }, 422);
  if (b.role !== undefined && b.role !== "admin" && b.role !== "agent") return json({ ok: false, error: "invalid_role" }, 422);
  if (b.active !== undefined && typeof b.active !== "boolean") return json({ ok: false, error: "invalid_active" }, 422);
  if (b.role !== undefined) {
    const r = await changeRoleById(id, b.role as "admin" | "agent", actor.id);
    if (r === "not_found") return json({ ok: false, error: "not_found" }, 404);
    if (r === "last_admin") return json({ ok: false, error: "last_admin" }, 409);
  }
  if (b.active !== undefined) {
    const r = await setActive(id, b.active as boolean, actor.id, actor.id);
    if (r === "not_found") return json({ ok: false, error: "not_found" }, 404);
    if (r === "last_admin") return json({ ok: false, error: "last_admin" }, 409);
    if (r === "self") return json({ ok: false, error: "cannot_deactivate_self" }, 409);
  }
  return json({ ok: true });
}
