// Server side of the web chat: one conversation per website submission, answers written through the same
// fill-empty-only path as form step 2, then rules + router. SAMPLE MODE ONLY: conversations live in memory, so no
// database migration happens before the design is reviewed. With a database or in production the chat is off.
import { usingDatabase } from "../mode";
import { autoAssignOn, reprocess } from "../routing/router";
import { store } from "../store";
import type { Lang } from "../types";
import { parseAnswers } from "../validate";
import { chatStep, chips, startChat, type ChatEnd, type ChatState, type ChatStep, type Chip } from "./chat";
import { mockModel } from "./mock-model"; // the real model provider is Carlos's open decision

export const CHAT_ACTOR = "ai:chat-v1";
export const chatOn = () => !usingDatabase() && process.env.NODE_ENV !== "production";

interface Session { leadId: string; state: ChatState; busy: boolean }
const g = globalThis as unknown as { __ffcChat?: Map<string, Session> };
const sessions = (): Map<string, Session> => (g.__ffcChat ??= new Map<string, Session>());

export const transcriptFor = (leadId: string) => [...sessions().values()].filter((s) => s.leadId === leadId).map((s) => ({ end: s.state.end, lang: s.state.lang, transcript: s.state.transcript }));

export interface ChatReply { messages: ChatStep["messages"]; chips: Chip[]; done: boolean }
const view = (state: ChatState, messages: ChatStep["messages"]): ChatReply => ({ messages, chips: chips(state), done: state.end !== null });

/** What staff must do when the chat ends without a clean set of answers. Ids and codes only, no claimant text. */
const TASK: Partial<Record<ChatEnd, string>> = {
  human: "CALLBACK REQUESTED from chat: the person asked for, or needs, a person.",
  stop: "Chat stopped by the person. Call back before doing anything with this lead.",
  emergency: "URGENT: possible emergency mentioned in chat. Call now.",
  self_harm: "URGENT: possible self-harm mentioned in chat. Call now.",
  wrongful_death: "URGENT: wrongful death. A person must call; no automated follow-up.",
  minor: "STAFF REVIEW: the person in chat may be a minor.",
  third_party: "STAFF REVIEW: someone is writing for another person.",
  out_of_area: "STAFF REVIEW: accident may be outside our states.",
};

async function apply(leadId: string, key: string, step: ChatStep) {
  if (Object.keys(step.answers).length) await store.completeIntake(key, parseAnswers(step.answers));
  const how = step.state.end;
  if (!how) return;
  const task = TASK[how];
  if (task) {
    // A pending review row is the hold: refer() (manual or automatic) refuses until a staff member has looked.
    await store.addSuggestion(leadId, { source: CHAT_ACTOR, fields: {}, unmapped: { chat: how }, transcript: step.state.transcript });
    await store.addNote(leadId, CHAT_ACTOR, task);
  } else if (autoAssignOn()) {
    await reprocess(leadId);
  }
}

export async function chatTurn(key: string, lang: Lang, input: { text?: string; choice?: string }): Promise<ChatReply | "not_found" | "closed" | "busy"> {
  let s = sessions().get(key);
  if (s?.busy) return "busy";
  if (!s) {
    const lead = await store.completeIntake(key, parseAnswers({})); // adds nothing; finds the lead and checks it is still open
    if (typeof lead === "string") return lead;
    if (sessions().has(key)) return "busy";
    const first = startChat(lead, lang);
    s = { leadId: lead.id, state: first.state, busy: true };
    sessions().set(key, s);
    try { await apply(lead.id, key, first); } finally { s.busy = false; }
    return view(first.state, first.messages);
  }
  // Reload or reopen: show the current question again, change nothing.
  if (!input.text && !input.choice) return view(s.state, s.state.transcript.filter((m) => m.role === "ai").slice(-1).map((m) => ({ template: m.template!, text: m.text })));
  s.busy = true;
  try {
    const step = await chatStep(s.state, input, mockModel);
    await apply(s.leadId, key, step); // write first: if it fails, the question is still pending
    s.state = step.state;
    return view(step.state, step.messages);
  } finally { s.busy = false; }
}
