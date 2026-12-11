// Account emails to staff and firm people (English only). Sent through ./mail.ts, and only when FFC_ACCOUNT_EMAIL_FROM,
// the email key and the app's own address are all set; every caller shows a person what happened ("sent", "off",
// "failed"), so a message is never lost in silence. The words are in ./mail-templates.ts. A one-time token travels in the #fragment, which no server logs.
import { mailOn, sendMail } from "./mail";
import { firmInviteMail, firmPasswordResetMail, newDeviceMail, passwordResetMail, staffInviteMail, twoFactorResetMail, type Mail } from "./mail-templates";
import { authBaseUrl } from "./mode";

export { INVITE_LINK_HOURS, RESET_LINK_HOURS } from "./mail-templates";
export type MailResult = "sent" | "off" | "failed";

// Never built from the request: a forged Host header must not decide where a one-time link points.
const base = () => {
  const u = authBaseUrl().trim().replace(/\/+$/, "");
  return process.env.NODE_ENV === "production" && !u.startsWith("https://") ? "" : u;
};
export const accountMailOn = () => mailOn(process.env.FFC_ACCOUNT_EMAIL_FROM) && Boolean(base());

async function send(to: string, mail: Mail): Promise<MailResult> {
  if (!accountMailOn()) return "off";
  return sendMail({ from: process.env.FFC_ACCOUNT_EMAIL_FROM, to, ...mail });
}
const link = (path: string, token: string) => `${base()}${path}#${token}`;

export const mailStaffInvite = (to: string, token: string) => send(to, staffInviteMail(link("/account/reset", token)));
export const mailPasswordReset = (to: string, token: string) => send(to, passwordResetMail(link("/account/reset", token)));
export const mailFirmPasswordReset = (to: string, token: string) => send(to, firmPasswordResetMail(`${base()}/account/reset?firm#${token}`));
export const mailFirmInvite = (to: string, token: string) => send(to, firmInviteMail(link("/practice/invite", token)));
export const mailTwoFactorReset = (to: string) => send(to, twoFactorResetMail());
export const mailNewDevice = (to: string, device: string, at = new Date()) => send(to, newDeviceMail(device, at));
