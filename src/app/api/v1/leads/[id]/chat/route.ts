import { transcriptFor } from "@/lib/qualifier/chat-session";
import { store } from "@/lib/store";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Redacted chat transcript, staff only. Reading it is audited like reading the lead.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const { id } = await params;
  if (!(await store.get(id))) return json({ ok: false, error: "not_found" }, 404);
  await store.record({ leadId: id, actor: actor.id, action: "lead.viewed", detail: { part: "chat" } });
  return json({ ok: true, chats: await transcriptFor(id) });
}
