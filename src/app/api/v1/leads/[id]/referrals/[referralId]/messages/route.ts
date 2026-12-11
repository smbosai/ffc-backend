import { db, withTxDb } from "@/db";
import { usingDatabase } from "@/lib/mode";
import type { Db } from "@/lib/repo/firm";
import { staffThread } from "@/lib/repo/threads";
import { addMessage, containsContact, markRead, MESSAGE_MAX, thread } from "@/lib/messaging/threads";
import { referralState } from "@/lib/practice/referral-state";
import { practicesOn } from "@/lib/practice/store";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// Staff side of a referral's thread. Reading marks it read for this person.
async function find(id: string, referralId: string) {
  if (!practicesOn()) return null;
  return (await store.referrals(id)).find((r) => r.id === referralId) ?? null;
}
const notFound = () => json({ ok: false, error: "not_found" }, 404);

export async function GET(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/referrals/[referralId]/messages">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const { id, referralId } = await ctx.params;
  if (usingDatabase()) {
    const open = await staffThread(db() as unknown as Db, id, referralId).open(actor.id);
    return open ? json({ ok: true, ...open }) : notFound();
  }
  const r = await find(id, referralId);
  if (!r) return notFound();
  markRead(actor.id, r.id);
  return json({ ok: true, messages: thread(r.id), closed: Boolean(referralState(r.id).revokedAt) });
}

// Body: { body }
export async function POST(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/referrals/[referralId]/messages">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const { id, referralId } = await ctx.params;
  if (usingDatabase()) {
    const b = await req.json().catch(() => null);
    const text = typeof b?.body === "string" ? b.body.trim().slice(0, MESSAGE_MAX) : "";
    if (!text) return json({ ok: false, error: "invalid_body" }, 422);
    if (!(await store.allow(`msg:${actor.id}`, 20, 600))) return json({ ok: false, error: "rate_limited" }, 429);
    const out = await withTxDb((d) => staffThread(d as unknown as Db, id, referralId).send(actor.id, text));
    return out === "ok" ? json({ ok: true }, 201) : out === "not_found" ? notFound() : json({ ok: false, error: out }, out === "closed" ? 409 : 422);
  }
  const r = await find(id, referralId);
  if (!r) return notFound();
  if (referralState(r.id).revokedAt) return json({ ok: false, error: "closed" }, 409); // the firm can no longer read it
  const b = await req.json().catch(() => null);
  const text = typeof b?.body === "string" ? b.body.trim().slice(0, MESSAGE_MAX) : "";
  if (!text) return json({ ok: false, error: "invalid_body" }, 422);
  if (!(await store.allow(`msg:${actor.id}`, 20, 600))) return json({ ok: false, error: "rate_limited" }, 429);
  const lead = await store.get(id);
  if (lead && containsContact(text, lead)) return json({ ok: false, error: "has_contact" }, 422);
  addMessage(r, "ffc", actor.id, text);
  markRead(actor.id, r.id);
  await store.record({ leadId: id, actor: actor.id, action: "message.sent", detail: { referralId } });
  return json({ ok: true }, 201);
}
