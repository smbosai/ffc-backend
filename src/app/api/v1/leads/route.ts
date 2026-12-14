import { rateKey } from "@/lib/consent-proof";
import { store } from "@/lib/store";
import { autoAssignOn, reprocess, startSweeper } from "@/lib/routing/router";
import { clientMeta, requireStaff, idempotencyKey, isIntake, isSmoke, json, unauthorized, unavailable } from "@/lib/session";
import { parseAnswers, parseStatus } from "@/lib/validate";
import { intake } from "@/lib/intake";
import { afterSafely } from "@/lib/safe-after";
import { safeLog } from "@/lib/safe-error";
import { noteIntakeError, noteUnauthenticated } from "@/lib/ops/health";
import { LANGS, type Lang } from "@/lib/types";

// Never log request or lead bodies (PII).

export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const q = new URL(req.url).searchParams;
  const lang = q.get("language");
  const { leads, total, next } = await store.page({
    status: parseStatus(q.get("status")) ?? undefined,
    state: q.get("state")?.toUpperCase() || undefined,
    practice: q.get("practice") || undefined,
    language: lang && (LANGS as readonly string[]).includes(lang) ? (lang as Lang) : undefined,
    includeTest: true, // the inbox shows test leads, with their badge
  }, q.get("after") ?? undefined);
  // Audit who listed what (counts and filter names only, never lead data).
  await store.record({ leadId: null, actor: actor.id, action: "lead.listed", detail: { count: String(leads.length), filters: [...q.keys()].join(",") } });
  return json({ ok: true, leads, total, next });
}

export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  // A request from our website (secret checked) that we could not take is counted: several in a few minutes alerts staff.
  let fromSite = false;
  const failed = async (res: Response) => { if (fromSite) await noteIntakeError(); return res; };
  try {
    // A request that presents the intake header is the website: its secret must be right. No staff session stands in for it.
    const actor = req.headers.has("x-ffc-intake-secret") ? null : await requireStaff(req);
    if (!actor && !isIntake(req)) {
      if (req.headers.has("x-ffc-intake-secret")) await noteUnauthenticated(); // anyone can send one: shown, never alerted
      return unauthorized(req);
    }
    fromSite = !actor;
    let body: unknown = null;
    let unreadable = false;
    try { body = await req.json(); } catch { unreadable = true; }
    const step2 = !actor && (body as { step?: unknown } | null)?.step === 2;
    // Flood guard for intake (the website forwards the claimant IP in x-forwarded-for): per-IP and global.
    if (!actor) {
      const { ip } = clientMeta(req, isIntake(req));
      // No forwarded client IP (e.g. server-side call without it): skip the per-IP bucket, keep the global one,
      // so one shared "unknown" key cannot lock out every claimant.
      // Step 2 has its own bucket, so answering the questions does not use up a person's submissions.
      const okIp = ip ? await store.allow(`intake:${step2 ? "step2" : "ip"}:${rateKey(ip)}`, 10, 600) : true;
      const okAll = await store.allow("intake:all", 300, 600);
      if (!okIp || !okAll) return Response.json({ ok: false, error: "rate_limited" }, { status: 429, headers: { "retry-after": "600", "cache-control": "no-store" } });
    }
    if (unreadable) return failed(json({ ok: false, error: "invalid_json" }, 400));
    // Website step 2: answers for the lead saved at step 1, matched by that submission's Idempotency-Key.
    if (step2) {
      const key = idempotencyKey(req);
      if (!key) return failed(json({ ok: false, error: "missing_key" }, 422));
      const out = await store.completeIntake(key, parseAnswers(body as Record<string, unknown>));
      if (out === "not_found") return json({ ok: false, error: "not_found" }, 404);
      if (out === "closed") return json({ ok: false, error: "closed" }, 409);
      if (autoAssignOn()) { startSweeper(); afterSafely("lead_reprocess_failed", () => reprocess(out.id)); }
      return json({ ok: true, id: out.id }, 200);
    }
    // A test lead only when the website passes the smoke token BOTH ways; anything less is a real lead.
    const test = !actor && isSmoke(req.headers.get("x-ffc-smoke")) && isSmoke((body as { smoke?: unknown } | null)?.smoke);
    const r = await intake(body, actor ? "manual" : "website", { ...clientMeta(req, !actor && isIntake(req)), key: idempotencyKey(req) }, test);
    if (!r.ok) return failed(json({ ok: false, error: r.error }, 422));
    const { lead } = r;
    // A retried submission (same Idempotency-Key) returns the lead already saved: 200, not a second row.
    return lead.duplicate ? json({ ok: true, id: lead.id, duplicate: true }, 200) : json({ ok: true, id: lead.id }, 201);
  } catch (e) {
    // Never rethrow (Next would print it, cause chain and all) and never wrap with { cause }: label, name and code only.
    safeLog("lead_intake_failed", e);
    if (fromSite) await noteIntakeError().catch(() => undefined);
    return json({ ok: false, error: "server_error" }, 500);
  }
}
