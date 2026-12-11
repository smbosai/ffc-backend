import { FIRM_BLOCK_LABEL } from "@/lib/referrals";
import { store } from "@/lib/store";
import { requireStaff, json, unauthorized, unavailable } from "@/lib/session";

// The firms this lead can be sent to, and the ones whose coverage fits but cannot be sent right now, with why.
export async function GET(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/matches">) {
  const down = unavailable(); if (down) return down;
  if (!(await requireStaff(req))) return unauthorized(req);
  const lead = await store.get((await ctx.params).id);
  if (!lead) return json({ ok: false, error: "not_found" }, 404);
  const standing = await store.firmStanding(lead);
  const stopped = await store.isDoNotContact(lead.phone); // nobody can be sent a number that asked to stop
  return json({
    ok: true,
    attorneys: stopped ? [] : standing.filter((x) => !x.block).map((x) => x.attorney),
    blocked: standing.filter((x) => x.block).map((x) => ({ id: x.attorney.id, firm: x.attorney.firm, why: FIRM_BLOCK_LABEL[x.block!] })),
  });
}
