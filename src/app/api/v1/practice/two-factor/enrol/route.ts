import { enrol, practicesOn } from "@/lib/practice/store";
import { clientMeta, json } from "@/lib/session";
import { store } from "@/lib/store";

// Setting up two-step sign-in, with the password-only session from sign-in. Body: {} for the key, { code } to confirm.
export async function POST(req: Request) {
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404);
  if (!(await store.allow(`practice:2fa-ip:${clientMeta(req).ip || "unknown"}`, 60, 900))) return json({ ok: false, error: "rate_limited" }, 429);
  const code = (await req.json().catch(() => null))?.code;
  const r = await enrol(req, typeof code === "string" ? code.slice(0, 20) : undefined);
  if (typeof r === "object") return json({ ok: true, ...r });
  return json({ ok: false, error: r === "wrong" ? "wrong_code" : r }, r === "unauthorized" ? 401 : r === "locked" ? 429 : 409);
}
