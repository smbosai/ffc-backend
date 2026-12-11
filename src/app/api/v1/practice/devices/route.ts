import { usingDatabase } from "@/lib/mode";
import { databaseFirmUser } from "@/lib/practice/db-portal";
import { myFirmDevices, signOutOtherFirmDevices } from "@/lib/practice/db-team";
import { myDevices, noPractice, requirePractice, signOutOtherDevices } from "@/lib/practice/store";
import { json } from "@/lib/session";

// Each member's own devices. POST signs out every other one.
export async function GET(req: Request) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  return json({ ok: true, devices: usingDatabase() ? await myFirmDevices(req, actor) : myDevices(req, actor) });
}
export async function POST(req: Request) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  if (usingDatabase()) return (await signOutOtherFirmDevices(req, actor)) ? json({ ok: true, devices: await myFirmDevices(req, actor) }) : noPractice();
  await signOutOtherDevices(req, actor);
  return json({ ok: true, devices: myDevices(req, actor) });
}
