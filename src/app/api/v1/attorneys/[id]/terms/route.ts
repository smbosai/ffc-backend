import { invoiceById } from "@/lib/billing/invoices";
import { charges } from "@/lib/billing/ledger";
import { acceptanceOf, addTerms, billingOn, inForce, noticeReason, parseTerms, signedFeeOn, termsFor, termsOk, termsText } from "@/lib/billing/terms";
import { forbidden, json, requireStaff, unauthorized } from "@/lib/session";
import { store } from "@/lib/store";

// FFC admin only: a firm's terms history and charges, and publishing a new version. Versions are never edited.
async function refuse(actor: { role: string }, id: string) {
  if (actor.role !== "admin") return forbidden();
  return billingOn() && (await store.attorney(id)) ? null : json({ ok: false, error: "not_found" }, 404);
}

export async function GET(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]/terms">) {
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const { id } = await ctx.params;
  const no = await refuse(actor, id);
  if (no) return no;
  const current = inForce(id)?.version ?? 0;
  const versions = termsFor(id).reverse().map((t) => ({ version: t.version, effectiveOn: t.effectiveOn, current: t.version === current, text: termsText(t), acceptedAt: acceptanceOf(id, t.version)?.at ?? null, terms: t }));
  return json({ ok: true, versions, receivingAllowed: termsOk(id), signedFee: signedFeeOn(), ledger: charges(id).map((c) => ({ ...c, invoiced: Boolean(c.invoiceId && invoiceById(c.invoiceId)?.status !== "draft") })) });
}

export async function POST(req: Request, ctx: RouteContext<"/api/v1/attorneys/[id]/terms">) {
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const { id } = await ctx.params;
  const no = await refuse(actor, id);
  if (no) return no;
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return json({ ok: false, error: "invalid_body" }, 400);
  const input = parseTerms(b as Record<string, unknown>, id);
  if (typeof input === "string") return json({ ok: false, error: input }, 422);
  const t = addTerms(id, input, actor.id);
  await store.record({ leadId: null, actor: actor.id, action: "billing.terms_published", detail: { attorneyId: id, version: String(t.version), effectiveOn: t.effectiveOn, leadFee: String(t.leadFeeCents), signedFee: String(t.signedFeeCents), monthlyFee: String(t.monthlyFeeCents), ...(noticeReason(b) ? { shortNoticeReason: noticeReason(b) } : {}) } });
  return json({ ok: true, version: t.version }, 201);
}
