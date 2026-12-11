import { usingDatabase } from "@/lib/mode";
import { practicesOn } from "@/lib/practice/store";
import { cancelHold } from "@/lib/routing/router";
import { CANCEL_REASONS, type CancelReason } from "@/lib/routing/router-labels";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Staff only. Body: { reason }, one of a fixed list so nothing personal lands in the audit log.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const reason = (await req.json().catch(() => null))?.reason;
  if (typeof reason !== "string" || !Object.hasOwn(CANCEL_REASONS, reason)) return json({ ok: false, error: "reason_required" }, 422);
  if ((!usingDatabase() && !practicesOn()) || !(await cancelHold((await params).id, actor.id, reason as CancelReason))) return json({ ok: false, error: "not_waiting" }, 404);
  return json({ ok: true });
}
