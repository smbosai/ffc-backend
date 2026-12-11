import { gapCsv, gapReport } from "@/lib/routing/gaps";
import { usingDatabase } from "@/lib/mode";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Admin only. The report plus the same thing as CSV text for the export button. No claimant details in either.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (usingDatabase()) return json({ ok: false, error: "not_available" }, 404); // sample mode until routing is in the database
  const report = await gapReport();
  return json({ ok: true, ...report, csv: gapCsv(report.groups) });
}
