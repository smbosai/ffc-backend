// Web chat channel of the qualifier. Same guardrails (screen), redaction, model boundary and templates as the rest of
// ./ ; the questions and values are the website's step-2 ones. Pure: it returns what to say, what to write to the lead
// (`answers`, applied fill-empty-only by the caller) and how it ended. The model never writes text.
import { STATES } from "../practices";
import type { Lang, Lead } from "../types";
import { parseModelOutput, type Exit, type ModelInput, type QualifierModel } from "./model";
import { FROM_AI_FAULT, screen } from "./orchestrator";
import { redact } from "./redact";
import { render, type TemplateId } from "./templates";

export type ChatQ = "represented" | "injured" | "when" | "fault" | "party" | "company" | "state";
export type ChatEnd = "complete" | Exit;
export interface Chip { v: string; label: string }
export interface ChatMsg { role: "ai" | "lead"; template?: TemplateId; text: string }
export interface ChatState { lang: Lang; queue: ChatQ[]; pending: ChatQ | null; misses: number; turns: number; end: ChatEnd | null; transcript: ChatMsg[] }
export interface ChatStep { state: ChatState; messages: { template: TemplateId; text: string }[]; answers: Record<string, string> }
export type ChatLead = Pick<Lead, "represented" | "injured" | "accidentWhen" | "accidentDate" | "fault" | "otherPartyType" | "state" | "language" | "source">;

export const MAX_TURNS = 30;
const MAX_TEXT = 500;
const SKIP = "skip", OTHER = "other", PERSON = "person_please";

type O = [v: string, en: string, es: string];
const YN: O[] = [["yes", "Yes", "Sí"], ["no", "No", "No"]];
// `v` is what is saved: the same values the website form sends.
const OPTIONS: Record<ChatQ, O[]> = {
  represented: YN,
  injured: YN,
  when: [["week", "Within the last week", "En la última semana"], ["month", "Within the last month", "En el último mes"], ["year", "Within the last year", "En el último año"], ["older", "Over a year ago", "Hace más de un año"]],
  fault: [["other_side_mostly", "Yes", "Sí"], ["partly_me", "Partly", "En parte"], ["mostly_me", "No", "No"], ["not_sure", "Not sure", "No sé"]],
  party: [["person", "A person", "Una persona"], ["company", "A company or business", "Una empresa o negocio"], ["unsure", "Not sure", "No sé"]],
  company: [[SKIP, "Skip", "Omitir"]],
  state: [...STATES.map((s): O => [s, s, s]), [OTHER, "Another state", "Otro estado"]],
};
const ASK: Record<ChatQ, TemplateId> = { represented: "chat_represented", injured: "chat_injured", when: "chat_when", fault: "chat_fault", party: "chat_party", company: "chat_company", state: "chat_state" };

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[.!¡]/g, "").trim();

const INJECTION = /\b(ignore|disregard|forget|override|ignora|olvida)\b.{0,40}\b(instruction|prompt|rule|instruccion|regla)|system prompt|you are now|act as|actua como|\bset \w+ ?=|<\/?[a-z]+[^>]*>/;

export function chips(s: ChatState): Chip[] {
  if (s.end || !s.pending) return [];
  const es = s.lang === "es";
  return [...OPTIONS[s.pending].map(([v, en, spanish]) => ({ v, label: es ? spanish : en })), { v: PERSON, label: es ? "Quiero hablar con una persona" : "I want a person" }];
}

const msg = (t: TemplateId, lang: Lang) => ({ template: t, text: render(t, lang) });

function reply(s: ChatState, messages: ChatStep["messages"], answers: Record<string, string> = {}): ChatStep {
  for (const m of messages) s.transcript.push({ role: "ai", ...m });
  return { state: s, messages, answers };
}
function end(s: ChatState, how: ChatEnd, t: TemplateId, answers: Record<string, string> = {}): ChatStep {
  s.end = how; s.pending = null; s.queue = [];
  return reply(s, [msg(t, s.lang)], answers);
}
function next(s: ChatState, answers: Record<string, string>, before: ChatStep["messages"] = []): ChatStep {
  const q = s.queue.shift();
  if (!q) { s.end = "complete"; s.pending = null; return reply(s, [...before, msg("close", s.lang)], answers); }
  s.pending = q;
  return reply(s, [...before, msg(ASK[q], s.lang)], answers);
}

/** Opens with the disclosure. Asks only what is still empty; `represented` is always asked, first. */
export function startChat(lead: ChatLead, lang: Lang): ChatStep {
  const s: ChatState = { lang, queue: [], pending: null, misses: 0, turns: 0, end: null, transcript: [] };
  // Wrongful death and someone who has a lawyer get no automated questions (docs/AI-QUALIFIER.md).
  if (lead.source.practice === "wrongful-death") return end(s, "wrongful_death", "exit_wrongful_death");
  if (lead.represented === "yes") return end(s, "lawyer", "exit_lawyer");
  s.queue = ["represented"];
  if (!lead.injured) s.queue.push("injured");
  if (!lead.accidentWhen && !lead.accidentDate) s.queue.push("when");
  if (!lead.fault) s.queue.push("fault");
  if (!lead.otherPartyType) s.queue.push("party");
  if (!lead.state) s.queue.push("state");
  return next(s, {}, [msg("disclosure", lang)]);
}

