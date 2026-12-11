import { paymentEvent } from "@/lib/billing/invoices";
import { billingProvider } from "@/lib/billing/provider";
import { billingOn } from "@/lib/billing/terms";
import { json } from "@/lib/session";

// Called by the payment provider, so there is no session: the signature over the raw body is the check.
// A stub in sample mode with the mock provider; without FFC_BILLING_WEBHOOK_SECRET every call is refused.
const MAX_BYTES = 20_000;
/** The body, or null once it is over the limit: nobody can make us hold more than that before the signature check. */
async function readCapped(req: Request, max: number): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > max) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (req.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > max) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function POST(req: Request) {
  if (!billingOn()) return json({ ok: false, error: "not_available" }, 404);
  const raw = await readCapped(req, MAX_BYTES);
  if (raw === null) return json({ ok: false, error: "too_large" }, 413);
  const event = billingProvider().parseWebhook(raw, req.headers.get("x-billing-signature") ?? "");
  if (!event) return json({ ok: false, error: "bad_signature" }, 401);
  return (await paymentEvent(event)) === "ok" ? json({ ok: true }) : json({ ok: false, error: "unknown_invoice" }, 404);
}
