// The seam to whoever sends email and texts. Sample data: MOCK ONLY, messages land in an outbox staff can read. With a
// database, firm alerts use firmNotifier() below. Alerts must never carry anything about the person who asked for help.
import { mailOn, sendMail } from "../mail";
import { firmAlertMail, staffLateMail, type FirmAlert } from "../mail-templates";

/** `alert`: set on a firm's new-lead email, so it can carry a button. `text` says the same in one line. */
export interface Message { channel: "email" | "sms"; to: string; text: string; alert?: FirmAlert }
export interface Notifier { name: string; send(m: Message): Promise<void> }
export interface Sent extends Message { at: string; audience: "firm" | "staff"; attorneyId: string; kind: "new" | "reminder" | "staff_alert"; referralId: string }

const g = globalThis as unknown as { __ffcOutbox?: Sent[] };
export const outbox = (): Sent[] => (g.__ffcOutbox ??= []);
export const mockNotifier: Notifier = { name: "mock", send: async () => {} };
export const notifier = (): Notifier => mockNotifier;

/** Firm alerts with a database: real email once both are set. Email only; texts stay off (counsel). */
export const firmNotifier = (): Notifier => {
  const from = process.env.FFC_FIRM_ALERT_FROM;
  if (!mailOn(from)) return mockNotifier;
  return { name: "mailgun", send: async (m) => {
    // Anything but "sent" throws, so the outbox tries again.
    if (m.channel !== "email" || (await sendMail({ from, to: m.to, ...(m.alert ? firmAlertMail(m.alert) : staffLateMail(m.text)) })) !== "sent") throw new Error("not sent");
  } };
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
