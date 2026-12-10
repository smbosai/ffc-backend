import { store } from "@/lib/store";
import { forbidden, requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { parseAttorney } from "@/lib/validate";
import type { AttorneyInput } from "@/lib/validate";

// Attorney clients we refer leads to. Any staff can read; only admins create/change them.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  if (!(await requireStaff(req))) return unauthorized(req);
  return json({ ok: true, attorneys: await store.attorneys() });
}

export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  let body: unknown;
  try { body = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  const r = parseAttorney(body);
  if (!r.ok) return json({ ok: false, error: r.error }, 422);
  return json({ ok: true, attorney: await store.createAttorney(r.value as AttorneyInput, actor.id) }, 201);
}
