import { store } from "@/lib/store";
import { forbidden, requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { ACTOR, gate, start, step, type ConvState } from "@/lib/qualifier/orchestrator";
import { mockModel } from "@/lib/qualifier/mock-model";

// Staff-only. AI suggestions (transcripts are redacted but SENSITIVE).
export async function GET(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/suggestions">) {
  const down = unavailable(); if (down) return down;
  if (!(await requireStaff(req))) return unauthorized(req);
  const { id } = await ctx.params;
  if (!(await store.get(id))) return json({ ok: false, error: "not_found" }, 404);
  return json({ ok: true, suggestions: await store.suggestions(id) });
}

// DEV/DEMO ONLY: runs a scripted conversation (lead replies) through the MOCK model and stores the result as a pending suggestion.
// Off unless FFC_AI_MOCK=1, never in production, admin only. There is no real model and nothing is sent anywhere.
export async function POST(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/suggestions">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (process.env.FFC_AI_MOCK !== "1" || process.env.NODE_ENV === "production") return json({ ok: false, error: "not_found" }, 404);
  if (actor.role !== "admin") return forbidden();
  const { id } = await ctx.params;
  const lead = await store.get(id);
  if (!lead) return json({ ok: false, error: "not_found" }, 404);
  let body: { replies?: unknown };
  try { body = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  const replies = Array.isArray(body.replies) ? body.replies.filter((r): r is string => typeof r === "string").slice(0, 40).map((r) => r.slice(0, 500)) : [];
  const dnc = (await store.audit(lead.id)).some((e) => e.action === "sms.opt_out");
  const g = gate({ lead, optedOut: () => dnc });
  if (!g.ok) return json({ ok: false, error: "gate_" + g.reason }, 409);
  let r = start(lead); let state: ConvState = r.state; let proposal = r.proposal;
  for (const t of replies) { r = await step(state, t, mockModel); state = r.state; proposal = r.proposal ?? proposal; }
  if (!proposal) return json({ ok: false, error: "no_proposal", exit: state.exit }, 409);
  const s = await store.addSuggestion(id, { source: ACTOR, fields: proposal.fields, unmapped: proposal.unmapped, transcript: state.transcript });
  return json({ ok: true, suggestion: s }, 201);
}
