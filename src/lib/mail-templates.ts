// What each email says. Pure (no settings, no database, no sending), so scripts/render-email-previews.mjs can show every
// one with fake data. All of them go to staff and firm people, whose language we do not store: English only.
// Account texts are fixed: no names and nothing a user typed, so nobody can use our sender to write their own message.
import { renderHtml, renderText, type MailBlock } from "./mail-layout";

export interface Mail { subject: string; text: string; html: string }
export const RESET_LINK_HOURS = 1; // Better Auth's default for a reset link
export const INVITE_LINK_HOURS = 48; // a firm invite (practice/store)

const mail = (subject: string, blocks: MailBlock[], title = subject): Mail => ({ subject, text: renderText({ title, blocks }), html: renderHtml({ title, blocks }) });
const NOT_YOU = "If you did not expect this, tell your FaultFreeClaims admin.";

export const staffInviteMail = (url: string) => mail("Set your FaultFreeClaims password",
  ["A FaultFreeClaims staff account was created for this address.", `Choose your password here (works once, for ${RESET_LINK_HOURS} hour):`, { button: "Set your password", url }, "If the link has expired, ask your admin to press “Reset password”.", NOT_YOU]);
export const passwordResetMail = (url: string) => mail("Reset your FaultFreeClaims password",
  ["An admin reset your FaultFreeClaims password. You are signed out everywhere.", `Choose a new one here (works once, for ${RESET_LINK_HOURS} hour):`, { button: "Choose a new password", url }, NOT_YOU]);
export const firmPasswordResetMail = (url: string) => mail("Reset your FaultFreeClaims password",
  ["Your FaultFreeClaims firm password was reset. You are signed out everywhere.", `Choose a new one here (works once, for ${RESET_LINK_HOURS} hour):`, { button: "Choose a new password", url }, "If the link has expired, ask your firm's owner or FaultFreeClaims to reset it again.", "If you did not expect this, tell your firm's owner and FaultFreeClaims."]);
export const firmInviteMail = (url: string) => mail("Your invitation to FaultFreeClaims",
  ["You are invited to your firm's FaultFreeClaims account.", `Set your password here (works once, for ${INVITE_LINK_HOURS} hours):`, { button: "Set your password", url }, "If you were not expecting an invitation, ignore this email."]);
export const twoFactorResetMail = () => mail("Your two-step sign-in was reset",
  ["A FaultFreeClaims admin removed two-step sign-in from your account. You are signed out, and you will set it up again the next time you sign in.", "If you did not ask for this, contact FaultFreeClaims now."]);
export const newDeviceMail = (device: string, at: Date) => mail("New sign-in to your FaultFreeClaims account",
  [`Your account was just signed in from a device we have not seen before: ${device}, ${at.toISOString().slice(0, 16).replace("T", " ")} UTC.`, "If this was not you, change your password and tell your FaultFreeClaims admin now."]);

// The header already says who it is from, so the box does not repeat it (the plain text keeps the whole line).
const unprefixed = (s: string) => s.replace(/^FaultFreeClaims: /, "");

/** A new or waiting lead, to a firm. `head` names only the accident type and state: nothing about the person. */
export interface FirmAlert { head: string; url: string; note: string }
export const firmAlertLine = (a: FirmAlert) => `${a.head}. Open: ${a.url} ${a.note}`;
export const firmAlertMail = (a: FirmAlert): Mail => {
  const subject = "FaultFreeClaims: a lead is waiting", title = "A lead is waiting";
  return {
    subject,
    html: renderHtml({ title, blocks: [{ box: `${unprefixed(a.head)}.` }, { button: "Open the lead", url: a.url }, a.note] }),
    text: renderText({ title, blocks: [firmAlertLine(a)] }),
  };
};
/** To our own staff, when a firm has not answered. */
export const staffLateMail = (text: string) => mail("FaultFreeClaims: a lead is waiting", [{ box: text }], "A lead is waiting");
export const opsAlertMail = (text: string): Mail => {
  const subject = "FaultFreeClaims alert";
  return { subject, text: renderText({ title: subject, blocks: [text] }), html: renderHtml({ title: subject, blocks: [{ box: unprefixed(text) }] }) };
};
