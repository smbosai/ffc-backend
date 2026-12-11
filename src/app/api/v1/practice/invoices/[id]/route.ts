import { billingOn } from "@/lib/billing/terms";
import { noPractice, practiceBilling, requirePractice } from "@/lib/practice/store";
import { json } from "@/lib/session";

export async function GET(req: Request, ctx: RouteContext<"/api/v1/practice/invoices/[id]">) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  if (actor.memberRole !== "owner") return json({ ok: false, error: "owner_only" }, 403);
  const invoice = billingOn() ? practiceBilling(actor).invoice((await ctx.params).id) : null;
  return invoice ? json({ ok: true, invoice }) : json({ ok: false, error: "not_found" }, 404);
}
