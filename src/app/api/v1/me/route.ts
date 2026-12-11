import { requireStaff, json, unauthorized, unavailable } from "@/lib/session";
import { usingDatabase } from "@/lib/mode";
import { displayName, mustChangePassword } from "@/lib/staff";

// Allowed while setup is pending (password change, two-step sign-in) (the UI needs to learn that). Exposes only your own id, name, role and that flag.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req, { allowSetup: true });
  if (!actor) return unauthorized(req);
  const name = usingDatabase() ? await displayName(actor.id) : "Dev Admin";
  return json({ ok: true, id: actor.id, role: actor.role, name, mustChangePassword: usingDatabase() ? await mustChangePassword(actor.id) : false });
}
