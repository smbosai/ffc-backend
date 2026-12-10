import { store } from "@/lib/store";
import { requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { parseQualifier } from "@/lib/validate";
import { PRACTICES } from "@/lib/practices";

// Body: { decision: "accept" | "reject", fields?: <edited qualifier values> }. Staff only; the AI never applies its own suggestion.
export async function POST(req: Request, ctx: RouteContext<"/api/v1/leads/[id]/suggestions/[sid]">) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const { id, sid } = await ctx.params;
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  if (!b || (b.decision !== "accept" && b.decision !== "reject")) return json({ ok: false, error: "invalid_decision" }, 422);
  let edits;
  if (b.decision === "accept" && b.fields !== undefined) {
    if (!b.fields || typeof b.fields !== "object") return json({ ok: false, error: "invalid_body" }, 422);
    const q = parseQualifier(b.fields as Record<string, unknown>);
    if (!q.ok) return json({ ok: false, error: q.error }, 422);
    if (q.value.accidentType && !PRACTICES.some((p) => p.name === q.value.accidentType)) return json({ ok: false, error: "invalid_answer" }, 422);
    edits = q.value;
  }
  const mine = (await store.suggestions(id)).find((x) => x.id === sid);
  if (!mine) return json({ ok: false, error: "not_found" }, 404); // also stops a suggestion id from another lead being used on this URL
  const out = await store.reviewSuggestion(sid, b.decision, actor.id, edits);
  if (out === "not_found") return json({ ok: false, error: "not_found" }, 404);
  if (out === "already_reviewed") return json({ ok: false, error: "already_reviewed" }, 409);
  return json({ ok: true, suggestion: out, kept: out.kept ?? [], lead: await store.get(id) });
}
