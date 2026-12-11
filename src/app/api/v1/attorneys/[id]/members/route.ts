import { members, practicesOn } from "@/lib/practice/store";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Admin only: who can sign in for this firm, and whether two-step sign-in is set up.
export async function GET(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]/members">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  return json({ ok: true, members: practicesOn() ? members((await ctx.params).id) : [] });
}
