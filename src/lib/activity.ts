// The admin "Activity" view: audit events as short old -> new sentences. Nothing from an event is shown unless a line
// below picks it out, and codes must look like codes, so free text (and with it personal data) cannot leak through.
import { CREDIT_REASONS } from "./billing/reasons";
import { REVOKE_REASONS } from "./licences";
import { CANCEL_REASONS } from "./routing/router-labels";
import { MOVE_REASONS } from "./moves";
import { PAUSE_REASONS } from "./receiving";
import { BLOCKER_LABEL } from "./routing/router-labels";
import { SPAM_CLEAR_REASONS, SPAM_LABEL, STATUS_LABEL, STOP_LIFT_VERIFICATIONS, type AuditAction, type AuditEvent } from "./types";

// Written by the system only, so it is not in the list staff pick from.
const REASONS = { ...MOVE_REASONS, deletion_request: "The person asked us to delete their details" };

export const ACTIVITY_ACTIONS = [
  "attorney.created", "attorney.updated", "firm.schedule_changed", "firm.paused", "firm.resumed", "billing.terms_published", "billing.terms_accepted",
  "billing.charged", "billing.credited", "billing.voided", "referral.created", "referral.override", "referral.confirmed_by_staff", "practice.revoked",
  "lead.warm_call_done", "lead.auto_assign_cancelled", "lead.outcome_recorded", "firm.notified_stop", "firm.notified_deletion", "lead.held_stop", "dnc.cleared", "lead.status_changed", "lead.move_reason", "lead.spam_cleared", "alert.settings", "license.verified", "license.revoked", "license.task_closed",
  "call.matched",
  "conversion.exported",
  "practice.two_factor_enrolled", "practice.two_factor_reset", "practice.two_factor_locked", "practice.devices_signed_out",
] as const satisfies readonly AuditAction[];
export const ACTIVITY_LIMIT = 100;

export interface ActivityItem { id: string; at: string; who: string; title: string; change: string; leadId: string | null; firm: string }

const code = (v: string | undefined) => (v && /^[A-Za-z0-9_.-]{1,40}$/.test(v) ? v.replace(/_/g, " ") : "");
const label = (map: Record<string, string>, v: string | undefined) => (v && Object.hasOwn(map, v) ? map[v] : code(v));
const money = (cents: string | undefined) => (/^\d+$/.test(cents ?? "") ? `$${(Number(cents) / 100).toFixed(2)}` : "?");
const FEES = [["leadFee", "lead fee"], ["signedFee", "signed fee"], ["monthlyFee", "monthly fee"]] as const;

