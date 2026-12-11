import { usingDatabase } from "@/lib/mode";
import { conversions, conversionSettings, EVENTS, exportConversions, saveConversionSettings } from "@/lib/reports/conversions";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// Admin only. Sample mode until settings and firm acknowledgements are in the database.
const off = () => json({ ok: false, error: "not_available" }, 404);

async function summary() {
  const all = await conversions();
  return EVENTS.flatMap((event) => (["gclid", "braid"] as const).map((file) => {
    const found = all.filter((c) => c.event === event && c.file === file), of = found.filter((c) => !c.beforeClick);
    return { event, file, ready: of.filter((c) => !c.exportedAt).length, exported: of.filter((c) => c.exportedAt).length, beforeClick: found.length - of.length };
  }));
}

export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (usingDatabase()) return off();
  return json({ ok: true, settings: conversionSettings(), counts: await summary() });
}

// Names and values per event.
export async function PUT(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (usingDatabase()) return off();
  const saved = saveConversionSettings(await req.json().catch(() => null));
  if (!saved) return json({ ok: false, error: "invalid_settings" }, 422);
  await store.record({ leadId: null, actor: actor.id, action: "conversion.settings", detail: Object.fromEntries(EVENTS.map((k) => [k, `${saved[k].name} / ${saved[k].value || "no value"}`])) });
  return json({ ok: true, settings: saved });
}

// Body: { file: "gclid" | "braid", again?: true }. A POST, because it marks what it hands out.
export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  if (usingDatabase()) return off();
  const b = await req.json().catch(() => null);
  if (b?.file !== "gclid" && b?.file !== "braid") return json({ ok: false, error: "invalid_body" }, 422);
  return json({ ok: true, ...(await exportConversions(b.file, b.again === true, actor.id)), counts: await summary() });
}
