import { allCalls, callIsFrom, saveTrackingNumbers, trackingNumbers } from "@/lib/calls";
import { usingDatabase } from "@/lib/mode";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// Staff: calls that match no lead. Admins also see and set which tracking number belongs to which channel.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (usingDatabase()) return json({ ok: false, error: "not_available" }, 404);
  const leads = await store.list({});
  const unmatched = allCalls().filter((c) => !leads.some((l) => callIsFrom(c, l))).reverse().slice(0, 100)
    .map(({ id, at, channel, answered, seconds, last4, campaign }) => ({ id, at, channel, answered, seconds, last4, campaign }));
  return json({ ok: true, unmatched, ...(actor.role === "admin" ? { numbers: trackingNumbers() } : {}) });
}

export async function PUT(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (usingDatabase()) return json({ ok: false, error: "not_available" }, 404);
  const saved = saveTrackingNumbers(await req.json().catch(() => null));
  if (!saved) return json({ ok: false, error: "invalid_numbers" }, 422);
  await store.record({ leadId: null, actor: actor.id, action: "call.numbers_saved", detail: Object.fromEntries(saved.map((n) => [n.number, n.channel])) });
  return json({ ok: true, numbers: saved });
}
