import { waitingOnFirms } from "@/lib/alerts/ladder";
import { firmSmsOn, outbox } from "@/lib/alerts/notifier";
import { ladderSettings, saveLadderSettings } from "@/lib/practice/referral-state";
import { practicesOn } from "@/lib/practice/store";
import { startSweeper } from "@/lib/routing/router";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// FFC staff: who has not answered. Admins also get the outbox of the mock sender and the ladder timings.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  startSweeper();
  const admin = actor.role === "admin";
  return json({ ok: true, waiting: await waitingOnFirms(), settings: ladderSettings(), smsOn: firmSmsOn(), canEdit: admin, outbox: admin ? outbox().slice(-50).reverse() : [] });
}

export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  const saved = saveLadderSettings(await req.json().catch(() => null));
  if (!saved) return json({ ok: false, error: "invalid_times" }, 422);
  await store.record({ leadId: null, actor: actor.id, action: "alert.settings", detail: { remind: String(saved.remindMin), staff: String(saved.staffMin), reassign: String(saved.reassignMin) } });
  return json({ ok: true, settings: saved });
}
