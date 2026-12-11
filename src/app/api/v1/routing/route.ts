import { book } from "@/lib/routing/book";
import { assignStats, autoAssignOn } from "@/lib/routing/router";
import { requireStaff, json, unauthorized, unavailable } from "@/lib/session";

// Staff only: timestamps and routing result per lead (ids and reasons, no contact details).
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  if (!(await requireStaff(req))) return unauthorized(req);
  const records = await book().recent();
  return json({ ok: true, autoAssign: autoAssignOn(), records, stats: assignStats(records) });
}
