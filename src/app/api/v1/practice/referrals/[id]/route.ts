import { noPractice, practiceStore, requirePractice } from "@/lib/practice/store";
import { json } from "@/lib/session";

const notFound = () => json({ ok: false, error: "not_found" }, 404); // another firm's id and a made-up id look the same

export async function GET(req: Request, ctx: RouteContext<"/api/v1/practice/referrals/[id]">) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  const referral = await practiceStore(actor).get((await ctx.params).id);
  return referral ? json({ ok: true, referral }) : notFound();
}

// Body: { action: "acknowledge" | "decline" | "outcome" | "note", outcome?, note? }
export async function POST(req: Request, ctx: RouteContext<"/api/v1/practice/referrals/[id]">) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  const b = await req.json().catch(() => null);
  const mine = practiceStore(actor);
  const { id } = await ctx.params;
  if (!(await mine.get(id))) return notFound(); // checked first, so errors below reveal nothing about other firms
  let out: string;
  if (b?.action === "acknowledge") out = await mine.acknowledge(id);
  else if (b?.action === "decline") {
    if (actor.memberRole !== "owner") return json({ ok: false, error: "owner_only" }, 403);
    out = await mine.decline(id);
  } else if (b?.action === "outcome" && ["accepted", "signed", "no_response"].includes(b.outcome)) out = await mine.outcome(id, b.outcome);
  else if (b?.action === "note" && typeof b.note === "string" && b.note.trim()) out = await mine.note(id, b.note.trim().slice(0, 2000));
  else return json({ ok: false, error: "invalid_action" }, 422);
  if (out === "not_found") return notFound();
  return out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, 409);
}
