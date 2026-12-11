// What staff must act on: a firm still holds a live lead in a state where its license no longer counts (revoked or past
// its re-verify date), and licenses coming up for a new check. A suspension or disbarment also takes UNSIGNED leads back
// (pullBack); signed cases, and everything after a lapse or an expiry, stay with the firm for staff. No personal details.
import { allLicences, licenceState, REVOKE_REASONS, type Licence } from "./licences";
import { reassignUnlicensed } from "./routing/router";
import { isLiveReferral, store } from "./store";
import type { Lead, Referral } from "./types";

// Signed with this firm; a lead marked Signed with no firm named as the signer counts too.
const signedWith = (lead: Lead, r: Referral, all: Referral[]) => r.outcome === "signed" || (lead.status === "signed" && !all.some((x) => x.outcome === "signed"));

/** After a suspension or disbarment. The license must already be revoked, so nothing comes back to this firm. */
export async function pullBack(attorneyId: string, state: string, firm: string, actor: string) {
  let withdrawn = 0, rerouted = 0;
  for (const lead of await store.list({})) {
    if (lead.state !== state) continue;
    const all = await store.referrals(lead.id);
    for (const r of all) {
      if (r.attorneyId !== attorneyId || !isLiveReferral(r) || signedWith(lead, r, all)) continue;
      const out = await reassignUnlicensed(r, actor);
      if (!out) continue;
      withdrawn++;
      if (out === "rerouted") rerouted++;
      await store.addNote(lead.id, "system", `URGENT: taken back from ${firm}: its ${state} license was suspended or revoked. Check what the person needs to be told.`);
    }
  }
  return { withdrawn, rerouted };
}

const g = globalThis as unknown as { __ffcLicenceHandled?: Set<string> };
const handled = () => (g.__ffcLicenceHandled ??= new Set());
// A later revocation or expiry of the same license is a new task.
const key = (referralId: string, l: Licence) => `${referralId}|${l.revoked?.at ?? l.reverifyBy}`;

export async function licenceTasks(now = Date.now()) {
  const bad = new Map(allLicences().filter((l) => ["revoked", "expired"].includes(licenceState(l, now))).map((l) => [`${l.attorneyId}:${l.state}`, l]));
  const out: { referralId: string; leadId: string; attorneyId: string; firm: string; state: string; why: string; signed: boolean }[] = [];
  if (!bad.size) return out;
  for (const lead of await store.list({}))
    for (const r of await store.referrals(lead.id).then((all) => all.map((x) => ({ ...x, signed: signedWith(lead, x, all) })))) {
      const l = bad.get(`${r.attorneyId}:${lead.state}`);
      if (l && isLiveReferral(r) && !handled().has(key(r.id, l)))
        out.push({ referralId: r.id, leadId: lead.id, attorneyId: r.attorneyId, firm: r.firm, state: lead.state, why: l.revoked ? REVOKE_REASONS[l.revoked.reason] : "Re-verify date passed", signed: r.signed });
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
