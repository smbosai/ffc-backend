import { spendLink } from "@/lib/alerts/links";
import { noPractice, practiceStore, requirePractice } from "@/lib/practice/store";
import { json, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// A signed-in member opening the link from an alert. It only says which referral to show; it acknowledges nothing.
export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  const b = await req.json().catch(() => null);
  const referralId = typeof b?.token === "string" ? spendLink(b.token.slice(0, 600), actor.memberId) : null;
  if (!referralId || !(await practiceStore(actor).has(referralId))) return json({ ok: false, error: "link_expired" }, 410);
  await store.record({ leadId: (await store.referral(referralId))?.leadId ?? null, actor: `practice:${actor.memberId}`, action: "alert.link_opened", detail: { referralId } });
  return json({ ok: true, referralId });
}
