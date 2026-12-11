import { db, withTxDb } from "@/db";
import { nudgeDb, overdueDb } from "@/lib/repo/followups";
import { charges } from "@/lib/billing/ledger";
import { leadRef } from "@/lib/billing/rows";
import { openDisputes } from "@/lib/repo/disputes";
import type { Db } from "@/lib/repo/firm";
import { staffUnread } from "@/lib/repo/threads";
import { closeLicenceTask, licencesDue, licenceTasks } from "@/lib/licence-tasks";
import { nudge, overdue } from "@/lib/messaging/followups";
import { startSweeper } from "@/lib/routing/router";
import { unread } from "@/lib/messaging/threads";
import { usingDatabase } from "@/lib/mode";
import { referralState } from "@/lib/practice/referral-state";
import { practicesOn } from "@/lib/practice/store";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// What staff need to chase: unread firm messages, late updates and open charge disputes. No personal details.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  // With a database: unread firm messages, late updates, disputes and the license work.
  const open = usingDatabase() && actor.role === "admin" ? (await openDisputes(db() as unknown as Db)).rows.map(({ referralId, ...d }) => ({ ...d, ref: leadRef(referralId) })) : [];
  if (!practicesOn()) return json({ ok: true, unread: usingDatabase() ? await staffUnread(db() as unknown as Db, actor.id) : [], overdue: usingDatabase() ? await overdueDb(db() as unknown as Db, Date.now()) : [], disputes: open, ...(usingDatabase() ? { licenseTasks: await licenceTasks(), licensesDue: await licencesDue() } : { licenseTasks: [], licensesDue: [] }) });
  startSweeper(); // reminders are posted by the sweeper, never by a read
  const threads: { leadId: string; referralId: string; firm: string; count: number }[] = [];
  for (const l of await store.list({}))
    for (const r of await store.referrals(l.id)) {
      const count = referralState(r.id).revokedAt ? 0 : unread(actor.id, r.id, "staff");
      if (count) threads.push({ leadId: l.id, referralId: r.id, firm: r.firm, count });
    }
  const disputes = actor.role !== "admin" ? [] : (await store.attorneys()).flatMap((a) => charges(a.id).filter((c) => c.status === "disputed").map((c) => ({ attorneyId: a.id, firm: a.firm, ref: c.ref, amountCents: c.amountCents })));
  return json({ ok: true, unread: threads, overdue: await overdue(), disputes, licenseTasks: await licenceTasks(), licensesDue: await licencesDue() });
}

// Body: { referralId } - ask the firm for an update (once a day). { referralId, licenseHandled: true } closes a license task.
export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const b = await req.json().catch(() => null);
  if (!practicesOn() && !usingDatabase()) return json({ ok: false, error: "not_available" }, 404);
  if (typeof b?.referralId !== "string") return json({ ok: false, error: "invalid_body" }, 422);
  if (b.licenseHandled === true) {
    if (actor.role !== "admin") return forbidden();
    return (await closeLicenceTask(b.referralId, actor.id)) ? json({ ok: true }) : json({ ok: false, error: "not_found" }, 404);
  }
  const out = usingDatabase() ? await withTxDb((d) => nudgeDb(d as unknown as Db, b.referralId, actor.id, Date.now())) : await nudge(b.referralId, actor.id);
  if (out === "not_found") return json({ ok: false, error: out }, 404);
  return out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, 409);
}
