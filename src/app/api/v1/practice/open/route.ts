import { db } from "@/db";
import { spendLink } from "@/lib/alerts/links";
import { usingDatabase } from "@/lib/mode";
import { databaseFirmUser, databasePortal } from "@/lib/practice/db-portal";
import { spendLinkDb } from "@/lib/repo/alerts";
import type { Db } from "@/lib/repo/firm";
import { noPractice, practiceStore, requirePractice } from "@/lib/practice/store";
import { json, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// A signed-in member opening the link from an alert. It only says which referral to show; it acknowledges nothing.
export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  const b = await req.json().catch(() => null);
  const token = typeof b?.token === "string" ? b.token.slice(0, 600) : "";
  const referralId = !token ? null : usingDatabase() ? await spendLinkDb(db() as unknown as Db, token, actor.memberId) : spendLink(token, actor.memberId);
  if (!referralId || !(await (usingDatabase() ? databasePortal(actor) : practiceStore(actor)).has(referralId))) return json({ ok: false, error: "link_expired" }, 410);
  await store.record({ leadId: (await store.referral(referralId))?.leadId ?? null, actor: `practice:${actor.memberId}`, action: "alert.link_opened", detail: { referralId } });
  return json({ ok: true, referralId });
}