/** `events` newest first. `who` and `firm` turn ids into names. */
export function describe(events: AuditEvent[], who: (actor: string) => string, firm: (attorneyId: string) => string): ActivityItem[] {
  const terms = new Map<string, Record<string, string>>(); // last terms published per firm, for old -> new
  return [...events].reverse().map((e) => {
    const d = e.detail, id = d.attorneyId ?? "";
    let title = e.action as string, change = "";
    switch (e.action) {
      case "attorney.created": title = "Firm added"; break;
      case "attorney.updated":
        title = "Firm details changed";
        change = d.changes ? d.changes.replace(/ -> /g, " → ") : `Edited: ${(d.fields ?? "").split(",").map(code).filter(Boolean).join(", ")}`;
        break;
      // Written by scheduleChanges from validated values only.
      case "firm.schedule_changed": title = "Hours and caps changed"; change = (d.changes ?? "").replace(/ -> /g, " → "); break;
      case "firm.paused":
        title = "Receiving leads: ON → OFF";
        change = [`${d.by === "firm" ? "Paused by the firm" : "Paused by FFC"}: ${label(PAUSE_REASONS, d.reason)}`, /^\d{4}-\d{2}-\d{2}$/.test(d.resumeOn ?? "") ? `resumes ${d.resumeOn}` : ""].filter(Boolean).join(", ");
        break;
      case "firm.resumed": title = "Receiving leads: OFF → ON"; change = d.why === "resume_date" ? "Resume date reached" : "Switched on"; break;
      case "billing.terms_published": {
        const old = terms.get(id);
        title = old ? `Terms v${code(old.version)} → v${code(d.version)}` : `Terms v${code(d.version)} published`;
        change = [...FEES.map(([k, n]) => (old && old[k] !== d[k] ? `${n} ${money(old[k])} → ${money(d[k])}` : `${n} ${money(d[k])}`)), code(d.effectiveOn) && `from ${d.effectiveOn}`, d.shortNoticeReason ? "short notice" : ""].filter(Boolean).join(", ");
        terms.set(id, d);
        break;
      }
      case "billing.terms_accepted": title = `Terms v${code(d.version)} accepted`; break;
      case "billing.charged": case "billing.credited": case "billing.voided":
        title = e.action === "billing.charged" ? "Charged" : e.action === "billing.credited" ? "Credited" : "Charge voided";
        change = `${money(d.cents?.replace(/^-/, ""))} ${code(d.type)}`;
        break;
      case "referral.created": title = "Lead sent to firm"; change = code(d.method) && `By ${code(d.method)}`; break;
      case "referral.override": title = "Sent despite a warning"; change = (d.why ?? "").split(",").map((w) => label(BLOCKER_LABEL, w)).filter(Boolean).join(", "); break;
      case "referral.confirmed_by_staff": title = "Referral: waiting → acknowledged"; change = `Confirmed by ${code(d.how)}`; break;
      case "practice.revoked":
        title = "Firm access: on → removed";
        change = d.reason ? label(REASONS, d.reason) : label({ expired: "No answer in time", declined: "Firm declined", firm_paused: "Firm was paused" }, d.why);
        break;
      case "practice.devices_signed_out": title = "Signed out other devices"; break;
      case "practice.two_factor_enrolled": title = "Two-step sign-in set up"; break;
      case "practice.two_factor_reset": title = "Two-step sign-in reset by FaultFreeClaims"; break;
      case "practice.two_factor_locked": title = "Two-step sign-in locked"; change = "Too many wrong codes"; break;
      case "lead.auto_assign_cancelled": title = "Auto-assign cancelled"; change = label({ ...CANCEL_REASONS, ...CREDIT_REASONS }, d.why); break;
      case "firm.notified_stop": title = "Firm notified"; change = "The person asked us to stop contacting them"; break;
      case "lead.held_stop": title = "Held: this number asked to stop before"; change = /^\d{4}-\d{2}-\d{2}$/.test(d.stoppedOn ?? "") ? `Stopped on ${d.stoppedOn}` : ""; break;
      case "dnc.cleared": title = "Do-not-contact lifted"; change = label(STOP_LIFT_VERIFICATIONS, d.verification); break;
      case "firm.notified_deletion": title = "Firm notified"; change = "The person asked us to delete their details"; break;
      case "lead.outcome_recorded": title = d.outcome === "asked_to_stop" ? "Asked us to stop" : "Says they have a lawyer"; if (d.left === "with_firm") change = "Left with the firm"; break;
      case "call.matched": title = "Called a tracked number"; change = `${label({ lsa: "Local Services", google_ads: "Google Ads", meta: "Meta", organic: "Organic search", gbp: "Google Business Profile", other: "Other" }, d.channel)}, ${d.answered === "yes" ? "answered" : "missed"}`; break;
      case "conversion.exported": title = "Sent to Google Ads file"; change = `${label({ qualified: "Lead qualified", accepted: "Firm accepted", signed: "Case signed" }, d.event)}${d.again ? " (again)" : ""}`; break;
      case "lead.warm_call_done": title = "Warm call done"; change = "Waiting for the firm to open"; break;
      case "lead.status_changed": title = `Status: ${label(STATUS_LABEL, d.from)} → ${label(STATUS_LABEL, d.to)}`; break;
      case "lead.move_reason": title = "Reason for the move"; change = label(REASONS, d.reason); break;
      case "lead.spam_cleared": title = "Possible spam → cleared"; change = [label(SPAM_LABEL, d.was), label(SPAM_CLEAR_REASONS, d.reason)].filter(Boolean).join("; "); break;
      case "license.verified": title = "Bar license checked"; change = `${code(d.state)}, checked ${code(d.verifiedOn)}`; break;
      case "license.revoked": title = "Bar license revoked"; change = `${code(d.state)}: ${label(REVOKE_REASONS, d.reason)}`; break;
      case "license.task_closed": title = "License problem marked handled"; change = code(d.state); break;
      case "alert.settings": title = "Firm alert timings changed"; change = [["remind", "reminder"], ["staff", "staff alert"], ["reassign", "reassign"]].map(([k, l]) => `${l} ${code(d[k])} min`).join(", "); break;
    }
    return { id: e.id, at: e.at, who: who(e.actor), title, change, leadId: e.leadId, firm: id ? firm(id) : "" };
  }).reverse();
}
