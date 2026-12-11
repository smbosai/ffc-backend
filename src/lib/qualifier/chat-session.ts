// Server side of the web chat: one conversation per website submission, answers written through the same
// fill-empty-only path as form step 2, then rules + router. SAMPLE MODE ONLY. Conversations have a database home
// (./chat-store), but the chat stays off with a database until what it drives (routing, firms) is there too.
import { tellFirmsOfStop, tellStaffAboutLinked } from "../messaging/stop-notice";
import type { CreditReason } from "../billing/reasons";
import { canComplete } from "../intake-complete";
import { usingDatabase } from "../mode";
import { referralState } from "../practice/referral-state";
import { autoAssignOn, reprocess, withdraw } from "../routing/router";
import { store } from "../store";
import type { Lang } from "../types";
import { parseAnswers } from "../validate";
import { chatStep, chips, startChat, type ChatEnd, type ChatState, type ChatStep, type Chip } from "./chat";
import { screen } from "./orchestrator";
import { chats } from "./chat-store";
import { render } from "./templates";
import { mockModel } from "./mock-model"; // the real model provider is Carlos's open decision

export const CHAT_ACTOR = "ai:chat-v1";
export const chatOn = () => !usingDatabase() && process.env.NODE_ENV !== "production";

export const eraseChat = (leadId: string) => chats().erase(leadId);
export const transcriptFor = async (leadId: string) => (await chats().states(leadId)).map((s) => ({ end: s.end, lang: s.lang, transcript: s.transcript }));

/** Step 2 rules (website lead, not referred, inside the window), and not a lead staff already finished with. */
async function stillOpen(leadId: string) {
  const l = await store.get(leadId);
  return !!l && l.status !== "closed_lost" && l.status !== "signed" && canComplete(l, (await store.referrals(leadId)).length);
}

export interface ChatReply { messages: ChatStep["messages"]; chips: Chip[]; done: boolean }
const view = (state: ChatState, messages: ChatStep["messages"]): ChatReply => ({ messages, chips: chips(state), done: state.end !== null });

/** What staff must do when the chat ends without a clean set of answers. Ids and codes only, no claimant text. */
const TASK: Partial<Record<ChatEnd, string>> = {
  human: "CALLBACK REQUESTED from chat: the person asked for, or needs, a person.",
  stop: "DO NOT CONTACT (DNC): asked us to stop contacting them. Do NOT call, text or email; staff review only.",
  lawyer: "Says they already have a lawyer. Do NOT refer or follow up about this accident; staff review only.",
  emergency: "URGENT: possible emergency mentioned in chat. Call now.",
  self_harm: "URGENT: possible self-harm mentioned in chat. Call now.",
  wrongful_death: "URGENT: wrongful death. A person must call; no automated follow-up.",
  minor: "STAFF REVIEW: the person in chat may be a minor.",
  third_party: "STAFF REVIEW: someone is writing for another person.",
  out_of_area: "STAFF REVIEW: accident may be outside our states.",
};

/** Once a firm has acknowledged or signed, "my lawyer" may well BE that firm: staff decide, nothing changes by itself. */
const HELD_TASK = {
  lawyer: "URGENT: Client said they have a lawyer. A firm already has this lead, so nothing was withdrawn or billed differently. Staff: withdraw with a reason, or note that it is that firm's own client.",
  stop: "URGENT: Client asked not to be contacted: tell the firm. DO NOT CONTACT (DNC): no FFC calls, texts or email. Nothing was withdrawn or billed differently; staff decide.",
};
async function heldByFirm(leadId: string) {
  if ((await store.get(leadId))?.status === "signed") return true;
  return (await store.referrals(leadId)).some((r) => {
    const st = referralState(r.id);
    if (st.revokedAt || ["declined", "expired", "withdrawn"].includes(r.outcome)) return false;
    return !!st.acknowledgedAt || r.outcome === "accepted" || r.outcome === "signed";
  });
}

/**
 * "I have a lawyer" and "stop contacting me" always win over an earlier answer or a finished chat. A referral no firm
 * has acknowledged yet is withdrawn (credit reason code, billing/reasons) and the lead closed. Returns the staff note.
 */
