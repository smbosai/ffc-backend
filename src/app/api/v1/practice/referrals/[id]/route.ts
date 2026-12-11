import { usingDatabase } from "@/lib/mode";
import { databaseFirmUser, databasePortal } from "@/lib/practice/db-portal";
import { noPractice, practiceStore, requirePractice } from "@/lib/practice/store";
import { DECLINE_AFTER_ACK, UPDATE_LABEL, type UpdateKind } from "@/lib/messaging/outcomes";
import { MESSAGE_MAX } from "@/lib/messaging/threads";
import { json } from "@/lib/session";
import { store } from "@/lib/store";

const notFound = () => json({ ok: false, error: "not_found" }, 404); // another firm's id and a made-up id look the same

// With a database only reading, acknowledging and declining exist so far.
export async function GET(req: Request, ctx: RouteContext<"/api/v1/practice/referrals/[id]">) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  const mine = usingDatabase() ? databasePortal(actor) : practiceStore(actor);
  const referral = await mine.get((await ctx.params).id);
  return referral ? json({ ok: true, referral }) : notFound();
}

// Body: { action: "acknowledge" | "decline" | "outcome" | "note" | "message", outcome?, date?, reason?, note?, body? }
export async function POST(req: Request, ctx: RouteContext<"/api/v1/practice/referrals/[id]">) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  const b = await req.json().catch(() => null);
  const { id } = await ctx.params;
  if (usingDatabase()) {
    const portal = databasePortal(actor);
    if (!(await portal.has(id))) return notFound();
    if (b?.action !== "acknowledge" && b?.action !== "decline") return json({ ok: false, error: "not_available" }, 404);
    if (b.action === "decline" && actor.memberRole !== "owner") return json({ ok: false, error: "owner_only" }, 403);
    const done = b.action === "acknowledge" ? await portal.acknowledge(id) : await portal.decline(id);
    return done === "ok" ? json({ ok: true }) : done === "not_found" ? notFound() : json({ ok: false, error: done }, 409);
  }
  const mine = practiceStore(actor);
  if (!(await mine.has(id))) return notFound(); // checked first, so errors below reveal nothing about other firms
  let out: string;
  if (b?.action === "acknowledge") out = await mine.acknowledge(id);
  else if (b?.action === "decline") {
    if (actor.memberRole !== "owner") return json({ ok: false, error: "owner_only" }, 403);
    out = await mine.decline(id);
  } else if (b?.action === "outcome" && typeof b.outcome === "string" && Object.hasOwn(UPDATE_LABEL, b.outcome)) out = await mine.outcome(id, b.outcome as UpdateKind, typeof b.date === "string" ? b.date : "", typeof b.reason === "string" ? b.reason : "");
  else if (b?.action === "message" && typeof b.body === "string" && b.body.trim()) {
    if (!(await store.allow(`msg:${actor.memberId}`, 20, 600))) return json({ ok: false, error: "rate_limited" }, 429);
    out = await mine.message(id, b.body.trim().slice(0, MESSAGE_MAX));
  }
  else if (b?.action === "note" && typeof b.note === "string" && b.note.trim()) out = await mine.note(id, b.note.trim().slice(0, 2000));
  else return json({ ok: false, error: "invalid_action" }, 422);
  if (out === "not_found") return notFound();
  if (out === "already_acknowledged") return json({ ok: false, error: out, message: DECLINE_AFTER_ACK }, 409);
  return out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, out === "has_contact" ? 422 : 409);
}
