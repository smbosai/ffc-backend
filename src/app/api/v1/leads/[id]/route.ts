import { store } from "@/lib/store";
import { getActor, json, unauthorized, unavailable } from "@/lib/session";
import { parseStatus } from "@/lib/validate";

export async function GET(req: Request, ctx: RouteContext<"/api/v1/leads/[id]">) {
  const down = unavailable(); if (down) return down;
  const actor = await getActor(req);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const lead = await store.get(id);
  if (!lead) return json({ ok: false, error: "not_found" }, 404);
  await store.record({ leadId: id, actor: actor.id, action: "lead.viewed", detail: {} });
  return json({ ok: true, lead, notes: await store.notes(id), audit: await store.audit(id) });
}

// PATCH body: { status?: LeadStatus, note?: string }
export async function PATCH(req: Request, ctx: RouteContext<"/api/v1/leads/[id]">) {
  const down = unavailable(); if (down) return down;
  const actor = await getActor(req);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  let b: { status?: unknown; note?: unknown };
  try { b = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  if (b.status === undefined && b.note === undefined) return json({ ok: false, error: "nothing_to_update" }, 422);
  if (b.status !== undefined) {
    const s = parseStatus(b.status);
    if (!s) return json({ ok: false, error: "invalid_status" }, 422);
    if (!(await store.setStatus(id, s, actor.id))) return json({ ok: false, error: "not_found" }, 404);
  }
  if (typeof b.note === "string" && b.note.trim()) {
    if (!(await store.addNote(id, actor.id, b.note.trim().slice(0, 4000)))) return json({ ok: false, error: "not_found" }, 404);
  }
  return json({ ok: true, lead: await store.get(id), notes: await store.notes(id) });
}
