import { addLine, creditNote, invoiceById, issue, markPaid, view, voidInvoice } from "@/lib/billing/invoices";
import { billingOn } from "@/lib/billing/terms";
import { forbidden, json, requireStaff, unauthorized } from "@/lib/session";

// FFC admin only. POST body: { action: "add_line" | "issue" | "paid" | "void" | "credit_note", amountCents?, reason? }
const refuse = (actor: { role: string }) => (actor.role !== "admin" ? forbidden() : billingOn() ? null : json({ ok: false, error: "not_available" }, 404));
const notFound = () => json({ ok: false, error: "not_found" }, 404);

export async function GET(req: Request, ctx: RouteContext<"/api/v1/billing/invoices/[id]">) {
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const no = refuse(actor);
  if (no) return no;
  const i = invoiceById((await ctx.params).id);
  return i ? json({ ok: true, invoice: view(i) }) : notFound();
}

export async function POST(req: Request, ctx: RouteContext<"/api/v1/billing/invoices/[id]">) {
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const no = refuse(actor);
  if (no) return no;
  const i = invoiceById((await ctx.params).id);
  if (!i) return notFound();
  const b = await req.json().catch(() => null);
  const reason = typeof b?.reason === "string" ? b.reason.trim().slice(0, 200) : "";
  if (["add_line", "void", "credit_note"].includes(b?.action) && !reason) return json({ ok: false, error: "reason_required" }, 422);
  const out = b?.action === "add_line" ? await addLine(i, b.amountCents, reason, actor.id)
    : b?.action === "issue" ? await issue(i, actor.id)
    : b?.action === "paid" ? await markPaid(i, actor.id)
    : b?.action === "void" ? await voidInvoice(i, reason, actor.id)
    : b?.action === "credit_note" ? await creditNote(i, b.amountCents, reason, actor.id)
    : null;
  if (!out) return json({ ok: false, error: "invalid_action" }, 422);
  return out === "ok" ? json({ ok: true, invoice: view(i) }) : json({ ok: false, error: out }, out === "bad_amount" ? 422 : 409);
}
