import { db } from "@/db";
import { firmSmsOn } from "@/lib/alerts/notifier";
import { usingDatabase } from "@/lib/mode";
import { databaseFirmUser } from "@/lib/practice/db-portal";
import { alertPrefs } from "@/lib/repo/alerts";
import type { Db } from "@/lib/repo/firm";
import { parsePrefs, prefsOf, savePrefs } from "@/lib/alerts/prefs";
import { noPractice, requirePractice } from "@/lib/practice/store";
import { json } from "@/lib/session";
import { store } from "@/lib/store";

// Each member sets their own channels and hours; the member id comes from the session.
export async function GET(req: Request) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  const prefs = usingDatabase() ? await alertPrefs(db() as unknown as Db, actor.practiceId).of(actor.memberId) : prefsOf(actor.memberId);
  return json({ ok: true, prefs, smsOn: firmSmsOn() });
}

export async function POST(req: Request) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  const prefs = parsePrefs(await req.json().catch(() => null));
  if (!prefs) return json({ ok: false, error: "invalid_prefs" }, 422);
  if (usingDatabase()) await alertPrefs(db() as unknown as Db, actor.practiceId).save(actor.memberId, prefs);
  else savePrefs(actor.memberId, prefs);
  await store.record({ leadId: null, actor: `practice:${actor.memberId}`, action: "alert.prefs", detail: { email: String(prefs.email), sms: String(prefs.sms) } });
  return json({ ok: true, prefs });
}