async function honour(leadId: string, how: "lawyer" | "stop"): Promise<string> {
  const held = await heldByFirm(leadId);
  // The one answer the chat may change (no -> yes). Audited like any update.
  if (how === "lawyer" && (await store.get(leadId))?.represented !== "yes") await store.updateQualifier(leadId, { represented: "yes" }, "ai");
  // Same event the text-message flow records; refer() refuses a lead (or phone number) that has it.
  if (how === "stop") await store.record({ leadId, actor: CHAT_ACTOR, action: "sms.opt_out", detail: { channel: "chat" } });
  await tellStaffAboutLinked(leadId, how, CHAT_ACTOR);
  if (held) { if (how === "stop") await tellFirmsOfStop(leadId, CHAT_ACTOR); return HELD_TASK[how]; }
  await takeBack(leadId, how);
  return (await heldByFirm(leadId)) ? HELD_TASK[how] : TASK[how]!; // opened while we were taking it back
}

async function takeBack(leadId: string, how: "lawyer" | "stop") {
  const reason: CreditReason = how === "lawyer" ? "client_has_lawyer" : "do_not_contact";
  if (!(await withdraw(leadId, CHAT_ACTOR, { reason }, { unopened: true }))) return; // opened meanwhile = staff decide
  // Taken back from a firm: close it. Staff can move it again.
  const lead = await store.get(leadId);
  if (!lead || lead.status === "closed_lost") return;
  const from = lead.status;
  const out = await store.setStatus(leadId, "closed_lost", "system", from);
  if (!out || out === "conflict") return; // someone just moved it: theirs stands
  await store.record({ leadId, actor: "system", action: "lead.move_reason", detail: { from, to: "closed_lost", reason } });
}

async function apply(leadId: string, key: string, step: ChatStep) {
  if (Object.keys(step.answers).length) await store.completeIntake(key, parseAnswers(step.answers), "chat");
  const how = step.state.end;
  if (!how) return;
  const task = how === "lawyer" || how === "stop" ? await honour(leadId, how) : TASK[how];
  if (task) {
    // A pending review row is the hold: refer() (manual or automatic) refuses until a staff member has looked.
    await store.addSuggestion(leadId, { source: CHAT_ACTOR, fields: {}, unmapped: { chat: how }, transcript: step.state.transcript });
    await store.addNote(leadId, CHAT_ACTOR, task);
  } else if (autoAssignOn()) {
    await reprocess(leadId);
  }
}

export async function chatTurn(key: string, lang: Lang, input: { text?: string; choice?: string }): Promise<ChatReply | "not_found" | "closed" | "busy"> {
  const c = chats();
  const found = await c.take(key);
  if (found === "busy") return "busy";
  if (!found) {
    const lead = await store.completeIntake(key, parseAnswers({})); // adds nothing; finds the lead and checks it is still open
    if (typeof lead === "string") return lead;
    if (!(await stillOpen(lead.id))) return "closed";
    const first = startChat(lead, lang);
    if (!(await c.open(key, lead.id, first.state))) return "busy";
    try { await apply(lead.id, key, first); } finally { await c.put(key, first.state); }
    return view(first.state, first.messages);
  }
  let { state } = found;
  const { leadId } = found;
  try {
    const open = await stillOpen(leadId);
    // Even after the chat or the lead is finished, "I have a lawyer" and "stop" are still acted on.
    const g = input.text ? screen(input.text, null) : null;
    const late = g && "exit" in g && (g.exit === "lawyer" || g.exit === "stop") ? g : null;
    if (late && (state.end || !open)) {
      const how = late.exit as "lawyer" | "stop";
      if (state.end !== how) {
        await store.addNote(leadId, CHAT_ACTOR, await honour(leadId, how));
        state = { ...state, end: how, pending: null, queue: [] };
      }
      const t = how === "lawyer" ? "exit_lawyer" : "chat_stopped";
      return view(state, [{ template: t, text: render(t, state.lang) }]);
    }
    // The lead was closed or sent to a firm meanwhile: end the chat and write nothing more.
    if (!state.end && !open) {
      state = { ...state, end: "complete", pending: null, queue: [] };
      return view(state, [{ template: "chat_stopped", text: render("chat_stopped", state.lang) }]);
    }
    // Reload or reopen: show the current question again, change nothing.
    if (!input.text && !input.choice) return view(state, state.transcript.filter((m) => m.role === "ai").slice(-1).map((m) => ({ template: m.template!, text: m.text })));
    if (!state.transcript.some((m) => m.role !== "ai")) await store.record({ leadId, actor: CHAT_ACTOR, action: "chat.engaged", detail: {} });
    const step = await chatStep(state, input, mockModel);
    await apply(leadId, key, step); // write first: if it fails, the question is still pending
    state = step.state;
    return view(step.state, step.messages);
  } finally { await c.put(key, state); }
}
