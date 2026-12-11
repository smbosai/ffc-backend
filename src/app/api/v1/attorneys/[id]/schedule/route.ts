import { usingDatabase } from "@/lib/mode";
import { practicesOn } from "@/lib/practice/store";
import { firmCard, saveSchedule, scheduleFor } from "@/lib/routing/firm-card";
import { parseSchedule } from "@/lib/routing/schedule";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

type Ctx = { params: Promise<{ id: string }> };

const missing = async (id: string) => (!practicesOn() && !usingDatabase() ? "not_available" : (await store.attorney(id)) ? null : "not_found");

// FFC admin: score card and schedule of any firm; sets hours, vacation and caps.
export async function GET(req: Request, ctx: Ctx) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const { id } = await ctx.params, error = await missing(id);
  return error ? json({ ok: false, error }, 404) : json({ ok: true, ...(await firmCard(id)) });
}

export async function POST(req: Request, ctx: Ctx) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const { id } = await ctx.params, error = await missing(id);
  if (error) return json({ ok: false, error }, 404);
  const b = await req.json().catch(() => null);
  const next = b && typeof b === "object" ? parseSchedule(b, await scheduleFor(id), true) : "body";
  if (typeof next === "string") return json({ ok: false, error: next }, 422);
  await saveSchedule(id, next, actor.id);
  return json({ ok: true });
}
