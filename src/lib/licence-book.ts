// Where license records live: the database when there is one, else the sample store. The admin screens, the follow-up
// tasks and the take-back all read through here, so they never disagree with what refer() checks.
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { auditEvents, firmLicenses } from "@/db/schema";
import { allLicences, licencesOf, revokeLicence, type Licence, type RevokeReason } from "./licences";
import { usingDatabase } from "./mode";
import { recordLicences } from "./practice/onboarding";
import { toLicence, withFirmRepo } from "./repo/firm";
import { store } from "./store";

export async function licencesFor(attorneyId: string): Promise<Licence[]> {
  return usingDatabase() ? withFirmRepo(attorneyId, (r) => r.licences()) : licencesOf(attorneyId);
}

/** Every firm's records: FFC staff only. */
export async function everyLicence(): Promise<(Licence & { attorneyId: string })[]> {
  if (!usingDatabase()) return allLicences();
  return (await db().select().from(firmLicenses)).map((r) => ({ attorneyId: r.attorneyId, ...toLicence(r) }));
}

export async function recordLicence(attorneyId: string, l: Licence, staffId: string) {
  if (usingDatabase()) await withFirmRepo(attorneyId, (r) => r.saveLicence(l)); // audited in the same transaction
  else await recordLicences(attorneyId, [l], staffId);
}

/** False if there is nothing to revoke. New sends stop the moment this returns. */
export async function revoke(attorneyId: string, state: string, reason: RevokeReason, note: string, staffId: string) {
  if (usingDatabase()) return withFirmRepo(attorneyId, (r) => r.revokeLicence(state, reason, note, staffId));
  if (!revokeLicence(attorneyId, state, reason, note, staffId)) return false;
  await store.record({ leadId: null, actor: staffId, action: "license.revoked", detail: { attorneyId, state, reason } });
  return true;
}

// "Handled" license tasks. A later revocation or expiry of the same license is a new task (the key changes).
const g = globalThis as unknown as { __ffcLicenceHandled?: Set<string> };
const memory = () => (g.__ffcLicenceHandled ??= new Set());

export async function handledTasks(): Promise<Set<string>> {
  if (!usingDatabase()) return memory();
  const rows = await db().select({ detail: auditEvents.detail }).from(auditEvents).where(and(eq(auditEvents.action, "license.task_closed")));
  return new Set(rows.map((r) => (r.detail as Record<string, string>).key));
}

export async function markHandled(task: { leadId: string; attorneyId: string; state: string }, key: string, staffId: string) {
  memory().add(key);
  await store.record({ leadId: task.leadId, actor: staffId, action: "license.task_closed", detail: { attorneyId: task.attorneyId, state: task.state, key } });
}
