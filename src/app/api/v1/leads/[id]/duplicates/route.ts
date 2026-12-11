import { store } from "@/lib/store";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import type { Lead } from "@/lib/types";

const row = async (l: Lead) => ({
  id: l.id, name: l.name, createdAt: l.createdAt, status: l.status, channel: l.source.channel, first: !l.duplicateOf,
  firms: (await store.referrals(l.id)).filter((r) => !["declined", "expired", "withdrawn"].includes(r.outcome)).map((r) => r.firm),
});

// Staff only. GET = this person's case and possible matches; POST { action: "merge", otherId } | { action: "unmerge" }.
export async function GET(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/duplicates">) {
  const down = unavailable(); if (down) return down;
  if (!(await requireStaff(req))) return unauthorized(req);
  const { id } = await ctx.params;
  if (!(await store.get(id))) return json({ ok: false, error: "not_found" }, 404);
  const members = (await store.caseOf(id)).filter((l) => l.id !== id);
  return json({ ok: true, linked: await Promise.all(members.map(row)), candidates: await Promise.all((await store.duplicateCandidates(id)).map(row)) });
}

export async function POST(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/duplicates">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const { id } = await ctx.params;
  const b = (await req.json().catch(() => null)) as { action?: unknown; otherId?: unknown } | null;
  const done = b?.action === "merge" && typeof b.otherId === "string" ? await store.mergeLeads(id, b.otherId, actor.id)
    : b?.action === "unmerge" ? await store.unmergeLead(id, actor.id) : null;
  if (done === null) return json({ ok: false, error: "invalid_body" }, 422);
  return done ? json({ ok: true }) : json({ ok: false, error: "nothing_to_change" }, 409);
}
