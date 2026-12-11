// A firm's availability from Postgres: pause, accepted terms, licenses, capacity and hours.
import { withTxDb } from "@/db";
import { firmRepo, type Db } from "../repo/firm";
import { termsRepo } from "../repo/terms";
import type { FirmFacts } from "./router";

export const databaseFacts = (attorneyId: string, now: number, defaultCapacity: number): Promise<FirmFacts> =>
  withTxDb(async (d) => {
    const repo = firmRepo(d as unknown as Db, attorneyId);
    const settings = await repo.settings();
    let licensed = false; // in at least one state; each state is checked again when a lead is sent
    for (const l of await repo.licences()) licensed ||= await repo.licenceOk(l.state, now);
    return {
      receiving: !(await repo.pause(now)),
      terms: (await termsRepo(d as unknown as Db, attorneyId).acceptedVersion(now)) !== null,
      licensed,
      capacity: settings?.capacity ?? defaultCapacity,
      schedule: await repo.schedule(),
    };
  });
