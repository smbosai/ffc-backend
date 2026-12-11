import { usingDatabase } from "@/lib/mode";
import { reportCases } from "@/lib/reports/read";
import { speedReport } from "@/lib/reports/speed";
import { autoAssignOn } from "@/lib/routing/router";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Admin only. Counts, times and lead ids: no claimant details. ?days=7|30|90
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (usingDatabase()) return json({ ok: false, error: "not_available" }, 404); // acknowledgements are in memory until the database step
  const asked = Number(new URL(req.url).searchParams.get("days"));
  const days = [7, 30, 90].includes(asked) ? asked : 30;
  const report = speedReport(await reportCases(new Date(Date.now() - days * 86_400_000).toISOString()), days);
  return json({ ok: true, days, autoAssign: autoAssignOn(), ...report, missed: report.missed.slice(0, 100), missedTotal: report.missed.length });
}
