import { members, noPractice, practiceStore, requirePractice } from "@/lib/practice/store";
import { store } from "@/lib/store";
import { json } from "@/lib/session";

// Takes no filters or ids: the firm comes from the session.
export async function GET(req: Request) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  const firm = (await store.attorney(actor.practiceId))?.firm ?? "";
  const name = members(actor.practiceId).find((m) => m.id === actor.memberId)?.name ?? "";
  return json({ ok: true, role: actor.memberRole, firm, name, referrals: await practiceStore(actor).list() });
}
