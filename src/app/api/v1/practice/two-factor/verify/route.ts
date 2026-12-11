import { rateKey } from "@/lib/consent-proof";
import { completeSignIn, practicesOn } from "@/lib/practice/store";
import { trustFrom, withCookie } from "@/lib/practice/trust-request";
import { clientMeta, json } from "@/lib/session";
import { store } from "@/lib/store";

// Second step of firm sign-in. Body: { challenge, code } or { challenge, backupCode }, optionally trust: true. Wrong codes lock the account
// for 15 minutes after 5; one address is also limited.
export async function POST(req: Request) {
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  if (!(await store.allow(`practice:2fa-ip:${rateKey(clientMeta(req).ip)}`, 60, 900))) return json({ ok: false, error: "rate_limited" }, 429);
  const b = await req.json().catch(() => null);
  const text = (v: unknown) => (typeof v === "string" ? v.slice(0, 100) : undefined);
  const r = await completeSignIn(text(b?.challenge) ?? "", { code: text(b?.code), backupCode: text(b?.backupCode) }, b?.trust === true ? trustFrom(req) : undefined, req.headers.get("user-agent") ?? "");
  if (typeof r === "object") return withCookie(json({ ok: true, token: r.token }), r.cookie);
  return json({ ok: false, error: r === "wrong" ? "wrong_code" : r === "locked" ? "locked" : "sign_in_again" }, r === "locked" ? 429 : 401);
}
