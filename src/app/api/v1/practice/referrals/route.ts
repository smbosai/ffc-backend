import { noPractice, practiceStore, requirePractice } from "@/lib/practice/store";
import { json } from "@/lib/session";

// Takes no filters or ids: the firm comes from the session.
export async function GET(req: Request) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  return json({ ok: true, role: actor.memberRole, referrals: await practiceStore(actor).list() });
}
