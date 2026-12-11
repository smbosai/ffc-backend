// Presence and calls. SAMPLE MODE ONLY: kept in memory, so no database migration happens before the design is
// reviewed. With a database the phone API answers 404 (see ./guard). Caller numbers are PII: never log them.
import { telephony } from "../telephony/provider";
import { store } from "../store";
import type { AuditAction } from "../types";
import { TRANSFER_TARGETS, type Call, type CallView, type Disposition, type Presence } from "./types";

type State = { presence: Map<string, Presence>; calls: Call[] };
const g = globalThis as unknown as { __ffcPhone?: State };
const state = (): State => (g.__ffcPhone ??= { presence: new Map(), calls: [] });
export const resetPhone = () => { g.__ffcPhone = undefined; };

const now = () => new Date().toISOString();
const audit = (agentId: string, action: AuditAction, detail: Record<string, string>, leadId: string | null = null) => store.record({ leadId, actor: agentId, action, detail });

export const presenceOf = (id: string): Presence => state().presence.get(id) ?? "away"; // nobody gets calls until they say so
export const availableAgents = () => [...state().presence].filter(([, p]) => p === "available").map(([id]) => id);
export async function setPresence(id: string, p: Presence) {
  state().presence.set(id, p);
  await audit(id, "phone.presence", { presence: p });
  // Calls still ringing with nobody left to take them go on to the AI agent.
  for (const c of state().calls) if (c.state === "ringing" && !takers(c).length) c.state = "to_ai";
}

const takers = (c: Call) => availableAgents().filter((a) => !c.declinedBy.includes(a));

/** A call arrives. THE routing decision: people if anyone is Available, otherwise the AI agent. TODO(ai-agent). */
export function ring(from: string, lang: "en" | "es"): Call {
  const c: Call = { id: crypto.randomUUID(), from, lang, state: availableAgents().length ? "ringing" : "to_ai", startedAt: now(), answeredAt: null, endedAt: null, agentId: "", agentName: "", declinedBy: [], muted: false, held: false, transferredTo: "", disposition: "", notes: "", leadId: "" };
  state().calls.unshift(c);
  state().calls.length = Math.min(state().calls.length, 100);
  return c;
}

export function eraseCalls(numbers: string[]) {
  const mine = new Set(numbers.map((n) => n.replace(/\D/g, "").slice(-10)).filter(Boolean));
  for (const c of state().calls) if (mine.has(c.from.replace(/\D/g, "").slice(-10))) { c.from = ""; c.notes = ""; }
}
export const getCall = (id: string) => state().calls.find((c) => c.id === id) ?? null;
export const mask = (n: string) => `(•••) •••-••${n.replace(/\D/g, "").slice(-2)}`;
export const view = (c: Call, me: string): CallView => {
  const { declinedBy, ...rest } = c;
  void declinedBy; // who passed on a call stays on the server
  const mine = c.agentId === me;
  return { ...rest, mine, from: mine ? c.from : mask(c.from), notes: mine ? c.notes : "" };
};

/** Calls this agent should see: ringing for them, their open call, and the recent log. */
export function board(me: string) {
  const calls = state().calls;
  const open = calls.find((c) => c.agentId === me && (c.state === "active" || (c.state === "ended" && !c.disposition)));
  const ringing = presenceOf(me) === "available" ? calls.findLast((c) => c.state === "ringing" && !c.declinedBy.includes(me)) : undefined;
  return {
    presence: presenceOf(me),
    ringing: ringing ? view(ringing, me) : null,
    current: open ? view(open, me) : null,
    log: calls.filter((c) => c.state !== "ringing").slice(0, 20).map((c) => view(c, me)),
  };
}

export type Action = "answer" | "decline" | "mute" | "hold" | "transfer" | "hangup" | "wrapup";
export type ActionError = "not_found" | "not_yours" | "wrong_state" | "busy" | "missing_disposition" | "unknown_target";

export async function act(id: string, action: Action, me: { id: string; name: string }, o: { on?: boolean; to?: string; disposition?: Disposition; notes?: string } = {}): Promise<Call | ActionError> {
  const c = getCall(id);
  if (!c) return "not_found";
  if (action === "answer") {
    if (c.state !== "ringing") return "wrong_state";
    if (board(me.id).current) return "busy"; // finish the last call first
    c.state = "active"; c.agentId = me.id; c.agentName = me.name; c.answeredAt = now(); // claimed before any await
    state().presence.set(me.id, "busy");
    await telephony().answer(c.id, me.id);
    await audit(me.id, "phone.answered", { callId: c.id });
    return c;
  }
  if (action === "decline") {
    if (c.state !== "ringing") return "wrong_state";
    c.declinedBy.push(me.id);
    if (!takers(c).length) c.state = "declined"; // TODO(ai-agent): nobody left to ring, hand it on
    await telephony().decline(c.id, me.id);
    await audit(me.id, "phone.declined", { callId: c.id });
    return c;
  }
  if (c.agentId !== me.id) return "not_yours";
  if (action === "wrapup") {
    if (c.state !== "ended" || c.disposition) return "wrong_state";
    const d = c.leadId ? "lead_created" : o.disposition;
    if (!d || (d === "lead_created" && !c.leadId)) return "missing_disposition";
    c.disposition = d; c.notes = (o.notes ?? c.notes).slice(0, 4000);
    state().presence.set(me.id, "available");
    if (c.leadId && c.notes.trim()) await store.addNote(c.leadId, me.id, c.notes.trim());
    await audit(me.id, "phone.disposition", { callId: c.id, disposition: d }, c.leadId || null);
    return c;
  }
  if (c.state !== "active") return "wrong_state";
  if (action === "mute") { c.muted = Boolean(o.on); await telephony().mute(c.id, c.muted); }
  else if (action === "hold") { c.held = Boolean(o.on); await telephony().hold(c.id, c.held); }
  else {
    if (action === "transfer") {
      if (!o.to || !Object.hasOwn(TRANSFER_TARGETS, o.to)) return "unknown_target";
      c.transferredTo = TRANSFER_TARGETS[o.to as keyof typeof TRANSFER_TARGETS]; await telephony().transfer(c.id, o.to);
    }
    else await telephony().hangUp(c.id);
    c.state = "ended"; c.endedAt = now();
    await audit(me.id, "phone.ended", { callId: c.id, how: action });
  }
  return c;
}
