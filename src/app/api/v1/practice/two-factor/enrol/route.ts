import { rateKey } from "@/lib/consent-proof";
import { enrol, practicesOn } from "@/lib/practice/store";
import { trustFrom, withCookie } from "@/lib/practice/trust-request";
import { clientMeta, json } from "@/lib/session";
import { store } from "@/lib/store";

// Setting up two-step sign-in, with the password-only session from sign-in. Body: {} for the key, { code, trust? } to confirm.
export async function POST(req: Request) {
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  if (!(await store.allow(`practice:2fa-ip:${rateKey(clientMeta(req).ip)}`, 60, 900))) return json({ ok: false, error: "rate_limited" }, 429);
  const b = await req.json().catch(() => null);
  const r = await enrol(req, typeof b?.code === "string" ? b.code.slice(0, 20) : undefined, b?.trust === true ? trustFrom(req) : undefined, req.headers.get("user-agent") ?? "");
  if (typeof r === "object") {
    if (!("backupCodes" in r)) return json({ ok: true, ...r });
    return withCookie(json({ ok: true, backupCodes: r.backupCodes }), r.cookie);
  }
  return json({ ok: false, error: r === "wrong" ? "wrong_code" : r }, r === "unauthorized" ? 401 : r === "locked" ? 429 : 409);
}
