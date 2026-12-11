import { db } from "@/db";
import { usingDatabase } from "@/lib/mode";
import type { Db } from "@/lib/repo/firm";
import { phoneOff } from "@/lib/phone/guard";
import { presenceDb, setPresenceDb } from "@/lib/repo/phone";
import { presenceOf, setPresence } from "@/lib/phone/store";
import { PRESENCE, type Presence } from "@/lib/phone/types";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const off = phoneOff(); if (off) return off;
  return json({ ok: true, presence: usingDatabase() ? await presenceDb(db() as unknown as Db, actor.id) : presenceOf(actor.id) });
}

export async function PUT(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const off = phoneOff(); if (off) return off;
  const p = ((await req.json().catch(() => null)) as { presence?: unknown } | null)?.presence;
  if (!(PRESENCE as readonly unknown[]).includes(p)) return json({ ok: false, error: "invalid_presence" }, 422);
  if (usingDatabase()) await setPresenceDb(db() as unknown as Db, actor.id, p as Presence);
  else await setPresence(actor.id, p as Presence);
  return json({ ok: true, presence: p });
}
