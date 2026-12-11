// THE one way a lead is created: validate, save, then qualify and assign. The website, staff and phone agents all
// come through here, so a rule added to intake applies to every channel.
import { after } from "next/server";
import { hashKeyMissing } from "./consent-proof";
import { PHONE_CONSENT_VERSION } from "./consent";
import { autoAssignOn, expect, processLead, startSweeper } from "./routing/router";
import { store, type IntakeMeta } from "./store";
import { parseIntake } from "./validate";
import type { Lead } from "./types";

export async function intake(body: unknown, channel: Lead["source"]["channel"], meta: IntakeMeta) {
  const r = parseIntake(body);
  if (!r.ok) return r;
  // The spam mark is only ever the website server's (its route needs the intake secret).
  if (channel !== "website") r.value.spamSuspect = "";
  // Each channel has its own consent wording: spoken wording only for a call, written wording never for one.
  // A later AI voice channel (phone_ai) belongs in this line too, with its own version.
  if ((r.value.consentVersion === PHONE_CONSENT_VERSION) !== (channel === "phone_agent")) return { ok: false as const, error: "wrong_consent_version" };
  // Wording that counsel has not approved is never recorded on a real lead.
  if (r.value.consentVersion.includes("draft") && process.env.NODE_ENV === "production") return { ok: false as const, error: "consent_not_approved" };
  // A consent record needs its own key. Refuse (the website then emails an alert) rather than seal it weakly.
  if (hashKeyMissing()) {
    console.error("[intake] FFC_IP_HASH_SALT is not set: leads are NOT being saved");
    return { ok: false as const, error: "not_configured" };
  }
  // Save first, alert second: persist before anything else (notifications, forwarding) can fail.
  const lead = await store.create(r.value, channel, meta);
  // Qualify and assign after the reply is sent: the website waits at most 3 s per try.
  if (!lead.duplicate && autoAssignOn()) {
    expect(lead.id); startSweeper();
    after(() => processLead(lead.id));
  }
  return { ok: true as const, lead };
}
