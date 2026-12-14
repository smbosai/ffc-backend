import { safeLog } from "@/lib/safe-error";

// Next calls this for every unhandled error in a route handler, server action or page, besides printing the error itself.
// The printing is why the db layer throws only scrubbed errors; this is the one line WE write: label, code, route.
export async function onRequestError(err: unknown, _request: unknown, context: { routePath?: string; routeType?: string }) {
  safeLog("request_error", err, { route: context?.routePath, type: context?.routeType });
}
