import { charges } from "@/lib/billing/ledger";
import { nudge, overdue } from "@/lib/messaging/followups";
import { startSweeper } from "@/lib/routing/router";
import { unread } from "@/lib/messaging/threads";
import { referralState } from "@/lib/practice/referral-state";
import { practicesOn } from "@/lib/practice/store";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// What staff need to chase: unread firm messages, late updates and open charge disputes. No personal details.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (!practicesOn()) return json({ ok: true, unread: [], overdue: [], disputes: [] });
  startSweeper(); // reminders are posted by the sweeper, never by a read
  const threads: { leadId: string; referralId: string; firm: string; count: number }[] = [];
  for (const l of await store.list({}))
    for (const r of await store.referrals(l.id)) {
      const count = referralState(r.id).revokedAt ? 0 : unread(actor.id, r.id, "staff");
      if (count) threads.push({ leadId: l.id, referralId: r.id, firm: r.firm, count });
    }
  const disputes = actor.role !== "admin" ? [] : (await store.attorneys()).flatMap((a) => charges(a.id).filter((c) => c.status === "disputed").map((c) => ({ attorneyId: a.id, firm: a.firm, ref: c.ref, amountCents: c.amountCents })));
  return json({ ok: true, unread: threads, overdue: await overdue(), disputes });
}

// Body: { referralId } - ask the firm for an update (once a day).
export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  const b = await req.json().catch(() => null);
  if (typeof b?.referralId !== "string") return json({ ok: false, error: "invalid_body" }, 422);
  const out = await nudge(b.referralId, actor.id);
  if (out === "not_found") return json({ ok: false, error: out }, 404);
  return out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, 409);
}
