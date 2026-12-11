import { syncSigned } from "@/lib/billing/ledger";
import { store } from "@/lib/store";
import { requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { parseQualifier, parseStatus } from "@/lib/validate";
import { MOVE_REASONS, moveError, needsReason, releasesFirm } from "@/lib/moves";
import { endHoldIfTaken, withdraw } from "@/lib/routing/router";
import { STATUS_LABEL, type LeadStatus } from "@/lib/types";

export async function GET(req: Request, ctx: RouteContext<"/api/v1/leads/[id]">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const { id } = await ctx.params;
  const lead = await store.get(id);
  if (!lead) return json({ ok: false, error: "not_found" }, 404);
  await store.record({ leadId: id, actor: actor.id, action: "lead.viewed", detail: {} });
  return json({ ok: true, lead, notes: await store.notes(id), audit: await store.audit(id) });
}

// PATCH body: { status?, reason? (required to close, or to take a lead back from a firm), reasonNote?, note?, ...qualifier answers (accidentType, accidentDate, state, city, injured, treatment, fault, represented, policeReport, language) }
export async function PATCH(req: Request, ctx: RouteContext<"/api/v1/leads/[id]">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const { id } = await ctx.params;
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  if (!b || typeof b !== "object") return json({ ok: false, error: "invalid_body" }, 400);
  const q = parseQualifier(b);
  if (!q.ok) return json({ ok: false, error: q.error }, 422);
  const hasQ = Object.keys(q.value).length > 0;
  if (b.status === undefined && b.note === undefined && !hasQ) return json({ ok: false, error: "nothing_to_update" }, 422);
  // Check the move before writing anything; write the status last, so a refused or failed move leaves it alone.
  // (Answers and note are separate writes: if a later one fails, earlier ones stay.)
  let move: { to: LeadStatus; from: LeadStatus } | null = null;
  if (b.status !== undefined) {
    const to = parseStatus(b.status);
    if (!to) return json({ ok: false, error: "invalid_status" }, 422);
    const lead = await store.get(id);
    if (!lead) return json({ ok: false, error: "not_found" }, 404);
    const why = moveError(lead, to);
    if (why) return json({ ok: false, error: "move_not_allowed", message: why }, 409);
    if (needsReason(lead.status, to) && !(typeof b.reason === "string" && Object.hasOwn(MOVE_REASONS, b.reason)))
      return json({ ok: false, error: "reason_required", message: "Choose a reason for this move." }, 422);
    if (to !== lead.status) move = { to, from: lead.status };
  }
  if (hasQ && !(await store.updateQualifier(id, q.value, actor.id))) return json({ ok: false, error: "not_found" }, 404);
  if (typeof b.note === "string" && b.note.trim()) {
    if (!(await store.addNote(id, actor.id, b.note.trim().slice(0, 4000)))) return json({ ok: false, error: "not_found" }, 404);
  }
  if (move) {
    // Only if nobody moved it meanwhile. A move that releases the firm goes through withdraw(), which credits it.
    const releasing = needsReason(move.from, move.to) && releasesFirm(move.from, move.to);
    const out = releasing
      ? (await withdraw(id, actor.id, { from: move.from, to: move.to, reason: String(b.reason) }, { move })) === "conflict" ? ("conflict" as const) : await store.get(id)
      : await store.setStatus(id, move.to, actor.id, move.from);
    if (out === "conflict") return json({ ok: false, error: "status_changed", message: "Someone else just moved this lead. Check it and try again." }, 409);
    if (!out) return json({ ok: false, error: "not_found" }, 404);
    if (needsReason(move.from, move.to)) {
      const detail = { from: move.from, to: move.to, reason: String(b.reason) };
      await store.record({ leadId: id, actor: actor.id, action: "lead.move_reason", detail });
      if (typeof b.reasonNote === "string" && b.reasonNote.trim()) await store.addNote(id, actor.id, `${STATUS_LABEL[move.to]}: ${b.reasonNote.trim().slice(0, 1000)}`);
    }
    // Signed was undone but the firm keeps the lead: its "signed" mark goes too.
    if (move.from === "signed" && move.to === "sent_to_attorney")
      for (const r of await store.referrals(id)) if (r.outcome === "signed") await store.setReferralOutcome(r.id, "accepted", actor.id);
    if (move.to === "signed" || move.from === "signed") await syncSigned(id, actor.id);
    await endHoldIfTaken(id);
  }
  return json({ ok: true, lead: await store.get(id), notes: await store.notes(id) });
}
