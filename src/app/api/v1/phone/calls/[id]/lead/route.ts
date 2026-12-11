import { db } from "@/db";
import { usingDatabase } from "@/lib/mode";
import type { Db } from "@/lib/repo/firm";
import { PHONE_CONSENT_VERSION } from "@/lib/consent";
import { callDb, linkLeadDb } from "@/lib/repo/phone";
import { intake } from "@/lib/intake";
import { phoneOff } from "@/lib/phone/guard";
import { getCall } from "@/lib/phone/store";
import { PRACTICES, STATES } from "@/lib/practices";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Never log request bodies (PII).

/** The answers typed during a call become a lead through the same intake as the website. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const off = phoneOff(); if (off) return off;
  const { id } = await params;
  const call = usingDatabase() ? await callDb(db() as unknown as Db, id) : getCall(id);
  if (!call) return json({ ok: false, error: "not_found" }, 404);
  if (call.agentId !== actor.id) return json({ ok: false, error: "not_yours" }, 403);
  if (call.state !== "active" && !(call.state === "ended" && !call.disposition)) return json({ ok: false, error: "wrong_state" }, 409);
  if (call.leadId) return json({ ok: true, id: call.leadId, duplicate: true });
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const state = STATES.find((s) => s === b.state) ?? "";
  const practice = PRACTICES.find((p) => p.slug === b.accidentType);
  const r = await intake({
    ...b,
    accidentType: practice?.name ?? "",
    consent: b.consent === true, // the agent's tick: the caller said yes
    consentVersion: PHONE_CONSENT_VERSION,
    lang: b.lang,
    // Only what the call itself gives us. No IP or browser: the agent's are not the caller's.
    source: { url: "", state, city: "", practice: practice?.slug ?? "", lang: b.lang },
  }, "phone_agent", { ip: "", userAgent: "", key: `call-${call.id}`, actor: actor.id });
  if (!r.ok) return json({ ok: false, error: r.error }, 422);
  if (usingDatabase()) await linkLeadDb(db() as unknown as Db, call.id, actor.id, r.lead.id);
  else call.leadId = r.lead.id;
  return json({ ok: true, id: r.lead.id }, 201);
}
