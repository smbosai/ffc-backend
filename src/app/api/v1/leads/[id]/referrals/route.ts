import { db } from "@/db";
import type { Db } from "@/lib/repo/firm";
import { unreadCounts } from "@/lib/repo/threads";
import { usingDatabase } from "@/lib/mode";
import { alertAssigned } from "@/lib/alerts/ladder";
import { ALSO_REASONS } from "@/lib/types";
import { billingStatus } from "@/lib/billing/ledger";
import { isFinal } from "@/lib/messaging/followups";
import { unread } from "@/lib/messaging/threads";
import { practicesOn } from "@/lib/practice/store";
import { statusOf } from "@/lib/billing/rows";
import { chargesByReferral } from "@/lib/repo/ledger";
import { endHoldIfTaken, manualWarnings, startSweeper } from "@/lib/routing/router";
import { BLOCKER_LABEL } from "@/lib/routing/router-labels";
import { store } from "@/lib/store";
import { forbidden, requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { parseReferral } from "@/lib/validate";

export async function GET(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/referrals">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const { id } = await ctx.params;
  const lead = await store.get(id);
  if (!lead) return json({ ok: false, error: "not_found" }, 404);
  const open = (practicesOn() || usingDatabase()) && actor.role === "admin" && (lead.status === "sent_to_attorney" || lead.status === "signed");
  const trail = await store.referralTrail(id);
  const list = await store.referrals(id);
  const seen = usingDatabase() ? await unreadCounts(db() as unknown as Db, actor.id, list.map((r) => r.id), "staff") : null;
  const rows = usingDatabase() ? await chargesByReferral(db() as unknown as Db, list.map((r) => r.id)) : null;
  const referrals = list.map((r) => {
    const st = trail.get(r.id) ?? { acknowledgedAt: null, revokedAt: null, confirmedBy: "" };
    return {
      ...r, acknowledgedAt: st.acknowledgedAt, confirmedBy: st.confirmedBy, canConfirm: open && !st.acknowledgedAt && !st.revokedAt,
      thread: practicesOn() || usingDatabase(), revoked: Boolean(st.revokedAt), unread: seen ? (st.revokedAt ? 0 : seen.get(r.id) ?? 0) : unread(actor.id, r.id, "staff"), billing: rows ? statusOf(rows.get(r.id) ?? [], isFinal(r)) : practicesOn() ? billingStatus(r.id, isFinal(r)) : null,
    };
  });
  return json({ ok: true, referrals });
}

// Body: { attorneyId, fields?: ShareableField[], method?, note? }. Records what was shared (snapshot),
// when and by whom, and moves the lead to "sent_to_attorney". Sending itself (email etc.) is a later step.
export async function POST(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/referrals">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  let body: unknown;
  try { body = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  const r = parseReferral(body);
  if (!r.ok) return json({ ok: false, error: r.error }, 422);
  const { id } = await ctx.params;
  // "Send to another firm too" is an admin decision, with a reason from the fixed list (never free text: the log is permanent).
  if (r.value.alsoReason) {
    if (actor.role !== "admin") return forbidden();
    if (!Object.hasOwn(ALSO_REASONS, r.value.alsoReason)) return json({ ok: false, error: "invalid_reason" }, 422);
  }
  // Hours and caps only hold back automatic assignment. A person may send anyway, after being told, and it is recorded.
  const unavailableNow = practicesOn() || usingDatabase() ? await manualWarnings(r.value.attorneyId) : [];
  if (unavailableNow.length && (body as { confirm?: unknown }).confirm !== true)
    return json({ ok: false, error: "firm_unavailable", warnings: unavailableNow.map((b) => BLOCKER_LABEL[b]) }, 409);
  const out = await store.refer(id, r.value.attorneyId, actor.id, r.value);
  if (out === "referrals_off") return json({ ok: false, error: "referrals_off" }, 409);
  if (out === "no_lead" || out === "no_attorney") return json({ ok: false, error: "not_found" }, 404);
  if (out === "test_lead") return json({ ok: false, error: "test_lead" }, 409);
  if (out === "no_consent") return json({ ok: false, error: "consent_required" }, 409);
  if (out === "erased") return json({ ok: false, error: "erased" }, 409);
  if (out === "do_not_contact") return json({ ok: false, error: "do_not_contact" }, 409);
  if (out === "duplicate") return json({ ok: false, error: "duplicate_case" }, 409);
  if (out === "needs_review") return json({ ok: false, error: "ai_review_required" }, 409);
  if (out === "represented") return json({ ok: false, error: "already_represented" }, 409);
  if (out === "possible_spam") return json({ ok: false, error: "possible_spam" }, 409);
  if (out === "not_qualified") return json({ ok: false, error: "not_qualified" }, 409);
  if (out === "already_referred") return json({ ok: false, error: "already_referred" }, 409);
  if (out === "other_firm") return json({ ok: false, error: "live_with_another_firm" }, 409);
  if (out === "no_license") return json({ ok: false, error: "attorney_not_licensed" }, 409);
  if (out === "inactive") return json({ ok: false, error: "attorney_inactive" }, 409);
  if (out === "paused") return json({ ok: false, error: "attorney_paused" }, 409);
  if (out === "no_terms") return json({ ok: false, error: "terms_not_accepted" }, 409);
  if (out === "not_a_match") return json({ ok: false, error: "attorney_not_a_match" }, 409);
  if (unavailableNow.length) await store.record({ leadId: id, actor: actor.id, action: "referral.override", detail: { attorneyId: r.value.attorneyId, why: unavailableNow.join(",") } });
  await endHoldIfTaken(id);
  await alertAssigned(out);
  startSweeper();
  return json({ ok: true, referral: out }, 201);
}
