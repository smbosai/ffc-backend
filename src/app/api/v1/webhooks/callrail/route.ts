import { fresh, recordCall, callIsFrom, MATCH_DAYS, validSignature } from "@/lib/calls";
import { leadContacts } from "@/lib/reports/read";
import { readCapped } from "@/lib/read-capped";
import { json } from "@/lib/session";
import { store } from "@/lib/store";

// CallRail's post-call webhook. No session: the signature over the raw body is the check. The body holds a caller's
// name and number and possibly a transcript, so it is never logged or kept. Refuses everything without the signing key.
export async function POST(req: Request) {
  if (!process.env.FFC_CALLRAIL_SIGNING_KEY) return json({ ok: false, error: "not_available" }, 503);
  const raw = await readCapped(req, 500_000); // transcripts can be long
  if (raw === null) return json({ ok: false, error: "too_large" }, 413);
  if (!validSignature(raw, req.headers.get("signature-256") ?? "")) return json({ ok: false, error: "bad_signature" }, 401);
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, error: "invalid_body" }, 422); }
  if (!body || typeof body !== "object") return json({ ok: false, error: "invalid_body" }, 422);
  if (!fresh(body.timestamp)) return json({ ok: false, error: "stale" }, 401);
  const out = await recordCall(body);
  if (out.result === "invalid") return json({ ok: false, error: "invalid_body" }, 422);
  if (out.result === "saved") {
    const since = new Date(Date.parse(out.call.at) - MATCH_DAYS * 86_400_000).toISOString();
    const lead = (await leadContacts(since)).filter((l) => callIsFrom(out.call, l)).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (lead) await store.record({ leadId: lead.id, actor: "callrail", action: "call.matched", detail: { channel: out.call.channel, answered: out.call.answered ? "yes" : "no" } });
  }
  return json({ ok: true, result: out.result });
}
