import { invite, members, noPractice, requirePractice } from "@/lib/practice/store";
import { json } from "@/lib/session";

const ownerOnly = () => json({ ok: false, error: "owner_only" }, 403);

export async function GET(req: Request) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  return actor.memberRole === "owner" ? json({ ok: true, members: members(actor.practiceId) }) : ownerOnly();
}

// Invite. Sample mode sends no email: the one-time token is returned to the owner, once.
export async function POST(req: Request) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  if (actor.memberRole !== "owner") return ownerOnly();
  const b = await req.json().catch(() => null);
  const email = typeof b?.email === "string" ? b.email.trim().toLowerCase() : "";
  const name = typeof b?.name === "string" ? b.name.trim().slice(0, 120) : "";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200 || !name || (b.role !== "owner" && b.role !== "staff")) return json({ ok: false, error: "invalid_body" }, 422);
  const out = await invite(actor, email, name, b.role);
  return out === "email_taken" ? json({ ok: false, error: "email_taken" }, 409) : json({ ok: true, token: out }, 201);
}
