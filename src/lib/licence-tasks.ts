// What staff must act on: a firm still holds a live lead in a state where its license no longer counts (revoked or past
// its re-verify date), and licenses coming up for a new check. Nothing is withdrawn automatically. No personal details.
import { allLicences, licenceState, REVOKE_REASONS, type Licence } from "./licences";
import { isLiveReferral, store } from "./store";

const g = globalThis as unknown as { __ffcLicenceHandled?: Set<string> };
const handled = () => (g.__ffcLicenceHandled ??= new Set());
// A later revocation or expiry of the same license is a new task.
const key = (referralId: string, l: Licence) => `${referralId}|${l.revoked?.at ?? l.reverifyBy}`;

export async function licenceTasks(now = Date.now()) {
  const bad = new Map(allLicences().filter((l) => ["revoked", "expired"].includes(licenceState(l, now))).map((l) => [`${l.attorneyId}:${l.state}`, l]));
  const out: { referralId: string; leadId: string; attorneyId: string; firm: string; state: string; why: string }[] = [];
  if (!bad.size) return out;
  for (const lead of await store.list({}))
    for (const r of await store.referrals(lead.id)) {
      const l = bad.get(`${r.attorneyId}:${lead.state}`);
      if (l && isLiveReferral(r) && !handled().has(key(r.id, l)))
        out.push({ referralId: r.id, leadId: lead.id, attorneyId: r.attorneyId, firm: r.firm, state: lead.state, why: l.revoked ? REVOKE_REASONS[l.revoked.reason] : "Re-verify date passed" });
    }
  return out;
}

/** Staff dealt with it (for example the firm keeps the case through another licensed lawyer). */
export async function closeLicenceTask(referralId: string, staffId: string) {
  const t = (await licenceTasks()).find((x) => x.referralId === referralId);
  if (!t) return false;
  handled().add(key(referralId, allLicences().find((l) => l.attorneyId === t.attorneyId && l.state === t.state)!));
  await store.record({ leadId: t.leadId, actor: staffId, action: "license.task_closed", detail: { attorneyId: t.attorneyId, state: t.state } });
  return true;
}

export async function licencesDue(now = Date.now()) {
  const firms = new Map((await store.attorneys()).map((a) => [a.id, a]));
  return allLicences().filter((l) => ["due", "expired"].includes(licenceState(l, now)) && firms.get(l.attorneyId)?.states.includes(l.state))
    .map((l) => ({ attorneyId: l.attorneyId, firm: firms.get(l.attorneyId)!.firm, state: l.state, reverifyBy: l.reverifyBy!, expired: licenceState(l, now) === "expired" }))
    .sort((a, b) => a.reverifyBy.localeCompare(b.reverifyBy));
}
