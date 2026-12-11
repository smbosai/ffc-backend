import { usingDatabase } from "@/lib/mode";
import { databaseFirmUser } from "@/lib/practice/db-portal";
import { noPractice, requirePractice } from "@/lib/practice/store";
import { saveSchedule, scheduleFor } from "@/lib/routing/firm-card";
import { parseSchedule } from "@/lib/routing/schedule";
import { json } from "@/lib/session";

// An owner reads and edits THEIR OWN firm's hours and vacation (the id comes from the session). Caps are FFC's.
export async function GET(req: Request) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  if (actor.memberRole !== "owner") return json({ ok: false, error: "owner_only" }, 403);
  return json({ ok: true, schedule: await scheduleFor(actor.practiceId) });
}

export async function POST(req: Request) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  if (actor.memberRole !== "owner") return json({ ok: false, error: "owner_only" }, 403);
  const b = await req.json().catch(() => null);
  const next = b && typeof b === "object" ? parseSchedule(b, await scheduleFor(actor.practiceId), false) : "body";
  if (typeof next === "string") return json({ ok: false, error: next }, 422);
  await saveSchedule(actor.practiceId, next, `practice:${actor.memberId}`);
  return json({ ok: true });
}
