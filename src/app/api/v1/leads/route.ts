import { store } from "@/lib/store";
import { clientMeta, getActor, isIntake, json, unauthorized, unavailable } from "@/lib/session";
import { parseIntake, parseStatus } from "@/lib/validate";
import { LANGS, type Lang } from "@/lib/types";

// Never log request or lead bodies (PII).

export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await getActor(req);
  if (!actor) return unauthorized();
  const q = new URL(req.url).searchParams;
  const lang = q.get("language");
  const leads = await store.list({
    status: parseStatus(q.get("status")) ?? undefined,
    state: q.get("state")?.toUpperCase() || undefined,
    accidentType: q.get("accidentType") || undefined,
    language: lang && (LANGS as readonly string[]).includes(lang) ? (lang as Lang) : undefined,
  });
  return json({ ok: true, leads });
}

export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await getActor(req);
  if (!actor && !isIntake(req)) return unauthorized();
  let body: unknown;
  try { body = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  const r = parseIntake(body);
  if (!r.ok) return json({ ok: false, error: r.error }, 422);
  // Save first, alert second: persist before anything else (notifications, forwarding) can fail.
  const lead = await store.create(r.value, actor ? "manual" : "website", clientMeta(req));
  return json({ ok: true, id: lead.id }, 201);
}
