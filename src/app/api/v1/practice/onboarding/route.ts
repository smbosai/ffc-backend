import { usingDatabase } from "@/lib/mode";
import { ownOnboarding, ownerStep as stepInDatabase } from "@/lib/practice/db-onboarding";
import { databaseFirmUser } from "@/lib/practice/db-portal";
import { onboardingOf, ownerStep, status } from "@/lib/practice/onboarding";
import { noPractice, requirePractice } from "@/lib/practice/store";
import { json, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// The new firm's owner: where sign-up stands, and one step at a time.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  if (actor.memberRole !== "owner") return json({ ok: false, error: "owner_only" }, 403);
  if (usingDatabase()) return json({ ok: true, ...((await ownOnboarding(actor.practiceId)) ?? { onboarding: null }) });
  const o = onboardingOf(actor.practiceId);
  if (!o) return json({ ok: true, onboarding: null });
  const a = await store.attorney(actor.practiceId);
  return json({ ok: true, onboarding: status(o), profile: { firm: a?.firm ?? "", contactName: a?.contactName ?? "", phone: a?.phone ?? "", email: a?.email ?? "" } });
}

export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  if (actor.memberRole !== "owner") return json({ ok: false, error: "owner_only" }, 403);
  const b = await req.json().catch(() => null);
  const out = await (usingDatabase() ? stepInDatabase : ownerStep)(actor, b ?? {});
  return out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, out === "invalid" ? 422 : out === "not_found" ? 404 : 409);
}
