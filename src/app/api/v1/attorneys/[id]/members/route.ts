import { usingDatabase } from "@/lib/mode";
import { firmPeople, inviteFirmUser } from "@/lib/practice/db-invites";
import { members, practicesOn } from "@/lib/practice/store";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";

const uuid = /^[0-9a-f-]{36}$/i;

// Admin only: who can sign in for this firm, and whether two-step sign-in is set up.
export async function GET(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]/members">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const { id } = await ctx.params;
  if (usingDatabase()) return json({ ok: true, canInvite: true, members: uuid.test(id) ? await firmPeople(id) : [] });
  return json({ ok: true, members: practicesOn() ? members(id) : [] });
}

// With a database only: invite a person to this firm. Body: { email, name, role: "owner" | "staff" }. The one-time link
// comes back ONLY when it could not be emailed.
export async function POST(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]/members">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const { id } = await ctx.params;
  if (!usingDatabase() || !uuid.test(id)) return json({ ok: false, error: "not_found" }, 404);
  const b = await req.json().catch(() => null);
  const [email, name] = [b?.email, b?.name].map((v) => (typeof v === "string" ? v.trim().slice(0, 160) : ""));
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || (b?.role !== "owner" && b?.role !== "staff")) return json({ ok: false, error: "invalid_body" }, 422);
  const out = await inviteFirmUser(id, { email, name, role: b.role }, actor.id);
  if (typeof out === "string") return json({ ok: false, error: out }, out === "not_found" ? 404 : 409);
  return json({ ok: true, ...out }, 201);
}
