// The seam to whoever collects the money. MOCK ONLY: Stripe Invoicing or QuickBooks Online is not chosen yet, and both
// fit this shape (create from lines and a due date, void, keep their id, tell us about payment by signed webhook).
// A real provider keeps card data on its own pages and its keys on the server.
import { createHmac, timingSafeEqual } from "node:crypto";

export interface ProviderInvoice { number: string; firm: { id: string; name: string }; currency: "usd"; dueOn: string; lines: { text: string; amountCents: number }[] }
export interface PaymentEvent { eventId: string; externalId: string; status: "paid" | "payment_failed" }
export interface BillingProvider {
  name: string;
  createInvoice(i: ProviderInvoice): Promise<{ externalId: string }>;
  voidInvoice(externalId: string): Promise<void>;
  /** The payment event in a webhook body, or null unless the signature is right. */
  parseWebhook(rawBody: string, signature: string): PaymentEvent | null;
}

export const signMock = (rawBody: string, secret: string) => createHmac("sha256", secret).update(rawBody).digest("hex");

export const mockProvider: BillingProvider = {
  name: "mock",
  createInvoice: async (i) => ({ externalId: `mock_${i.number}` }),
  voidInvoice: async () => {},
  parseWebhook(rawBody, signature) {
    const secret = process.env.FFC_BILLING_WEBHOOK_SECRET;
    if (!secret) return null;
    const want = Buffer.from(signMock(rawBody, secret)), got = Buffer.from(signature);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    try {
      const e = JSON.parse(rawBody);
      return typeof e?.eventId === "string" && typeof e?.externalId === "string" && (e.status === "paid" || e.status === "payment_failed") ? { eventId: e.eventId, externalId: e.externalId, status: e.status } : null;
    } catch { return null; }
  },
};
export const billingProvider = (): BillingProvider => mockProvider;
