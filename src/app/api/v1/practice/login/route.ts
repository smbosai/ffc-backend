import { ipKey } from "@/lib/consent-proof";
import { createHash } from "node:crypto";
import { practicesOn, signIn } from "@/lib/practice/store";
import { clientMeta, json } from "@/lib/session";
import { store } from "@/lib/store";

export async function POST(req: Request) {
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  const b = await req.json().catch(() => null);
  const email = typeof b?.email === "string" ? b.email.trim().toLowerCase().slice(0, 200) : "";
  const password = typeof b?.password === "string" ? b.password.slice(0, 200) : "";
  const who = createHash("sha256").update(email).digest("hex").slice(0, 24);
  // Per email, and per address so one source cannot try many emails.
  if (!(await store.allow(`practice:login-ip:${ipKey(clientMeta(req).ip)}`, 60, 900)) || !(await store.allow(`practice:login:${who}`, 10, 900))) return json({ ok: false, error: "rate_limited" }, 429);
  const s = email && password ? await signIn(email, password) : null;
  return s ? json({ ok: true, token: s.token }) : json({ ok: false, error: "invalid_login" }, 401);
}
