import { firmInvoices } from "@/lib/billing/db-invoices";
import { billingOn } from "@/lib/billing/terms";
import { usingDatabase } from "@/lib/mode";
import { databaseFirmUser } from "@/lib/practice/db-portal";
import { noPractice, practiceBilling, requirePractice } from "@/lib/practice/store";
import { json } from "@/lib/session";

// Owners only: their own firm's issued invoices.
export async function GET(req: Request) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  if (actor.memberRole !== "owner") return json({ ok: false, error: "owner_only" }, 403);
  if (usingDatabase()) return json({ ok: true, invoices: await firmInvoices(actor.practiceId) });
  return billingOn() ? json({ ok: true, invoices: practiceBilling(actor).invoices() }) : json({ ok: false, error: "not_available" }, 404);
}
