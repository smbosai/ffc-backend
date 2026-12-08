import { getActor, json, unauthorized, unavailable } from "@/lib/session";

export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await getActor(req);
  return actor ? json({ ok: true, id: actor.id, role: actor.role }) : unauthorized();
}
