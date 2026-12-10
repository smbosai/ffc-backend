import { paymentEvent } from "@/lib/billing/invoices";
import { billingProvider } from "@/lib/billing/provider";
import { billingOn } from "@/lib/billing/terms";
import { json } from "@/lib/session";

// Called by the payment provider, so there is no session: the signature over the raw body is the check.
// A stub in sample mode with the mock provider; without FFC_BILLING_WEBHOOK_SECRET every call is refused.
export async function POST(req: Request) {
  if (!billingOn()) return json({ ok: false, error: "not_available" }, 404);
  const raw = (await req.text()).slice(0, 20_000);
  const event = billingProvider().parseWebhook(raw, req.headers.get("x-billing-signature") ?? "");
  if (!event) return json({ ok: false, error: "bad_signature" }, 401);
  return (await paymentEvent(event)) === "ok" ? json({ ok: true }) : json({ ok: false, error: "unknown_invoice" }, 404);
}
