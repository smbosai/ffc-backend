// The seam to whoever collects the money. MOCK ONLY: Stripe Invoicing or QuickBooks Online is not chosen yet, and both
// fit this shape (create from lines and a due date, void, keep their id, tell us about payment by signed webhook).
// A real provider keeps card data on its own pages and its keys on the server.
import { createHmac, timingSafeEqual } from "node:crypto";

export interface ProviderInvoice { number: string; firm: { id: string; name: string }; currency: "usd"; dueOn: string; lines: { text: string; amountCents: number }[] }
export interface PaymentEvent { eventId: string; externalId: string; status: "paid" | "payment_failed"; amountCents: number; currency: string }
export interface BillingProvider {
  name: string;
  createInvoice(i: ProviderInvoice): Promise<{ externalId: string }>;
  voidInvoice(externalId: string): Promise<void>;
  /** The payment event in a webhook body, or null unless the signature is right and recent (no replaying old ones). */
  parseWebhook(rawBody: string, signature: string): PaymentEvent | null;
}

const REPLAY_WINDOW_S = 300;
const mac = (data: string, secret: string) => createHmac("sha256", secret).update(data).digest("hex");
/** The signature header: "t=<unix seconds>,v1=<HMAC of t.body>". */
export const signMock = (rawBody: string, secret: string, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${mac(`${t}.${rawBody}`, secret)}`;

export const mockProvider: BillingProvider = {
  name: "mock",
  createInvoice: async (i) => ({ externalId: `mock_${i.number}` }),
  voidInvoice: async () => {},
  parseWebhook(rawBody, signature) {
    const secret = process.env.FFC_BILLING_WEBHOOK_SECRET;
    if (!secret) return null;
    const [, t, v1] = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(signature) ?? [];
    if (!t || Math.abs(Date.now() / 1000 - Number(t)) > REPLAY_WINDOW_S) return null;
    const want = Buffer.from(mac(`${t}.${rawBody}`, secret)), got = Buffer.from(v1);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    try {
      const e = JSON.parse(rawBody);
      return typeof e?.eventId === "string" && typeof e?.externalId === "string" && (e.status === "paid" || e.status === "payment_failed") && Number.isInteger(e.amountCents) && typeof e.currency === "string"
        ? { eventId: e.eventId, externalId: e.externalId, status: e.status, amountCents: e.amountCents, currency: e.currency } : null;
    } catch { return null; }
  },
};
export const billingProvider = (): BillingProvider => mockProvider;
