import { usingDatabase } from "@/lib/mode";
import { practicesOn } from "@/lib/practice/store";
import { parsePause } from "@/lib/receiving";
import { pauseFirm, resumeFirm } from "@/lib/routing/router";
import { forbidden, json, requireStaff, unauthorized } from "@/lib/session";
import { store } from "@/lib/store";

// FFC admin switches any firm. Body: { on: true } or { on: false, reason, note?, resumeOn? }.
export async function POST(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]/receiving">) {
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (!practicesOn() && !usingDatabase()) return json({ ok: false, error: "not_available" }, 404);
  const { id } = await ctx.params;
  if (!(await store.attorney(id))) return json({ ok: false, error: "not_found" }, 404);
  const b = await req.json().catch(() => null);
  if (b?.on === true) { await resumeFirm(id, actor.id); return json({ ok: true }); }
  const pause = b?.on === false ? parsePause(b) : null;
  if (!pause) return json({ ok: false, error: "invalid_body" }, 422);
  return json({ ok: true, released: await pauseFirm(id, { ...pause, by: "ffc" }, actor.id) });
}
