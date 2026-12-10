import { devStubAllowed } from "@/lib/mode";
import { phoneOff } from "@/lib/phone/guard";
import { routingResult } from "@/lib/phone/routing-result";
import { board, ring } from "@/lib/phone/store";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const off = phoneOff(); if (off) return off;
  const b = board(actor.id);
  return json({ ok: true, ...b, routing: b.current?.leadId ? await routingResult(b.current.leadId) : null });
}

/** Sample mode only: a pretend incoming call with a 555 number. */
export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const off = phoneOff(); if (off) return off;
  if (!devStubAllowed()) return json({ ok: false, error: "not_available" }, 404);
  const lang = ((await req.json().catch(() => null)) as { lang?: unknown } | null)?.lang === "es" ? "es" : "en";
  const c = ring(`(555) 010-0${Math.floor(100 + Math.random() * 100)}`, lang);
  return json({ ok: true, id: c.id, routedTo: c.state === "ringing" ? "agents" : "ai" }, 201);
}
