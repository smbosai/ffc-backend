import { dbLadder } from "@/lib/alerts/db-sweep";
import { waitingOnFirms } from "@/lib/alerts/ladder";
import { usingDatabase } from "@/lib/mode";
import { opsSet } from "@/lib/ops/state";
import { LADDER_KEY } from "@/lib/repo/alerts";
import { firmSmsOn, outbox } from "@/lib/alerts/notifier";
import { ladderSettings, parseLadder, saveLadderSettings } from "@/lib/practice/referral-state";
import { practicesOn } from "@/lib/practice/store";
import { startSweeper } from "@/lib/routing/router";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// FFC staff: who has not answered. Admins also get the outbox of the mock sender and the ladder timings.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const admin = actor.role === "admin";
  if (usingDatabase()) {
    const { waiting, settings, notSending } = await dbLadder();
    return json({ ok: true, waiting, settings, smsOn: firmSmsOn(), canEdit: admin, outbox: [], notSending });
  }
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  startSweeper();
  return json({ ok: true, waiting: await waitingOnFirms(), settings: ladderSettings(), smsOn: firmSmsOn(), canEdit: admin, outbox: admin ? outbox().slice(-50).reverse() : [] });
}

export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (!usingDatabase() && !practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  const body = await req.json().catch(() => null);
  const saved = usingDatabase() ? parseLadder(body) : saveLadderSettings(body);
  if (!saved) return json({ ok: false, error: "invalid_times" }, 422);
  if (usingDatabase()) await opsSet(LADDER_KEY, saved);
  await store.record({ leadId: null, actor: actor.id, action: "alert.settings", detail: { remind: String(saved.remindMin), staff: String(saved.staffMin), reassign: String(saved.reassignMin) } });
  return json({ ok: true, settings: saved });
}
