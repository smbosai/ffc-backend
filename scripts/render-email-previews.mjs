// Writes every email the app can send, with FAKE data, so it can be looked at:
//   node scripts/render-email-previews.mjs <output folder>
// <id>.<lang>.html + .txt for each, and manifest.json (id, lang, subject, files). It sends nothing, reads no setting or
// key, and imports only the wording and the layout.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { register } from "tsx/esm/api";

register();
const T = await import("../src/lib/mail-templates.ts");

const out = process.argv[2];
if (!out) { console.error("Usage: node scripts/render-email-previews.mjs <output folder>"); process.exit(1); }
const app = "https://app.example.com";
const alert = (head) => ({ head, url: `${app}/practice#o=FAKE-preview-link`, note: "(works once, for 30 minutes)" });
const mails = {
  "staff-invite": T.staffInviteMail(`${app}/account/reset#FAKE-preview-token`),
  "staff-password-reset": T.passwordResetMail(`${app}/account/reset#FAKE-preview-token`),
  "firm-invite": T.firmInviteMail(`${app}/practice/invite#FAKE-preview-token`),
  "firm-password-reset": T.firmPasswordResetMail(`${app}/account/reset?firm#FAKE-preview-token`),
  "two-step-reset": T.twoFactorResetMail(),
  "new-device": T.newDeviceMail("Chrome on Windows", new Date("2026-12-11T15:04:00Z")),
  "firm-new-lead": T.firmAlertMail(alert("FaultFreeClaims: New Car Accidents lead in FL")),
  "firm-lead-reminder": T.firmAlertMail(alert("FaultFreeClaims: Reminder. New Truck Accidents lead in GA")),
  "staff-firm-late": T.staffLateMail("TEST Example Law has not answered: New Car Accidents lead in FL."),
  "ops-alert": T.opsAlertMail("FaultFreeClaims: 3 or more website requests failed within 10 minutes (or the database could not be reached). Check the website's lead email and the app logs."),
};

mkdirSync(out, { recursive: true });
const manifest = Object.entries(mails).map(([id, m]) => {
  const files = { html: `${id}.en.html`, text: `${id}.en.txt` };
  writeFileSync(join(out, files.html), m.html);
  writeFileSync(join(out, files.text), m.text + "\n");
  return { id, lang: "en", subject: m.subject, ...files };
});
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`${manifest.length} previews in ${out}`);
