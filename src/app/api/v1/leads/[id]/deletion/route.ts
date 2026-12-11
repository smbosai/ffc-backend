import { deleteOnRequest } from "@/lib/deletion";
import { forbidden, json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { DELETION_CHANNELS, DELETION_REQUESTERS, DELETION_VERIFICATIONS, type DeletionRequest } from "@/lib/types";

const STATUS = { not_found: 404, already: 409, no_key: 503, note_has_details: 422 } as const;

// Erasing cannot be undone: admins only, with an explicit confirm.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  if (actor.role !== "admin") return forbidden();
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const pick = <T extends object>(list: T, v: unknown) => (typeof v === "string" && Object.hasOwn(list, v) ? (v as keyof T & string) : null);
  const requestedBy = pick(DELETION_REQUESTERS, b.requestedBy), channel = pick(DELETION_CHANNELS, b.channel), verification = pick(DELETION_VERIFICATIONS, b.verification);
  if (!requestedBy || !channel || !verification || b.confirm !== true) return json({ ok: false, error: "invalid_request" }, 422);
  const request: DeletionRequest = { requestedBy, channel, verification, note: typeof b.note === "string" ? b.note.trim().slice(0, 300) : "", neverContact: b.neverContact !== false };
  const out = await deleteOnRequest((await params).id, actor.id, request);
  if (typeof out === "string") return json({ ok: false, error: out }, STATUS[out]);
  return json({ ok: true, ...out });
}
