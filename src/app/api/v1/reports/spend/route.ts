import { usingDatabase } from "@/lib/mode";
import { removeSpend, saveSpend, type Spend } from "@/lib/reports/spend";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// Ad spend, admin only. The figures are read through /reports/sources.
const detail = (s: Spend) => ({ month: s.month, channel: s.channel, campaign: s.campaign || "(none)", amount: (s.cents / 100).toFixed(2) });

export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (usingDatabase()) return json({ ok: false, error: "not_available" }, 404);
  const saved = saveSpend(await req.json().catch(() => null));
  if (!saved) return json({ ok: false, error: "invalid_spend" }, 422);
  await store.record({ leadId: null, actor: actor.id, action: "spend.saved", detail: { ...detail(saved.entry), ...(saved.previousCents === null ? {} : { was: (saved.previousCents / 100).toFixed(2) }) } });
  return json({ ok: true, entry: saved.entry });
}

export async function DELETE(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (usingDatabase()) return json({ ok: false, error: "not_available" }, 404);
  const gone = removeSpend(new URL(req.url).searchParams.get("id") ?? "");
  if (!gone) return json({ ok: false, error: "not_found" }, 404);
  await store.record({ leadId: null, actor: actor.id, action: "spend.removed", detail: detail(gone) });
  return json({ ok: true });
}
