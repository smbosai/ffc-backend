import { after } from "next/server";
import { safeLog } from "@/lib/safe-error";

/** A callback for after(): a failure is logged by safeLog() and swallowed, because Next would print the raw error, cause chain and all. */
export const guarded = (event: string, run: () => unknown) => async () => {
  try { await run(); } catch (e) { safeLog(event, e); }
};

/** next/server's after() with that guard. The only file that may import `after` from next/server (tests/no-pii-errors.test.cts checks). */
export function afterSafely(event: string, run: () => unknown) {
  after(guarded(event, run));
}
