import { decide } from "@/lib/practice/onboarding";
import { practicesOn } from "@/lib/practice/store";
import { forbidden, json, requireStaff, unauthorized } from "@/lib/session";

// FFC admin: { approve: boolean, requestedAt, note? } for a firm's coverage request.
export async function POST(req: Request, ctx: RouteContext<"/api/v1/onboarding/[id]">) {
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  const b = await req.json().catch(() => null);
  const why = typeof b?.note === "string" ? b.note.trim().slice(0, 300) : "";
  if (typeof b?.approve !== "boolean" || typeof b?.requestedAt !== "string" || (!b.approve && !why)) return json({ ok: false, error: "invalid_body" }, 422);
  const out = await decide((await ctx.params).id, b.approve, why, actor.id, b.requestedAt);
  return out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, out === "changed" ? 409 : 404);
}
