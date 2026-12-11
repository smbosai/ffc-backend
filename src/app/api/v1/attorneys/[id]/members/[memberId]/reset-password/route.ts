import { usingDatabase } from "@/lib/mode";
import { resetFirmPassword } from "@/lib/practice/db-team";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// FFC admin only: email anyone at this firm (owners included) a reset link. The link is never shown.
export async function POST(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]/members/[memberId]/reset-password">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const { id, memberId } = await ctx.params;
  const out = usingDatabase() && /^[0-9a-f-]{36}$/i.test(id) ? await resetFirmPassword(id, memberId, { actor: actor.id, ffc: true }) : "not_found";
  if (out === "not_found") return json({ ok: false, error: out }, 404);
  return out === "sent" ? json({ ok: true }) : json({ ok: false, error: "mail_unavailable" }, 503);
}
