import { creditDuplicates } from "@/lib/billing/ledger";
import { store } from "@/lib/store";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { MERGE_REASONS, NAME_DIFFERS_REASONS, UNMERGE_REASONS, type Lead } from "@/lib/types";

const row = async (l: Lead) => ({
  id: l.id, name: l.name, createdAt: l.createdAt, status: l.status, channel: l.source.channel, first: !l.duplicateOf,
  firms: (await store.referrals(l.id)).filter((r) => !["declined", "expired", "withdrawn"].includes(r.outcome)).map((r) => r.firm),
});

// GET (staff) = this person's case, possible matches and related leads.
// POST (admin, because it changes who may be sent and billed) { action: "merge", otherId, reason, nameDiffers? } | { action: "unmerge", reason }.
export async function GET(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/duplicates">) {
  const down = unavailable(); if (down) return down;
  if (!(await requireStaff(req))) return unauthorized(req);
  const { id } = await ctx.params;
  if (!(await store.get(id))) return json({ ok: false, error: "not_found" }, 404);
  const members = (await store.caseOf(id)).filter((l) => l.id !== id);
  return json({ ok: true, linked: await Promise.all(members.map(row)), candidates: await Promise.all((await store.duplicateCandidates(id)).map(row)), related: await Promise.all((await store.relatedLeads(id)).map(row)) });
}

export async function POST(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/duplicates">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const { id } = await ctx.params;
  const b = (await req.json().catch(() => null)) as { action?: unknown; otherId?: unknown; reason?: unknown; nameDiffers?: unknown } | null;
  const merge = b?.action === "merge" && typeof b.otherId === "string";
  if (!merge && b?.action !== "unmerge") return json({ ok: false, error: "invalid_body" }, 422);
  const nameDiffers = merge && b?.nameDiffers === true;
  if (typeof b?.reason !== "string" || !Object.hasOwn(nameDiffers ? NAME_DIFFERS_REASONS : merge ? MERGE_REASONS : UNMERGE_REASONS, b.reason)) return json({ ok: false, error: "reason_required" }, 422);
  if (!merge) return (await store.unmergeLead(id, actor.id, b.reason)) ? json({ ok: true }) : json({ ok: false, error: "nothing_to_change" }, 409);
  const out = await store.mergeLeads(id, b.otherId as string, actor.id, b.reason, nameDiffers);
  if (out !== "ok") return json({ ok: false, error: out === "nothing" ? "nothing_to_change" : out }, 409);
  await creditDuplicates((await store.caseOf(id)).map((x) => x.id), actor.id);
  return json({ ok: true });
}
