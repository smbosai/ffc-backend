import { members, noPractice, practiceStore, requirePractice } from "@/lib/practice/store";
import { pauseOf } from "@/lib/receiving";
import { store } from "@/lib/store";
import { json } from "@/lib/session";

// Takes no filters or ids: the firm comes from the session.
export async function GET(req: Request) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  const firm = (await store.attorney(actor.practiceId))?.firm ?? "";
  const name = members(actor.practiceId).find((m) => m.id === actor.memberId)?.name ?? "";
  const pause = pauseOf(actor.practiceId); // the firm sees who and when, not FFC's internal reason or note
  return json({ ok: true, role: actor.memberRole, firm, name, receiving: !pause, pausedBy: pause?.by ?? "", resumeOn: pause?.resumeOn ?? "", referrals: await practiceStore(actor).list() });
}
