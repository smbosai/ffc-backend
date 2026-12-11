import { rateKey } from "@/lib/consent-proof";
import { acceptInviteAndEnrol, practicesOn } from "@/lib/practice/store";
import { clientMeta, json } from "@/lib/session";
import { store } from "@/lib/store";

export async function POST(req: Request) {
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  const { ip } = clientMeta(req);
  if (!(await store.allow(`practice:invite:${rateKey(ip)}`, 20, 600)) || !(await store.allow("practice:invite:all", 200, 600)))
    return json({ ok: false, error: "rate_limited" }, 429);
  const b = await req.json().catch(() => null);
  if (typeof b?.token !== "string" || typeof b?.password !== "string") return json({ ok: false, error: "invalid_body" }, 422);
  if (b.password.length < 12 || b.password.length > 200) return json({ ok: false, error: "weak_password" }, 422);
  const r = await acceptInviteAndEnrol(b.token.slice(0, 100), b.password);
  return r === "gone" ? json({ ok: false, error: "invite_gone" }, 410) : json({ ok: true, token: r.token }, 201);
}
