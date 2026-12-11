import { db } from "@/db";
import type { Db } from "@/lib/repo/firm";
import { pausesInForce } from "@/lib/repo/pause";
import { usingDatabase } from "@/lib/mode";
import { termsOk } from "@/lib/billing/terms";
import { pauseOf } from "@/lib/receiving";
import { store } from "@/lib/store";
import { forbidden, requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { parseAttorney } from "@/lib/validate";
import type { AttorneyInput } from "@/lib/validate";

// Attorney clients we refer leads to. Any staff can read; only admins create/change them.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  if (!(await requireStaff(req))) return unauthorized(req);
  const attorneys = await store.attorneys();
  const paused = usingDatabase() ? await pausesInForce(db() as unknown as Db) : Object.fromEntries(attorneys.map((a) => [a.id, pauseOf(a.id)]).filter(([, p]) => p));
  return json({ ok: true, attorneys, paused, noTerms: attorneys.filter((a) => !termsOk(a.id)).map((a) => a.id) });
}

export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  let body: unknown;
  try { body = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  const r = parseAttorney(body);
  if (!r.ok) return r.error === "types_required" ? json({ ok: false, error: r.error, message: "Pick at least one type or All types." }, 400) : json({ ok: false, error: r.error }, 422);
  return json({ ok: true, attorney: await store.createAttorney(r.value as AttorneyInput, actor.id) }, 201);
}
