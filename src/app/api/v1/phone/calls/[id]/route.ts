import { agentName, phoneOff } from "@/lib/phone/guard";
import { act, view, type Action } from "@/lib/phone/store";
import { MANUAL_DISPOSITIONS, type Disposition } from "@/lib/phone/types";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

const ACTIONS: readonly Action[] = ["answer", "decline", "mute", "hold", "transfer", "hangup", "wrapup"];

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const off = phoneOff(); if (off) return off;
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const action = ACTIONS.find((a) => a === b.action);
  if (!action) return json({ ok: false, error: "invalid_action" }, 422);
  const r = await act((await params).id, action, { id: actor.id, name: agentName(actor) }, {
    on: b.on === true,
    to: typeof b.to === "string" ? b.to : undefined,
    disposition: MANUAL_DISPOSITIONS.find((d) => d === b.disposition) as Disposition | undefined,
    notes: typeof b.notes === "string" ? b.notes : undefined,
  });
  if (typeof r === "string") return json({ ok: false, error: r }, r === "not_found" ? 404 : r === "not_yours" ? 403 : r === "missing_disposition" || r === "unknown_target" ? 422 : 409);
  return json({ ok: true, call: view(r, actor.id) });
}
