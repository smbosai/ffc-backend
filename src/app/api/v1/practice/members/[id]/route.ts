import { usingDatabase } from "@/lib/mode";
import { databaseFirmUser } from "@/lib/practice/db-portal";
import { setFirmMemberActive } from "@/lib/practice/db-team";
import { noPractice, requirePractice, setMemberActive } from "@/lib/practice/store";
import { json } from "@/lib/session";

export async function PATCH(req: Request, ctx: RouteContext<"/api/v1/practice/members/[id]">) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  if (actor.memberRole !== "owner") return json({ ok: false, error: "owner_only" }, 403);
  const b = await req.json().catch(() => null);
  if (typeof b?.active !== "boolean") return json({ ok: false, error: "invalid_body" }, 422);
  const { id } = await ctx.params;
  const out = await (usingDatabase() ? setFirmMemberActive : setMemberActive)(actor, id, b.active);
  if (out === "not_found") return json({ ok: false, error: "not_found" }, 404);
  return out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, 409);
}
