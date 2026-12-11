import { db } from "@/db";
import { usingDatabase } from "@/lib/mode";
import { databaseFirmUser } from "@/lib/practice/db-portal";
import { noPractice, requirePractice } from "@/lib/practice/store";
import { firmRepo, type Db } from "@/lib/repo/firm";
import { parsePause, pauseOf } from "@/lib/receiving";
import { pauseFirm, resumeFirm } from "@/lib/routing/router";
import { json } from "@/lib/session";

// An owner pauses or resumes THEIR OWN firm (the id comes from the session). An FFC pause cannot be overridden.
export async function POST(req: Request) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  if (actor.memberRole !== "owner") return json({ ok: false, error: "owner_only" }, 403);
  const b = await req.json().catch(() => null);
  const current = usingDatabase() ? await firmRepo(db() as unknown as Db, actor.practiceId).pause() : pauseOf(actor.practiceId);
  if (current?.by === "ffc") return json({ ok: false, error: "paused_by_ffc" }, 403);
  if (b?.on === true) { await resumeFirm(actor.practiceId, `practice:${actor.memberId}`); return json({ ok: true }); }
  const pause = b?.on === false ? parsePause(b) : null;
  if (!pause) return json({ ok: false, error: "invalid_body" }, 422);
  return json({ ok: true, released: await pauseFirm(actor.practiceId, { ...pause, by: "firm" }, `practice:${actor.memberId}`) });
}
