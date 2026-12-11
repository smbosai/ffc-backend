// What an admin sees about one firm's routing: its schedule, its score and why it is or is not getting leads.
import { licenceOk } from "../licences";
import { usingDatabase } from "../mode";
import { withFirmRepo } from "../repo/firm";
import { BLOCKER_LABEL, blockersOf, firmScore, lastAssignedAt, factsOf, received } from "./router";
import { scheduleChanges, scheduleOf, setSchedule, type Schedule } from "./schedule";
import { store } from "../store";

export async function firmCard(attorneyId: string, now: number = Date.now()) {
  const held = await store.referralHistory(attorneyId);
  const facts = await factsOf(attorneyId, now);
  const a = await store.attorney(attorneyId);
  const active = a?.active;
  const noLicense = [];
  for (const s of a?.states ?? []) if (!(usingDatabase() ? await withFirmRepo(attorneyId, (r) => r.licenceOk(s, now)) : licenceOk(attorneyId, s, now))) noLicense.push(s);
  const all = noLicense.length > 0 && noLicense.length === a?.states.length;
  return {
    schedule: facts.schedule,
    score: firmScore(held, now),
    month: received(attorneyId, held, now, facts.schedule.tz).month,
    skippedBecause: [...(active ? [] : ["Account is off"]), ...blockersOf(attorneyId, held, now, now, facts).map((b) => BLOCKER_LABEL[b]), ...(all ? [`No license: ${noLicense.join(", ")}`] : [])],
    noLicenseStates: all ? [] : noLicense,
    lastAssignedAt: usingDatabase() ? held.filter(({ r }) => r.sentBy === "system:router").map(({ r }) => r.sentAt).sort().at(-1) ?? null : await lastAssignedAt(attorneyId),
  };
}

/** The schedule in force, for editing. */
export const scheduleFor = async (attorneyId: string): Promise<Schedule> => (usingDatabase() ? withFirmRepo(attorneyId, (r) => r.schedule()) : scheduleOf(attorneyId));

export async function saveSchedule(attorneyId: string, next: Schedule, actor: string): Promise<void> {
  if (usingDatabase()) return withFirmRepo(attorneyId, (r) => r.saveSchedule(next, actor)); // audited with it
  const changes = scheduleChanges(scheduleOf(attorneyId), next);
  if (!changes) return;
  setSchedule(attorneyId, next);
  await store.record({ leadId: null, actor, action: "firm.schedule_changed", detail: { attorneyId, changes } });
}
