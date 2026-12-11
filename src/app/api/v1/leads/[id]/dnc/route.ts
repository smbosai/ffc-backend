import { after } from "next/server";
import { autoAssignOn, reprocess } from "@/lib/routing/router";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// Lift a stop because the same person has since sent a new request with consent. The only reason there is.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (b.reason !== "new_consent" || b.confirm !== true) return json({ ok: false, error: "invalid_request" }, 422);
  const id = (await params).id;
  if (!(await store.clearStop(id, actor.id))) return json({ ok: false, error: "not_a_new_request" }, 409);
  if (autoAssignOn()) after(() => reprocess(id));
  return json({ ok: true });
}
