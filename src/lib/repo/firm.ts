// One firm's licenses, settings and sign-up state in Postgres. TENANT ISOLATION: everything here is reached through
// firmRepo(db, attorneyId), and every statement filters on that id. The rules are the sample-data ones (../licences).
// Writes that need more than one statement run in a transaction that locks the firm row first, the same lock sending a
// lead will take, so a revocation and a send cannot pass each other. The app must use withFirmRepo(): the plain HTTP
// db() has no transactions and its writes would throw. Nothing in the app calls this yet.
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { withTxDb } from "../../db";
import * as schema from "../../db/schema";
import { licenceState, REVOKE_REASONS, severity, type Licence, type RevokeReason } from "../licences";
import { resumeDue, type Pause } from "../receiving";
import { DEFAULT_SCHEDULE, scheduleChanges, type Schedule } from "../routing/schedule";
import type { AuditAction } from "../types";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
const { attorneys, auditEvents, firmLicenses, firmOnboarding, firmSettings } = schema;
export type OnboardingRow = typeof firmOnboarding.$inferSelect;

const toLicence = (r: typeof firmLicenses.$inferSelect): Licence => ({
  state: r.state, holder: r.holder, number: r.number, verifiedOn: r.verifiedOn, via: r.via, by: r.verifiedBy, reverifyBy: r.reverifyBy ?? "",
  ...(r.revokedAt ? { revoked: { reason: r.revokedReason as RevokeReason, note: r.revokedNote, by: r.revokedBy, at: r.revokedAt.toISOString() } } : {}),
});

export function firmRepo(db: Db, attorneyId: string) {
  const mine = eq(firmLicenses.attorneyId, attorneyId);
  const audit = (tx: Db, actor: string, action: AuditAction, detail: Record<string, string>) =>
    tx.insert(auditEvents).values({ leadId: null, actor, action, detail: { ...detail, attorneyId } });
  /** The change and its audit row, or neither. */
  const locked = <T>(run: (tx: Db) => Promise<T>) =>
    db.transaction(async (tx) => {
      const [firm] = await tx.select({ id: attorneys.id }).from(attorneys).where(eq(attorneys.id, attorneyId)).for("update");
      if (!firm) throw new Error("no_firm");
      return run(tx as unknown as Db);
    });
  const licences = async () => (await db.select().from(firmLicenses).where(mine).orderBy(firmLicenses.state)).map(toLicence);
  const settings = async () => (await db.select().from(firmSettings).where(eq(firmSettings.attorneyId, attorneyId)))[0];
  const set = (tx: Db, v: Partial<typeof firmSettings.$inferInsert>) =>
    tx.insert(firmSettings).values({ attorneyId, ...v }).onConflictDoUpdate({ target: firmSettings.attorneyId, set: v });

  return {
    licences,
    async licenceOk(state: string, now = Date.now()) {
      const [r] = await db.select().from(firmLicenses).where(and(mine, eq(firmLicenses.state, state)));
      return ["ok", "due"].includes(licenceState(r && toLicence(r), now));
    },
    /** A new check replaces the row, so it also restores a revoked state. */
    saveLicence: (l: Licence) =>
      locked(async (tx) => {
        const row = { holder: l.holder, number: l.number, verifiedOn: l.verifiedOn, via: l.via, verifiedBy: l.by, reverifyBy: l.reverifyBy || null, revokedReason: null, revokedNote: "", revokedBy: "", revokedAt: null };
        await tx.insert(firmLicenses).values({ attorneyId, state: l.state, ...row }).onConflictDoUpdate({ target: [firmLicenses.attorneyId, firmLicenses.state], set: row });
        await audit(tx, l.by, "license.verified", { state: l.state, verifiedOn: l.verifiedOn });
      }),
    /** False if there is nothing to revoke. A revocation can be made more serious, never less. */
    revokeLicence: (state: string, reason: RevokeReason, note: string, by: string) =>
      locked(async (tx) => {
        const milder = (Object.keys(REVOKE_REASONS) as RevokeReason[]).filter((r) => severity(r) < severity(reason));
        const lower = milder.length ? inArray(firmLicenses.revokedReason, milder) : undefined;
        const done = await tx.update(firmLicenses).set({ revokedReason: reason, revokedNote: note.trim().slice(0, 300), revokedBy: by, revokedAt: new Date() })
          .where(and(mine, eq(firmLicenses.state, state), or(isNull(firmLicenses.revokedAt), lower))).returning({ state: firmLicenses.state });
        if (done.length) await audit(tx, by, "license.revoked", { state, reason });
        return done.length > 0;
      }),

    /** The pause in force, or null, as pauseOf() reads it. */
    async pause(now = Date.now()): Promise<Pause | null> {
      const p = (await settings())?.pause;
      return p && !resumeDue(p, now) ? p : null;
    },
    setPause: (pause: Pause, actor: string) =>
      locked(async (tx) => {
        await set(tx, { pause });
        await audit(tx, actor, "firm.paused", { by: pause.by, reason: pause.reason, resumeOn: pause.resumeOn });
      }),
    resume: (actor: string, why = "switched_on") =>
      locked(async (tx) => {
        const [r] = await tx.select().from(firmSettings).where(eq(firmSettings.attorneyId, attorneyId));
        if (!r?.pause) return;
        await set(tx, { pause: null });
        await audit(tx, actor, "firm.resumed", { why });
      }),
    schedule: async (): Promise<Schedule> => (await settings())?.schedule ?? DEFAULT_SCHEDULE,
    saveSchedule: (next: Schedule, actor: string) =>
      locked(async (tx) => {
        const [r] = await tx.select().from(firmSettings).where(eq(firmSettings.attorneyId, attorneyId));
        const changes = scheduleChanges(r?.schedule ?? DEFAULT_SCHEDULE, next);
        if (!changes) return;
        await set(tx, { schedule: next });
        await audit(tx, actor, "firm.schedule_changed", { changes });
      }),

    onboarding: async (): Promise<OnboardingRow | null> => (await db.select().from(firmOnboarding).where(eq(firmOnboarding.attorneyId, attorneyId)))[0] ?? null,
    saveOnboarding: (v: Partial<Omit<OnboardingRow, "attorneyId">>) =>
      db.insert(firmOnboarding).values({ attorneyId, ...v }).onConflictDoUpdate({ target: firmOnboarding.attorneyId, set: { ...v, attorneyId } }),
  };
}

/** What app code calls: the repository on a pooled connection, which can lock and roll back. */
export const withFirmRepo = <T>(attorneyId: string, run: (repo: ReturnType<typeof firmRepo>) => Promise<T>) =>
  withTxDb((d) => run(firmRepo(d as unknown as Db, attorneyId)));
