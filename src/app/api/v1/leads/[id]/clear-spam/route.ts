import { autoAssignOn, reprocess, startSweeper } from "@/lib/routing/router";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";
import { SPAM_CLEAR_REASONS } from "@/lib/types";
import { afterSafely } from "@/lib/safe-after";

// Admin only: "this flagged lead is a real person". Audited with a reason code, then routed like any other lead.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const reason = ((await req.json().catch(() => null)) as { reason?: unknown } | null)?.reason;
  if (typeof reason !== "string" || !Object.hasOwn(SPAM_CLEAR_REASONS, reason)) return json({ ok: false, error: "reason_required" }, 422);
  const lead = await store.clearSpam((await params).id, actor.id, reason);
  if (!lead) return json({ ok: false, error: "not_flagged" }, 404);
  if (autoAssignOn()) { startSweeper(); afterSafely("lead_reprocess_failed", () => reprocess(lead.id)); }
  return json({ ok: true, lead });
}
