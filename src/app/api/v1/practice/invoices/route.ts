import { billingOn } from "@/lib/billing/terms";
import { noPractice, practiceBilling, requirePractice } from "@/lib/practice/store";
import { json } from "@/lib/session";

// Owners only: their own firm's issued invoices.
export async function GET(req: Request) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  if (actor.memberRole !== "owner") return json({ ok: false, error: "owner_only" }, 403);
  return billingOn() ? json({ ok: true, invoices: practiceBilling(actor).invoices() }) : json({ ok: false, error: "not_available" }, 404);
}
