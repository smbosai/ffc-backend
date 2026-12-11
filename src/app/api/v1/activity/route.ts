import { ACTIVITY_LIMIT, describe } from "@/lib/activity";
import { usingDatabase } from "@/lib/mode";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { listStaff } from "@/lib/staff";
import { store } from "@/lib/store";

// Admin only. ?lead=<id> or ?firm=<id> (exactly one).
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const q = new URL(req.url).searchParams;
  const leadId = q.get("lead") ?? "", attorneyId = q.get("firm") ?? "";
  if (Boolean(leadId) === Boolean(attorneyId)) return json({ ok: false, error: "lead_or_firm" }, 422);
  const events = await store.activity(leadId ? { leadId } : { attorneyId }, ACTIVITY_LIMIT);
  const staff = new Map<string, string>(usingDatabase() ? (await listStaff()).map((s) => [s.id, s.name]) : []);
  const firms = new Map((await store.attorneys()).map((a) => [a.id, a.firm]));
  const who = (id: string) => (id.startsWith("system:") || id === "intake" ? "System" : id.startsWith("practice:") ? "Firm user" : staff.get(id) ?? (id.startsWith("ai") ? "Assistant" : "Staff"));
  return json({ ok: true, items: describe(events, who, (id) => firms.get(id) ?? "Unknown firm") });
}
