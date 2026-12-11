import { myDevices, noPractice, requirePractice, signOutOtherDevices } from "@/lib/practice/store";
import { json } from "@/lib/session";

// Each member's own trusted devices. POST signs out every other device.
export async function GET(req: Request) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  return json({ ok: true, devices: myDevices(req, actor) });
}
export async function POST(req: Request) {
  const actor = await requirePractice(req);
  if (!actor) return noPractice();
  await signOutOtherDevices(req, actor);
  return json({ ok: true, devices: myDevices(req, actor) });
}
