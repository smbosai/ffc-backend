import { allCalls, callIndex, saveTrackingNumbers, trackingNumbers } from "@/lib/calls";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { leadContacts } from "@/lib/reports/read";

// Staff: calls that match no lead. Admins also see and set which tracking number belongs to which channel.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const calls = await allCalls(), of = callIndex(calls);
  const matched = new Set((await leadContacts()).flatMap((l) => of(l).map((c) => c.id)));
  const unmatched = calls.filter((c) => !matched.has(c.id)).reverse().slice(0, 100)
    .map(({ id, at, channel, answered, seconds, last4, campaign }) => ({ id, at, channel, answered, seconds, last4, campaign }));
  return json({ ok: true, unmatched, ...(actor.role === "admin" ? { numbers: await trackingNumbers() } : {}) });
}

export async function PUT(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const saved = await saveTrackingNumbers(await req.json().catch(() => null), actor.id);
  if (!saved) return json({ ok: false, error: "invalid_numbers" }, 422);
  return json({ ok: true, numbers: saved });
}
