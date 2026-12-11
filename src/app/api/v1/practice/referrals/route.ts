import { termsOk, upcomingTerms } from "@/lib/billing/terms";
import { usingDatabase } from "@/lib/mode";
import { databaseFirmUser, databasePortal } from "@/lib/practice/db-portal";
import { members, noPractice, practiceStore, requirePractice } from "@/lib/practice/store";
import { pauseOf } from "@/lib/receiving";
import { store } from "@/lib/store";
import { json } from "@/lib/session";

// Takes no filters or ids: the firm comes from the session.
export async function GET(req: Request) {
  if (usingDatabase()) {
    const user = await databaseFirmUser(req);
    return user ? json({ ok: true, ...(await databasePortal(user).home()) }) : noPractice();
  }
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  const record = await store.attorney(actor.practiceId);
  const firm = record?.firm ?? "";
  const coverage = { states: record?.states ?? [], accidentTypes: record?.accidentTypes ?? [], languages: record?.languages ?? [] }; // read only: FFC changes it
  const name = members(actor.practiceId).find((m) => m.id === actor.memberId)?.name ?? "";
  const pause = pauseOf(actor.practiceId); // the firm sees who and when, not FFC's internal reason or note
  return json({ ok: true, role: actor.memberRole, firm, name, coverage, termsNeeded: !termsOk(actor.practiceId), termsDue: actor.memberRole === "owner" ? upcomingTerms(actor.practiceId) : null, receiving: !pause, pausedBy: pause?.by ?? "", resumeOn: pause?.resumeOn ?? "", referrals: await practiceStore(actor).list() });
}
