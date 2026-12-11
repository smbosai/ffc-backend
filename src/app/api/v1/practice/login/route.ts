import { rateKey } from "@/lib/consent-proof";
import { practicesOn, signIn } from "@/lib/practice/store";
import { clientMeta, json } from "@/lib/session";
import { store } from "@/lib/store";

export async function POST(req: Request) {
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  const b = await req.json().catch(() => null);
  const email = typeof b?.email === "string" ? b.email.trim().toLowerCase().slice(0, 200) : "";
  const password = typeof b?.password === "string" ? b.password.slice(0, 200) : "";
  const who = rateKey(email);
  // Per email, and per address so one source cannot try many emails.
  if (!(await store.allow(`practice:login-ip:${rateKey(clientMeta(req).ip)}`, 60, 900)) || !(await store.allow(`practice:login:${who}`, 10, 900))) return json({ ok: false, error: "rate_limited" }, 429);
  const s = email && password ? await signIn(email, password, req.headers.get("cookie") ?? "") : null;
  return s ? json({ ok: true, ...s }) : json({ ok: false, error: "invalid_login" }, 401);
}