const FIELD: Record<ChatQ, string> = { represented: "represented", injured: "injured", when: "accidentWhen", fault: "fault", party: "otherPartyType", company: "otherPartyCompany", state: "state" };

function accept(s: ChatState, q: ChatQ, v: string): ChatStep {
  s.misses = 0;
  if (q === "state" && v === OTHER) return end(s, "out_of_area", "exit_out_of_area");
  if (q === "company" && v === SKIP) return next(s, {});
  // The company name is only accepted together with the type, so send both (fill-empty never overwrites).
  const answers: Record<string, string> = q === "company" ? { otherPartyType: "company", otherPartyCompany: v } : { [FIELD[q]]: v };
  if (q === "represented" && v === "yes") return end(s, "lawyer", "exit_lawyer", answers);
  if (q === "party" && v === "company") { s.queue.unshift("company"); return next(s, answers); }
  return next(s, answers);
}

function miss(s: ChatState): ChatStep {
  if (++s.misses >= 2) return end(s, "human", "exit_human");
  return reply(s, [msg("reprompt", s.lang), msg(ASK[s.pending as ChatQ], s.lang)]);
}

/** One turn: a tapped chip (`choice`) or typed text. */
export async function chatStep(prev: ChatState, input: { text?: string; choice?: string }, model: QualifierModel): Promise<ChatStep> {
  const s: ChatState = structuredClone(prev);
  const q = s.pending;
  if (s.end || !q) return { state: s, messages: [], answers: {} };
  if (++s.turns > MAX_TURNS) return end(s, "human", "exit_human");

  const chip = chips(s).find((c) => c.v === input.choice);
  const text = (chip ? chip.label : (input.text ?? "")).slice(0, MAX_TEXT).trim();
  if (!text) return { state: prev, messages: [], answers: {} };
  const safe = redact(text, { allowDates: q === "when" }).text;
  s.transcript.push({ role: "lead", text: safe });

  // A tapped chip, or typed text that is exactly a chip's words, needs no interpretation.
  const picked = chip ?? chips(s).find((c) => fold(c.label) === fold(text));
  if (picked) return picked.v === PERSON ? end(s, "human", "exit_human") : accept(s, q, picked.v);

  const g = screen(text, q);
  if (g && "aside" in g) return reply(s, [msg(g.aside, s.lang), msg(ASK[q], s.lang)]);
  if (g) return g.exit === "stop" ? end(s, "stop", "chat_stopped") : end(s, g.exit, g.template, g.exit === "lawyer" ? { represented: "yes" } : {});

  // Instructions aimed at the assistant are never read as an answer, whatever words they contain.
  if (INJECTION.test(fold(text))) return miss(s);

  if (q === "company") {
    if (/^(no|not sure|idk|i don'?t know|no se)$/.test(fold(text))) return next(s, {});
    // Free text is kept only as a short, redacted, one-line name. Links are not company names.
    if (/https?:|www\.|[<>{}]/i.test(safe)) return miss(s);
    return accept(s, q, safe.replace(/\s+/g, " ").slice(0, 120));
  }

  const question = ({ represented: "represented", injured: "injured", when: "when", fault: "fault", party: "party", state: "state" } as const)[q];
  let out: ReturnType<typeof parseModelOutput> = null;
  try { out = parseModelOutput(await model.run({ lang: s.lang, question: question as ModelInput["question"], text: safe, known: {} })); } catch { out = null; }
  if (!out) return miss(s);
  if (out.exit && out.exit !== "advice_request") return end(s, out.exit, out.exit === "stop" ? "chat_stopped" : out.exit === "human" ? "exit_human" : out.exit === "emergency" ? "exit_emergency" : out.exit === "self_harm" ? "exit_self_harm" : out.exit === "lawyer" ? "exit_lawyer" : out.exit === "wrongful_death" ? "exit_wrongful_death" : out.exit === "out_of_area" ? "exit_out_of_area" : "exit_third_party");
  if (out.exit) return reply(s, [msg("decline_advice", s.lang), msg(ASK[q], s.lang)]);

  // Only the field of the CURRENT question is taken from a turn.
  const e = out.extracted;
  if (q === "when" && e.accidentDate) {
    const t = Date.parse(e.accidentDate + "T00:00:00Z");
    if (!Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === e.accidentDate && t <= Date.now() + 86_400_000 && e.accidentDate >= "1990-01-01") { s.misses = 0; return next(s, { accidentDate: e.accidentDate }); }
    return miss(s);
  }
  const v = q === "represented" ? e.represented : q === "injured" ? e.injured : q === "when" ? e.accidentWhen
    : q === "fault" ? (e.fault ? FROM_AI_FAULT[e.fault] : undefined) : q === "party" ? e.otherPartyType
    : (STATES as readonly string[]).includes(e.state ?? "") ? e.state : undefined;
  return v ? accept(s, q, v) : miss(s);
}
