import { addNumberToStop } from "@/lib/dnc-add";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";

const STATUS = { invalid_number: 422, reason_has_details: 422, no_key: 503 } as const;

// Put a phone number on do-not-contact by hand (a person asked us to stop and no lead of theirs holds the number).
// Admins only, with an explicit confirm. The number is hashed at once: it is never stored, audited or logged. Adding it
// twice is a no-op with the same answer.
export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (typeof b.number !== "string" || b.confirm !== true) return json({ ok: false, error: "invalid_request" }, 422);
  const out = await addNumberToStop(b.number, actor.id, b.reason);
  if (typeof out === "string") return json({ ok: false, error: out }, STATUS[out]);
  return json({ ok: true, ...out });
}
