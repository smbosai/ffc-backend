import { db } from "@/db";
import { usingDatabase } from "@/lib/mode";
import type { Db } from "@/lib/repo/firm";
import { boardDb, ringDb } from "@/lib/repo/phone";
import { phoneOff } from "@/lib/phone/guard";
import { routingResult } from "@/lib/phone/routing-result";
import { board, ring } from "@/lib/phone/store";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const off = phoneOff(); if (off) return off;
  const b = usingDatabase() ? await boardDb(db() as unknown as Db, actor.id) : board(actor.id);
  return json({ ok: true, ...b, routing: b.current?.leadId ? await routingResult(b.current.leadId) : null });
}

/** Never in production (phoneOff): a pretend incoming call with a 555 number. */
export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const off = phoneOff(); if (off) return off;
  const lang = ((await req.json().catch(() => null)) as { lang?: unknown } | null)?.lang === "es" ? "es" : "en";
  const number = `(555) 010-0${Math.floor(100 + Math.random() * 100)}`;
  const c = usingDatabase() ? await ringDb(db() as unknown as Db, number, lang) : ring(number, lang);
  return json({ ok: true, id: c.id, routedTo: c.state === "ringing" ? "agents" : "ai" }, 201);
}
