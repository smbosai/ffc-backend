import { usingDatabase } from "@/lib/mode";
import { practicesOn } from "@/lib/practice/store";
import { warmCallDone } from "@/lib/routing/warm-calls";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Staff only: "I called them". Audited; the hold and the automatic assignment carry on.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if ((!usingDatabase() && !practicesOn()) || !(await warmCallDone((await params).id, actor.id))) return json({ ok: false, error: "not_waiting" }, 404);
  return json({ ok: true });
}
