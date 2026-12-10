import { billingOn } from "@/lib/billing/terms";
import { noPractice, practiceBilling, requirePractice } from "@/lib/practice/store";
import { clientMeta, json } from "@/lib/session";

// Owners only: their own firm's terms and charges (the firm id comes from the session).
const refuse = (actor: { memberRole: string }) => (actor.memberRole !== "owner" ? json({ ok: false, error: "owner_only" }, 403) : billingOn() ? null : json({ ok: false, error: "not_available" }, 404));

export async function GET(req: Request) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  return refuse(actor) ?? json({ ok: true, ...practiceBilling(actor).view() });
}

// Body: { version, hash }
export async function POST(req: Request) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  const no = refuse(actor);
  if (no) return no;
  const b = await req.json().catch(() => null);
  if (!Number.isInteger(b?.version) || typeof b?.hash !== "string") return json({ ok: false, error: "invalid_body" }, 422);
  const { ip, userAgent } = clientMeta(req, false);
  const out = await practiceBilling(actor).accept(b.version, b.hash, { ip, userAgent });
  if (out === "not_found") return json({ ok: false, error: out }, 404);
  return out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, 409);
}
