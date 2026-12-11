// The seam to whoever sends email and texts. Sample data: MOCK ONLY, messages land in an outbox staff can read. With a
// database, firm alerts use firmNotifier() below. Alerts must never carry anything about the person who asked for help.
import { resendEmail } from "./resend";

export interface Message { channel: "email" | "sms"; to: string; text: string }
export interface Notifier { name: string; send(m: Message): Promise<void> }
export interface Sent extends Message { at: string; audience: "firm" | "staff"; attorneyId: string; kind: "new" | "reminder" | "staff_alert"; referralId: string }

const g = globalThis as unknown as { __ffcOutbox?: Sent[] };
export const outbox = (): Sent[] => (g.__ffcOutbox ??= []);
export const mockNotifier: Notifier = { name: "mock", send: async () => {} };
export const notifier = (): Notifier => mockNotifier;

/** Firm alerts with a database: real email once both are set. Email only; texts stay off (counsel). */
export const firmNotifier = (): Notifier => {
  const from = process.env.FFC_FIRM_ALERT_FROM;
  if (!process.env.RESEND_API_KEY || !from) return mockNotifier;
  return { name: "resend", send: async (m) => { if (m.channel === "email") await resendEmail(from, m.to, "FaultFreeClaims: a lead is waiting", m.text); } };
};

/** Counsel flag: texts to firms stay OFF until approved. */
export const firmSmsOn = () => process.env.FFC_FIRM_SMS === "1";

export async function deliver(m: Message, meta: Pick<Sent, "audience" | "attorneyId" | "kind" | "referralId">, now = Date.now()) {
  if (m.channel === "sms" && !firmSmsOn()) return false;
  await notifier().send(m);
  outbox().push({ ...m, ...meta, at: new Date(now).toISOString() });
  if (outbox().length > 500) outbox().shift();
  return true;
}
