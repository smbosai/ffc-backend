// THE one way a lead is created: validate, save, then qualify and assign. The website, staff and phone agents all
// come through here, so a rule added to intake applies to every channel.
import { afterSafely } from "@/lib/safe-after";
import { PHONE_CONSENT_VERSION } from "./consent";
import { autoAssignOn, expect, processLead, startSweeper } from "./routing/router";
import { store, type IntakeMeta } from "./store";
import { TEST_KEY } from "./test-lead";
import { parseIntake } from "./validate";
import type { Lead } from "./types";

export async function intake(body: unknown, channel: Lead["source"]["channel"], meta: IntakeMeta, test = false) {
  const r = parseIntake(body);
  if (!r.ok) return r;
  // The spam mark is only ever the website server's (its route needs the intake secret).
  if (channel !== "website") r.value.spamSuspect = "";
  // Each channel has its own consent wording: spoken wording only for a call, written wording never for one.
  // A later AI voice channel (phone_ai) belongs in this line too, with its own version.
  if ((r.value.consentVersion === PHONE_CONSENT_VERSION) !== (channel === "phone_agent")) return { ok: false as const, error: "wrong_consent_version" };
  // Wording that counsel has not approved is never recorded on a real lead.
  if (r.value.consentVersion.includes("draft") && process.env.NODE_ENV === "production") return { ok: false as const, error: "consent_not_approved" };
  if (test) Object.assign(r.value, { source: { ...r.value.source, utm: { ...r.value.source.utm, [TEST_KEY]: "yes" } }, clickIds: {}, spamSuspect: "" });
  // Save first, alert second: persist before anything else (notifications, forwarding) can fail.
  const lead = await store.create(r.value, channel, meta);
  const stopped = lead.duplicate ? undefined : (await store.get(lead.id))?.newAfterStop;
  if (stopped) await store.record({ leadId: lead.id, actor: "system:intake", action: "lead.held_stop", detail: { stoppedOn: stopped.slice(0, 10) } });
  if (stopped) await store.addNote(lead.id, "system", `URGENT: this number asked to stop on ${stopped.slice(0, 10)}. This is a new request. Wait for the person to contact us, then lift do-not-contact on this lead if it was them.`);
  // Qualify and assign after the reply is sent: the website waits at most 3 s per try.
  if (test) {
    if (!lead.duplicate) await store.setStatus(lead.id, "closed_lost", "system:smoke");
  } else if (!lead.duplicate && autoAssignOn()) {
    await expect(lead.id); startSweeper();
    afterSafely("lead_process_failed", () => processLead(lead.id));
  } else if (!lead.duplicate) {
    // Remembered per lead, so reports do not count it as a miss of the automatic path. Never fails the intake.
    await store.record({ leadId: lead.id, actor: "system:router", action: "lead.manual_mode", detail: {} }).catch(() => {});
  }
  return { ok: true as const, lead };
}
