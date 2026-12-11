import { usingDatabase } from "@/lib/mode";
import { practicesOn } from "@/lib/practice/store";
import { warmCalls } from "@/lib/routing/warm-calls";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// Staff only. Held leads still to be called, with name and number, so the read is audited like the lead list.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const items = usingDatabase() || practicesOn() ? await warmCalls() : [];
  if (items.length) await store.record({ leadId: null, actor: actor.id, action: "lead.listed", detail: { count: String(items.length), filters: "warm_calls" } });
  return json({ ok: true, items });
}
