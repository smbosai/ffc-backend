import { voidFirm } from "@/lib/practice/store";
import { store } from "@/lib/store";
import { forbidden, requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { parseAttorney } from "@/lib/validate";

export async function GET(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]">) {
  const down = unavailable(); if (down) return down;
  if (!(await requireStaff(req))) return unauthorized(req);
  const a = await store.attorney((await ctx.params).id);
  return a ? json({ ok: true, attorney: a }) : json({ ok: false, error: "not_found" }, 404);
}

export async function PATCH(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  let body: unknown;
  try { body = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  const r = parseAttorney(body, true);
  if (!r.ok) return r.error === "types_required" ? json({ ok: false, error: r.error, message: "Pick at least one type or All types." }, 400) : json({ ok: false, error: r.error }, 422);
  const a = await store.updateAttorney((await ctx.params).id, r.value, actor.id);
  if (a && !a.active) voidFirm(a.id); // ends the firm's sessions and unused invites
  return a ? json({ ok: true, attorney: a }) : json({ ok: false, error: "not_found" }, 404);
}
