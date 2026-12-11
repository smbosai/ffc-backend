import { mailTwoFactorReset } from "@/lib/account-mail";
import { usingDatabase } from "@/lib/mode";
import { firmEmail, resetFirmTwoFactor } from "@/lib/practice/db-invites";
import { memberEmail, practicesOn, resetMemberTwoFactor } from "@/lib/practice/store";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Admin only, audited: the member's second step and sessions are removed; they set it up again at next sign-in.
export async function POST(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]/members/[memberId]/reset-two-factor">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const { id, memberId } = await ctx.params;
  const done = usingDatabase() ? /^[0-9a-f-]{36}$/i.test(id) && (await resetFirmTwoFactor(id, memberId, actor.id)) : practicesOn() && (await resetMemberTwoFactor(id, memberId, actor.id));
  if (!done) return json({ ok: false, error: "not_found" }, 404);
  return json({ ok: true, mail: await mailTwoFactorReset(usingDatabase() ? await firmEmail(id, memberId) : memberEmail(id, memberId)) });
}
