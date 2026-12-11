// Small named values for the health checks: heartbeats, alert settings, recent alerts. Postgres in database mode, so
// every server instance sees the same ones; memory with sample data.
import { eq } from "drizzle-orm";
import { db } from "../../db";
import { opsState } from "../../db/schema";
import { usingDatabase } from "../mode";

const g = globalThis as unknown as { __ffcOps?: Map<string, unknown> };
const memory = () => (g.__ffcOps ??= new Map());

export async function opsGet<T>(key: string): Promise<T | null> {
  if (!usingDatabase()) return (memory().get(key) as T) ?? null;
  const [r] = await db().select({ value: opsState.value }).from(opsState).where(eq(opsState.key, key));
  return (r?.value as T) ?? null;
}
export async function opsSet(key: string, value: unknown) {
  if (!usingDatabase()) return void memory().set(key, value);
  await db().insert(opsState).values({ key, value }).onConflictDoUpdate({ target: opsState.key, set: { value, updatedAt: new Date() } });
}

export type Beat = "sweep" | "ops";
/** "I ran." Never stops the job that calls it. */
export async function beat(name: Beat, now = Date.now()) {
  try { await opsSet(`beat:${name}`, now); } catch { console.error(`ops: could not record the ${name} heartbeat`); }
}
export const STALLED_MS = 3 * 60_000;
/** Set on a plan whose crons run once a day: a missing heartbeat then means nothing, so it is never an outage. */
export const dailyCronsOnly = () => process.env.FFC_CRON_DAILY_ONLY === "1";
/** "never" is normal for a job that is not switched on (the sweeper has no database step yet). */
export async function beatState(name: Beat, now = Date.now()): Promise<"ok" | "stalled" | "never"> {
  const at = await opsGet<number>(`beat:${name}`);
  return at === null ? "never" : now - at > STALLED_MS ? "stalled" : "ok";
}
