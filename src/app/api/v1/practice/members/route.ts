import { usingDatabase } from "@/lib/mode";
import { firmPeople, inviteFirmUser } from "@/lib/practice/db-invites";
import { databaseFirmUser } from "@/lib/practice/db-portal";
import { invite, members, noPractice, requirePractice } from "@/lib/practice/store";
import { mailFirmInvite } from "@/lib/account-mail";
import { json } from "@/lib/session";
import { store } from "@/lib/store";

const ownerOnly = () => json({ ok: false, error: "owner_only" }, 403);

export async function GET(req: Request) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  return actor.memberRole === "owner" ? json({ ok: true, members: usingDatabase() ? await firmPeople(actor.practiceId) : members(actor.practiceId) }) : ownerOnly();
}

// Invite. The one-time token goes by email; only when none went out is it returned to the owner, once, to pass on.
export async function POST(req: Request) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  if (actor.memberRole !== "owner") return ownerOnly();
  const b = await req.json().catch(() => null);
  const email = typeof b?.email === "string" ? b.email.trim().toLowerCase() : "";
  const name = typeof b?.name === "string" ? b.name.trim().slice(0, 120) : "";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200 || !name || (b.role !== "owner" && b.role !== "staff")) return json({ ok: false, error: "invalid_body" }, 422);
  // Each invite sends an email to an address the owner chose.
  if (!(await store.allow(`practice:invites:${actor.practiceId}`, 20, 3600))) return json({ ok: false, error: "rate_limited" }, 429);
  if (usingDatabase()) {
    const sent = await inviteFirmUser(actor.practiceId, { email, name, role: b.role }, `practice:${actor.memberId}`, { emailOnly: true });
    if (typeof sent === "string") return json({ ok: false, error: sent }, sent === "not_found" ? 404 : 409);
    return sent.emailed ? json({ ok: true, mail: "sent" }, 201) : json({ ok: false, error: "mail_unavailable" }, 503);
  }
  const out = await invite(actor, email, name, b.role);
  if (out === "email_taken") return json({ ok: false, error: "email_taken" }, 409);
  const mail = await mailFirmInvite(email, out);
  return json({ ok: true, mail, ...(mail === "sent" ? {} : { token: out }) }, 201);
}
