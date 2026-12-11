import { reportCases } from "@/lib/reports/read";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { calibration } from "@/lib/value/calibration";

// Counts only: no lead ids, names or firm names leave this route.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  if (!(await requireStaff(req))) return unauthorized(req);
  return json({ ok: true, ...calibration(await reportCases()) });
}
