// The seam to whoever sends email and texts. MOCK ONLY: no Resend or Twilio keys yet, so messages land in an outbox
// that staff can read in sample mode. Alerts must never carry anything about the person who asked for help.
export interface Message { channel: "email" | "sms"; to: string; text: string }
export interface Notifier { name: string; send(m: Message): Promise<void> }
export interface Sent extends Message { at: string; audience: "firm" | "staff"; attorneyId: string; kind: "new" | "reminder" | "staff_alert"; referralId: string }

const g = globalThis as unknown as { __ffcOutbox?: Sent[] };
export const outbox = (): Sent[] => (g.__ffcOutbox ??= []);
export const mockNotifier: Notifier = { name: "mock", send: async () => {} };
export const notifier = (): Notifier => mockNotifier;

/** Counsel flag: texts to firms stay OFF until approved. */
export const firmSmsOn = () => process.env.FFC_FIRM_SMS === "1";

export async function deliver(m: Message, meta: Pick<Sent, "audience" | "attorneyId" | "kind" | "referralId">, now = Date.now()) {
  if (m.channel === "sms" && !firmSmsOn()) return false;
  await notifier().send(m);
  outbox().push({ ...m, ...meta, at: new Date(now).toISOString() });
  if (outbox().length > 500) outbox().shift();
  return true;
}
