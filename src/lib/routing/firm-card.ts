// What an admin sees about one firm's routing: its schedule, its score and why it is or is not getting leads.
import { licenceOk } from "../licences";
import { BLOCKER_LABEL, blockersOf, firmScore, lastAssignedAt, received, referralsByFirm } from "./router";
import { scheduleChanges, scheduleOf, setSchedule, type Schedule } from "./schedule";
import { store } from "../store";

export async function firmCard(attorneyId: string, now: number = Date.now()) {
  const held = (await referralsByFirm()).get(attorneyId) ?? [];
  const a = await store.attorney(attorneyId);
  const active = a?.active;
  const noLicense = (a?.states ?? []).filter((s) => !licenceOk(attorneyId, s, now));
  const all = noLicense.length > 0 && noLicense.length === a?.states.length;
  return {
    schedule: scheduleOf(attorneyId),
    score: firmScore(held, now),
    month: received(attorneyId, held, now).month,
    skippedBecause: [...(active ? [] : ["Account is off"]), ...blockersOf(attorneyId, held, now).map((b) => BLOCKER_LABEL[b]), ...(all ? [`No license: ${noLicense.join(", ")}`] : [])],
    noLicenseStates: all ? [] : noLicense,
    lastAssignedAt: lastAssignedAt(attorneyId),
  };
}

export async function saveSchedule(attorneyId: string, next: Schedule, actor: string): Promise<void> {
  const changes = scheduleChanges(scheduleOf(attorneyId), next);
  if (!changes) return;
  setSchedule(attorneyId, next);
  await store.record({ leadId: null, actor, action: "firm.schedule_changed", detail: { attorneyId, changes } });
}
