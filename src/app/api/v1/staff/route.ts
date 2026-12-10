import { forbidden, requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { usingDatabase } from "@/lib/mode";
import { createStaff, listStaff } from "@/lib/staff";

// Admin only. Staff live in Postgres (Better Auth), so these need a database.
const noDb = () => json({ ok: false, error: "staff_requires_database" }, 501);

export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (!usingDatabase()) return noDb();
  return json({ ok: true, staff: await listStaff() });
}

// POST { email, name, role? } -> { id, tempPassword }. The one-time password is returned ONCE and never logged or stored.
export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (!usingDatabase()) return noDb();
  let b: { email?: unknown; name?: unknown; role?: unknown };
  try { b = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  const email = typeof b.email === "string" ? b.email.trim().slice(0, 200) : "";
  const name = typeof b.name === "string" ? b.name.trim().slice(0, 120) : "";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !name) return json({ ok: false, error: "invalid_staff" }, 422);
  const role = b.role === "admin" ? "admin" : "agent";
  const r = await createStaff({ email, name, role }, actor.id);
  if (!r.ok) return json({ ok: false, error: r.error }, r.error === "exists" ? 409 : 500);
  return json({ ok: true, id: r.id, tempPassword: r.tempPassword }, 201);
}
