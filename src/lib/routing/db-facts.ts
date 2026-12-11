// A firm's availability from Postgres: pause, accepted terms, licenses, capacity and hours.
import { withTxDb } from "@/db";
import { firmRepo, type Db } from "../repo/firm";
import { termsRepo } from "../repo/terms";
import type { FirmFacts } from "./router";

export const databaseFacts = (attorneyId: string, now: number, defaultCapacity: number): Promise<FirmFacts> =>
  withTxDb(async (d) => {
    const repo = firmRepo(d as unknown as Db, attorneyId);
    const day = new Date(now).toISOString().slice(0, 10);
    const [settings, licences] = [await repo.settings(), await repo.licences()];
    return {
      receiving: !(await repo.pause(now)),
      terms: (await termsRepo(d as unknown as Db, attorneyId).acceptedVersion(now)) !== null,
      licensed: licences.some((l) => !l.revoked && l.reverifyBy >= day),
      capacity: settings?.capacity ?? defaultCapacity,
      schedule: await repo.schedule(),
    };
  });
