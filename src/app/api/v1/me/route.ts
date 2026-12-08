import { getActor, json, unauthorized, unavailable } from "@/lib/session";
import { usingDatabase } from "@/lib/mode";
import { mustChangePassword } from "@/lib/staff";

// Allowed while a password change is pending (the UI needs to learn that). Exposes only id, role and that flag.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await getActor(req, { allowPasswordChange: true });
  if (!actor) return unauthorized(req);
  return json({ ok: true, id: actor.id, role: actor.role, mustChangePassword: usingDatabase() ? await mustChangePassword(actor.id) : false });
}
