import { firmNotifier } from "@/lib/alerts/notifier";
import { cannotSend } from "@/lib/repo/sweep";
import { mailOn } from "@/lib/mail";
import { usingDatabase } from "@/lib/mode";
import { opsSettings, problems, recentAlerts, rejectedThisHour, saveOpsSettings } from "@/lib/ops/health";
import { beatState } from "@/lib/ops/state";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// Admin only.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  return json({
    ok: true, problems: await problems(), alerts: await recentAlerts(), settings: await opsSettings(), rejected: await rejectedThisHour(),
    sweeper: await beatState("sweep"), checks: await beatState("ops"),
    emailOn: Boolean(process.env.FFC_OPS_ALERT_EMAIL && mailOn(process.env.FFC_OPS_ALERT_FROM)),
    firmEmail: usingDatabase() ? cannotSend(firmNotifier()) : "",
  });
}

export async function PUT(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const saved = await saveOpsSettings(await req.json().catch(() => null));
  if (!saved) return json({ ok: false, error: "invalid_settings" }, 422);
  await store.record({ leadId: null, actor: actor.id, action: "ops.settings", detail: Object.fromEntries(Object.entries(saved).map(([k, v]) => [k, String(v)])) });
  return json({ ok: true, settings: saved });
}
