import { mailFirmInvite } from "@/lib/account-mail";
import { usingDatabase } from "@/lib/mode";
import { pendingRequests as databasePending, startOnboarding as startInDatabase } from "@/lib/practice/db-onboarding";
import { pendingRequests, startOnboarding } from "@/lib/practice/onboarding";
import { practicesOn } from "@/lib/practice/store";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// FFC admin only: invite a new firm, and see who is still signing up.
const refuse = (actor: { role: string }) => (actor.role !== "admin" ? forbidden() : usingDatabase() || practicesOn() ? null : json({ ok: false, error: "not_available" }, 404));

export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  return refuse(actor) ?? json({ ok: true, firms: await (usingDatabase() ? databasePending() : pendingRequests()) });
}

export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const no = refuse(actor);
  if (no) return no;
  const b = await req.json().catch(() => null);
  const [firm, email, name] = [b?.firm, b?.email, b?.name].map((v) => (typeof v === "string" ? v.trim().slice(0, 160) : ""));
  if (!firm || !name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ ok: false, error: "invalid_body" }, 422);
  if (usingDatabase()) {
    const made = await startInDatabase(firm, email.toLowerCase(), name, actor.id); // it emails the invite itself
    return made === "email_taken" ? json({ ok: false, error: made }, 409) : json({ ok: true, ...made }, 201);
  }
  const out = await startOnboarding(firm, email.toLowerCase(), name, actor.id);
  if (out === "email_taken") return json({ ok: false, error: out }, 409);
  const mail = await mailFirmInvite(email.toLowerCase(), out.token);
  return json({ ok: true, attorneyId: out.attorneyId, mail, ...(mail === "sent" ? {} : { token: out.token }) }, 201);
}
