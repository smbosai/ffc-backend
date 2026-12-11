// Account emails to staff and firm people (English only). Sent through ./mail.ts, and only when FFC_ACCOUNT_EMAIL_FROM,
// the email key and the app's own address are all set; every caller shows a person what happened ("sent", "off",
// "failed"), so a message is never lost in silence. Texts are fixed: no names and nothing a user typed, so nobody can
// use our sender to write their own message. A one-time token travels in the #fragment, which no server logs.
import { mailOn, sendMail } from "./mail";
import { authBaseUrl } from "./mode";

export type MailResult = "sent" | "off" | "failed";
export const RESET_LINK_HOURS = 1; // Better Auth's default for a reset link
export const INVITE_LINK_HOURS = 48; // a firm invite (practice/store)

// Never built from the request: a forged Host header must not decide where a one-time link points.
const base = () => {
  const u = authBaseUrl().trim().replace(/\/+$/, "");
  return process.env.NODE_ENV === "production" && !u.startsWith("https://") ? "" : u;
};
export const accountMailOn = () => mailOn(process.env.FFC_ACCOUNT_EMAIL_FROM) && Boolean(base());

async function send(to: string, subject: string, lines: string[]): Promise<MailResult> {
  if (!accountMailOn()) return "off";
  return sendMail({ from: process.env.FFC_ACCOUNT_EMAIL_FROM, to, subject, text: lines.join("\n\n") });
}
const link = (path: string, token: string) => `${base()}${path}#${token}`;
const NOT_YOU = "If you did not expect this, tell your FaultFreeClaims admin.";

export const mailStaffInvite = (to: string, token: string) => send(to, "Set your FaultFreeClaims password",
  ["A FaultFreeClaims staff account was created for this address.", `Choose your password here (works once, for ${RESET_LINK_HOURS} hour):`, link("/account/reset", token), "If the link has expired, ask your admin to press “Reset password”.", NOT_YOU]);
export const mailPasswordReset = (to: string, token: string) => send(to, "Reset your FaultFreeClaims password",
  ["An admin reset your FaultFreeClaims password. You are signed out everywhere.", `Choose a new one here (works once, for ${RESET_LINK_HOURS} hour):`, link("/account/reset", token), NOT_YOU]);
export const mailFirmPasswordReset = (to: string, token: string) => send(to, "Reset your FaultFreeClaims password",
  ["Your FaultFreeClaims firm password was reset. You are signed out everywhere.", `Choose a new one here (works once, for ${RESET_LINK_HOURS} hour):`, `${base()}/account/reset?firm#${token}`, "If the link has expired, ask your firm's owner or FaultFreeClaims to reset it again.", "If you did not expect this, tell your firm's owner and FaultFreeClaims."]);
export const mailFirmInvite = (to: string, token: string) => send(to, "Your invitation to FaultFreeClaims",
  ["You are invited to your firm's FaultFreeClaims account.", `Set your password here (works once, for ${INVITE_LINK_HOURS} hours):`, link("/practice/invite", token), "If you were not expecting an invitation, ignore this email."]);
export const mailTwoFactorReset = (to: string) => send(to, "Your two-step sign-in was reset",
  ["A FaultFreeClaims admin removed two-step sign-in from your account. You are signed out, and you will set it up again the next time you sign in.", "If you did not ask for this, contact FaultFreeClaims now."]);
export const mailNewDevice = (to: string, device: string, at = new Date()) => send(to, "New sign-in to your FaultFreeClaims account",
  [`Your account was just signed in from a device we have not seen before: ${device}, ${at.toISOString().slice(0, 16).replace("T", " ")} UTC.`, "If this was not you, change your password and tell your FaultFreeClaims admin now."]);
