import { requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { usingDatabase } from "@/lib/mode";
import { changeOwnPassword } from "@/lib/staff";

// POST { currentPassword, newPassword }. Min 12 chars. Signs out every OTHER session (this device gets a fresh token in the response). Allowed while a change is forced.
export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req, { allowPasswordChange: true });
  if (!actor) return unauthorized(req);
  if (!usingDatabase()) return json({ ok: false, error: "requires_database" }, 501);
  let b: { currentPassword?: unknown; newPassword?: unknown };
  try { b = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  if (typeof b.currentPassword !== "string" || typeof b.newPassword !== "string") return json({ ok: false, error: "invalid_body" }, 422);
  if (b.newPassword.length < 12 || b.newPassword.length > 128) return json({ ok: false, error: "weak_password" }, 422);
  if (b.newPassword === b.currentPassword) return json({ ok: false, error: "same_password" }, 422);
  const r = await changeOwnPassword(req.headers, actor.id, b.currentPassword, b.newPassword);
  // `token` replaces the caller's old one: every session, including this one, was reissued.
  return r ? json({ ok: true, token: r.token }) : json({ ok: false, error: "wrong_password" }, 403);
}
