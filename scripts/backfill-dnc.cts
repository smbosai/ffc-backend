// One-off, after the do_not_contact migration (docs/DEPLOY.md). Needs FFC_LEADS_DATABASE_URL and the SAME
// FFC_IP_HASH_SALT as the app. Prints counts only. Safe to run again.
//   node --env-file=<temp env file> node_modules/tsx/dist/cli.mjs scripts/backfill-dnc.cts
import { withTxDb } from "../src/db";
import { backfillDnc } from "../src/lib/repo/do-not-contact";

withTxDb((d) => d.transaction((tx) => backfillDnc(tx))).then(
  (r) => console.log(`do_not_contact backfill: ${r.stopped} numbers stand as stopped, ${r.added} added, ${r.unreadable} events with no number`),
  (e: unknown) => { console.error(`do_not_contact backfill failed, nothing written: ${e instanceof Error ? e.message : "unknown error"}`); process.exit(1); },
);
