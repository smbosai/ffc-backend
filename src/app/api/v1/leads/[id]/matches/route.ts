import { store } from "@/lib/store";
import { requireStaff, json, unauthorized, unavailable } from "@/lib/session";

// Active attorney clients that cover this lead's state/city/accident type/language.
export async function GET(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/matches">) {
  const down = unavailable(); if (down) return down;
  if (!(await requireStaff(req))) return unauthorized(req);
  const lead = await store.get((await ctx.params).id);
  if (!lead) return json({ ok: false, error: "not_found" }, 404);
  return json({ ok: true, attorneys: await store.matches(lead) });
}
