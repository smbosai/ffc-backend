import { removeSpend, saveSpend } from "@/lib/reports/spend";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Ad spend, admin only; each change is audited with it. The figures are read through /reports/sources.
export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const entry = await saveSpend(await req.json().catch(() => null), actor.id);
  return entry ? json({ ok: true, entry }) : json({ ok: false, error: "invalid_spend" }, 422);
}

export async function DELETE(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const gone = await removeSpend(new URL(req.url).searchParams.get("id") ?? "", actor.id);
  return gone ? json({ ok: true }) : json({ ok: false, error: "not_found" }, 404);
}
