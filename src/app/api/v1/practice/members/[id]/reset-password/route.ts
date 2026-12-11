import { usingDatabase } from "@/lib/mode";
import { databaseFirmUser } from "@/lib/practice/db-portal";
import { resetFirmPassword } from "@/lib/practice/db-team";
import { noPractice, requirePractice } from "@/lib/practice/store";
import { json } from "@/lib/session";
import { store } from "@/lib/store";

// An owner emails one of their own team a reset link. With a database only; there is no self-service "forgot password".
export async function POST(req: Request, ctx: RouteContext<"/api/v1/practice/members/[id]/reset-password">) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  if (!usingDatabase()) return json({ ok: false, error: "not_found" }, 404);
  if (actor.memberRole !== "owner") return json({ ok: false, error: "owner_only" }, 403);
  if (!(await store.allow(`practice:resets:${actor.practiceId}`, 10, 3600))) return json({ ok: false, error: "rate_limited" }, 429);
  const out = await resetFirmPassword(actor.practiceId, (await ctx.params).id, { actor: `practice:${actor.memberId}`, ffc: false });
  if (out === "sent") return json({ ok: true });
  return json({ ok: false, error: out === "off" || out === "failed" ? "mail_unavailable" : out }, out === "not_found" ? 404 : out === "owner" || out === "unverified" ? 409 : 503);
}
