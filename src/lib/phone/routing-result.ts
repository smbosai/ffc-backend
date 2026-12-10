// What the router did with the lead made on this call, so the agent can tell the caller. No contact details.
import { autoAssignOn, routingRecords } from "../routing/router";
import { store } from "../store";

export interface RoutingResult { status: "routing" | "assigned" | "staff_review" | "not_qualified"; firm: string; reasons: string[]; practice: string; state: string }

export async function routingResult(leadId: string): Promise<RoutingResult | null> {
  const lead = await store.get(leadId);
  if (!lead) return null;
  const r = routingRecords().find((x) => x.leadId === leadId);
  const base = { practice: lead.source.practice, state: lead.state };
  if (!r && !autoAssignOn()) return { status: "staff_review", firm: "", reasons: ["auto_assign_off"], ...base }; // nothing will route it
  if (!r || (!r.queue && !r.firm)) return { status: "routing", firm: "", reasons: [], ...base };
  if (r.firm) return { status: "assigned", firm: r.firm, reasons: [], ...base };
  return { status: r.outcome === "not_qualified" ? "not_qualified" : "staff_review", firm: "", reasons: r.reasons.length ? r.reasons : [r.queue], ...base };
}
