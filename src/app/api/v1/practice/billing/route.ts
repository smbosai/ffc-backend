import { billingOn } from "@/lib/billing/terms";
import { usingDatabase } from "@/lib/mode";
import { databaseFirmUser, databasePortal } from "@/lib/practice/db-portal";
import { noPractice, practiceBilling, requirePractice } from "@/lib/practice/store";
import { clientMeta, json } from "@/lib/session";

// Owners only: their own firm's terms and charges (the firm id comes from the session).
const refuse = (actor: { memberRole: string }) => (actor.memberRole !== "owner" ? json({ ok: false, error: "owner_only" }, 403) : billingOn() || usingDatabase() ? null : json({ ok: false, error: "not_available" }, 404));

// With a database: terms and accepting them. Charges and disputes arrive with the ledger.
export async function GET(req: Request) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  return refuse(actor) ?? json({ ok: true, ...(usingDatabase() ? await databasePortal(actor).terms() : practiceBilling(actor).view()) });
}

// Body: { version, hash } to accept terms, or { action: "dispute", chargeId, note }
export async function POST(req: Request) {
  const actor = usingDatabase() ? await databaseFirmUser(req) : await requirePractice(req);
  if (!actor) return noPractice();
  const no = refuse(actor);
  if (no) return no;
  const b = await req.json().catch(() => null);
  if (b?.action === "dispute") {
    if (usingDatabase()) return json({ ok: false, error: "not_available" }, 404);
    const note = typeof b.note === "string" ? b.note.trim().slice(0, 1000) : "";
    if (typeof b.chargeId !== "string" || !note) return json({ ok: false, error: "invalid_body" }, 422);
    const done = await practiceBilling(actor).dispute(b.chargeId, note);
    if (done === "not_found") return json({ ok: false, error: done }, 404);
    return done === "ok" ? json({ ok: true }) : json({ ok: false, error: done }, done === "has_contact" ? 422 : 409);
  }
  if (!Number.isInteger(b?.version) || typeof b?.hash !== "string") return json({ ok: false, error: "invalid_body" }, 422);
  const { ip, userAgent } = clientMeta(req, false);
  const out = await (usingDatabase() ? databasePortal(actor) : practiceBilling(actor)).accept(b.version, b.hash, { ip, userAgent });
  if (out === "not_found") return json({ ok: false, error: out }, 404);
  return out === "ok" ? json({ ok: true }) : json({ ok: false, error: out }, 409);
}
