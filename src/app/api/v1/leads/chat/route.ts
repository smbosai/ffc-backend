import { rateKey } from "@/lib/consent-proof";
import { chatOn, chatTurn } from "@/lib/qualifier/chat-session";
import { store } from "@/lib/store";
import { clientMeta, idempotencyKey, isIntake, json, unauthorized, unavailable } from "@/lib/session";

// Website chat, server to server: same secret and visitor key as the form. Never log request bodies (PII).
export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  if (!isIntake(req)) return unauthorized(req);
  if (!chatOn()) return json({ ok: false, error: "chat_off" }, 404);
  const key = idempotencyKey(req);
  if (!key) return json({ ok: false, error: "missing_key" }, 422);
  const { ip } = clientMeta(req, true);
  const okIp = ip ? await store.allow(`chat:ip:${rateKey(ip)}`, 80, 600) : true;
  if (!okIp || !(await store.allow("chat:all", 2000, 600))) return json({ ok: false, error: "rate_limited" }, 429);
  let b: Record<string, unknown>;
  try { b = (await req.json()) as Record<string, unknown>; } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  const r = await chatTurn(key, b?.lang === "es" ? "es" : "en", {
    text: typeof b?.text === "string" ? b.text : undefined,
    choice: typeof b?.choice === "string" ? b.choice : undefined,
  });
  if (r === "not_found") return json({ ok: false, error: r }, 404);
  if (r === "closed" || r === "busy") return json({ ok: false, error: r }, 409);
  return json({ ok: true, ...r });
}
