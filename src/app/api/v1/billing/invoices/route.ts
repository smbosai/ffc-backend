import { currentPeriod, draftAll, invoices, view } from "@/lib/billing/invoices";
import { billingOn } from "@/lib/billing/terms";
import { forbidden, json, requireStaff, unauthorized } from "@/lib/session";

// FFC admin only.
const refuse = (actor: { role: string }) => (actor.role !== "admin" ? forbidden() : billingOn() ? null : json({ ok: false, error: "not_available" }, 404));

export async function GET(req: Request) {
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  return refuse(actor) ?? json({ ok: true, period: currentPeriod(), invoices: invoices().map(view) });
}

// Body: { period: "YYYY-MM" } - make drafts for every firm that owes something for that month.
export async function POST(req: Request) {
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const no = refuse(actor);
  if (no) return no;
  const b = await req.json().catch(() => null);
  if (typeof b?.period !== "string" || !/^20\d\d-(0[1-9]|1[0-2])$/.test(b.period) || b.period > currentPeriod()) return json({ ok: false, error: "invalid_period" }, 422);
  return json({ ok: true, drafted: await draftAll(b.period, actor.id) }, 201);
}
