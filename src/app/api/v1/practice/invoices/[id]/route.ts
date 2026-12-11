import { firmInvoices } from "@/lib/billing/db-invoices";
import { billingOn } from "@/lib/billing/terms";
import { usingDatabase } from "@/lib/mode";
import { databaseFirmUser } from "@/lib/practice/db-portal";
import { noPractice, practiceBilling, requirePractice } from "@/lib/practice/store";
import { json } from "@/lib/session";

export async function GET(req: Request, ctx: RouteContext<"/api/v1/practice/invoices/[id]">) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  if (actor.memberRole !== "owner") return json({ ok: false, error: "owner_only" }, 403);
  const { id } = await ctx.params;
  const invoice = usingDatabase() ? (await firmInvoices(actor.practiceId)).find((x) => x.id === id) : billingOn() ? practiceBilling(actor).invoice(id) : null;
  return invoice ? json({ ok: true, invoice }) : json({ ok: false, error: "not_found" }, 404);
}
