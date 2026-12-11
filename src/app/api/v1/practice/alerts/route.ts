import { firmSmsOn } from "@/lib/alerts/notifier";
import { parsePrefs, prefsOf, savePrefs } from "@/lib/alerts/prefs";
import { noPractice, requirePractice } from "@/lib/practice/store";
import { json } from "@/lib/session";
import { store } from "@/lib/store";

// Each member sets their own channels and hours; the member id comes from the session.
export async function GET(req: Request) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  return json({ ok: true, prefs: prefsOf(actor.memberId), smsOn: firmSmsOn() });
}

export async function POST(req: Request) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  const prefs = parsePrefs(await req.json().catch(() => null));
  if (!prefs) return json({ ok: false, error: "invalid_prefs" }, 422);
  savePrefs(actor.memberId, prefs);
  await store.record({ leadId: null, actor: `practice:${actor.memberId}`, action: "alert.prefs", detail: { email: String(prefs.email), sms: String(prefs.sms) } });
  return json({ ok: true, prefs });
}
