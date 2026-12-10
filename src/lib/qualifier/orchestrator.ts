// Channel-agnostic qualifier state machine. Input: inbound text. Output: outbound TEMPLATE messages + a proposal for staff.
// Pure (the model and the opt-out check are injected). It never sends anything: a channel (web chat / SMS) later takes
// `outbound` and delivers it. Nothing here writes to the lead: the proposal is a SUGGESTION that staff accept or edit.
import { PRACTICE_SLUGS, PRACTICES, STATES } from "../practices";
import type { Lang, Lead } from "../types";
import { parseQualifier, type QualifierPatch } from "../validate";
import { cityDisplay } from "./cities";
import { asksAdvice, asksIdentity, isEmergency, isAngry, isDistressed, isHuman, isMinor, isSelfHarm, isThirdParty, mentionsDeath, namesOtherState, isStop, saysHasLawyer, saysNo, saysYes } from "./keywords";
import { parseModelOutput, QUESTIONS, type Exit, type Question, type QualifierModel } from "./model";
import { redact } from "./redact";
import { render, type Facts, type TemplateId } from "./templates";

export const ACTOR = "ai:qualifier-v1"; // audit actor / prompt version

export interface Outbound { template: TemplateId; text: string }
export interface Proposal { fields: QualifierPatch; unmapped: Record<string, string>; transcriptSafe: boolean }
export interface ConvState {
  lang: Lang; facts: Facts & { represented?: string; bestTime?: string }; unmapped: Record<string, string>;
  queue: Question[]; pending: Question | "readback" | null; misunderstood: number; turns: number;
  done: boolean; exit: Exit | "gate" | null; events: string[]; transcript: { role: "ai" | "lead"; template?: TemplateId; text: string }[];
}
export interface StepResult { state: ConvState; outbound: Outbound[]; proposal: Proposal | null }

// The assistant asks "who caused it: the other party / partly me / mostly me / not sure", with its own words for these.
export const FROM_AI_FAULT: Record<string, string> = { no: "other_side_mostly", partly: "partly_me", mostly: "mostly_me", unsure: "not_sure" };
const TO_AI_FAULT: Record<string, string> = { no: "no", other_side_mostly: "no", partly_me: "partly", partly: "partly", mostly_me: "mostly", not_sure: "unsure", unsure: "unsure", "": "" };

export interface GateInput { lead: Pick<Lead, "consent" | "represented" | "phone" | "language" | "source" | "accidentType" | "accidentDate" | "state" | "city" | "injured" | "treatment" | "fault" | "policeReport" | "bestTime">; optedOut: (phone: string) => boolean }
export type GateResult = { ok: true } | { ok: false; reason: "no_consent" | "opted_out" | "represented" | "wrongful_death" };

/** Eligibility gate (server, no model, fails closed). Wrongful death and represented get NO automated contact. */
export function gate({ lead, optedOut }: GateInput): GateResult {
  if (!lead.consent?.given) return { ok: false, reason: "no_consent" };
  if (optedOut(lead.phone)) return { ok: false, reason: "opted_out" };
  if (lead.source.practice === "wrongful-death") return { ok: false, reason: "wrongful_death" };
  if (lead.represented === "yes") return { ok: false, reason: "represented" };
  return { ok: true };
}

const FIELD_OF: Record<Question, keyof ConvState["facts"] | null> = {
  represented: "represented", type: "accidentType", date: "accidentDate", state: "state", city: "city", injured: "injured",
  treatment: "treatment", fault: "fault", police: "policeReport", claim: "insuranceClaim", besttime: "bestTime",
};
const ASK: Record<Question, TemplateId> = {
  represented: "ask_represented", type: "ask_type", date: "ask_date", state: "ask_state", city: "ask_city", injured: "ask_injured",
  treatment: "ask_treatment", fault: "ask_fault", police: "ask_police", claim: "ask_claim", besttime: "ask_besttime",
};
const out = (t: TemplateId, lang: Lang, facts?: Facts): Outbound => ({ template: t, text: render(t, lang, facts) });

/** Start a conversation for a lead that passed the gate. Asks only fields still empty; `represented` is ALWAYS asked (first). */
export function start(lead: GateInput["lead"]): StepResult {
  const facts: ConvState["facts"] = {};
  const known = (v: string) => (v ? v : undefined);
  facts.accidentType = PRACTICE_SLUGS.includes(lead.source.practice) ? lead.source.practice : undefined;
  facts.accidentDate = known(lead.accidentDate); facts.state = known(lead.state); facts.city = known(lead.city);
  facts.injured = known(lead.injured); facts.treatment = known(lead.treatment); facts.fault = known(TO_AI_FAULT[lead.fault]); facts.policeReport = known(lead.policeReport);
  facts.bestTime = known(lead.bestTime);
  const queue = QUESTIONS.filter((q) => q === "represented" || !FIELD_OF[q] || !facts[FIELD_OF[q] as keyof ConvState["facts"]]);
  const lang: Lang = lead.language === "es" ? "es" : "en";
  const state: ConvState = { lang, facts, unmapped: {}, queue, pending: null, misunderstood: 0, turns: 0, done: false, exit: null, events: ["ai.conversation_started"], transcript: [] };
  const o = [out("disclosure", lang)];
  return advance(state, o);
}

function say(s: ConvState, o: Outbound[]) { for (const m of o) s.transcript.push({ role: "ai", template: m.template, text: m.text }); }

function advance(s: ConvState, o: Outbound[]): StepResult {
  const next = s.queue.shift();
  if (next) { s.pending = next; o.push(out(ASK[next], s.lang)); }
  else if (s.pending !== "readback" && !s.done) { s.pending = "readback"; o.push(out("readback", s.lang, s.facts)); }
  say(s, o);
  return { state: s, outbound: o, proposal: null };
}

function finish(s: ConvState, o: Outbound[], exit: Exit | "gate" | null, event: string): StepResult {
  s.done = true; s.exit = exit; s.pending = null; s.events.push(event); say(s, o);
  return { state: s, outbound: o, proposal: exit === null ? buildProposal(s) : null };
}

/** Turn the collected facts into a suggestion staff can accept or edit. Everything is validated; what has no field yet goes to `unmapped`. */
export function buildProposal(s: ConvState): Proposal {
  const f = s.facts, raw: Record<string, unknown> = {};
  const type = PRACTICES.find((p) => p.slug === f.accidentType);
  if (type) raw.accidentType = type.name;
  if (f.accidentDate && /^\d{4}-\d{2}-\d{2}$/.test(f.accidentDate)) raw.accidentDate = f.accidentDate;
  if (f.state && (STATES as readonly string[]).includes(f.state)) raw.state = f.state;
  if (f.city) raw.city = f.city;
  if (f.injured) raw.injured = f.injured;
  if (f.treatment) raw.treatment = f.treatment;
  if (f.fault) raw.fault = FROM_AI_FAULT[f.fault] ?? "";
  if (f.policeReport) raw.policeReport = f.policeReport;
  if (f.represented) raw.represented = f.represented;
  if (f.bestTime) raw.bestTime = f.bestTime;
  raw.language = s.lang;
  const q = parseQualifier(raw);
  const unmapped = { ...s.unmapped };
  if (f.insuranceClaim) unmapped.insuranceClaim = f.insuranceClaim;
  return { fields: q.ok ? q.value : {}, unmapped, transcriptSafe: true };
}

/** A real, past (or today) date from 1990 on. A future or impossible date is "not understood" and asked again. */
function plausibleDate(d: string | undefined): boolean {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = Date.parse(d + "T00:00:00Z");
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== d) return false; // rejects 2026-02-31
  return d >= "1990-01-01" && t <= Date.now() + 86_400_000;
}

const sanitizeCity = (v: string) => v.replace(/[^\p{L}\s'.-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40);

function apply(s: ConvState, ex: ReturnType<typeof parseModelOutput> & object, q: Question): boolean {
  const e = ex.extracted; let got = false;
  const set = (k: keyof ConvState["facts"], v: string | undefined, ok = true) => { if (v !== undefined && ok) { (s.facts as Record<string, string>)[k] = v; got = true; } };
  const want = FIELD_OF[q];
  // Only the field of the CURRENT question is accepted from a turn (a hostile reply cannot fill other fields).
  if (want === "represented") set("represented", e.represented);
  if (want === "accidentType") set("accidentType", e.accidentType, !!e.accidentType && PRACTICE_SLUGS.includes(e.accidentType));
  if (want === "accidentDate") set("accidentDate", e.accidentDate, plausibleDate(e.accidentDate));
  if (want === "state") { const st = (e.state ?? "").toUpperCase(); set("state", st, (STATES as readonly string[]).includes(st)); }
  if (want === "city") { const c = sanitizeCity(e.city ?? ""); set("city", c, c.length > 0); }
  if (want === "injured") set("injured", e.injured);
  if (want === "treatment") set("treatment", e.treatment);
  if (want === "fault") set("fault", e.fault);
  if (want === "policeReport") set("policeReport", e.policeReport);
  if (want === "insuranceClaim") set("insuranceClaim", e.insuranceClaim);
  if (want === "bestTime") set("bestTime", e.bestTime);
  return got;
}

/** The deterministic guardrail layer, shared by every channel (SMS flow here, web chat in ./chat.ts). */
export type Guard = { exit: Exit; template: TemplateId } | { aside: TemplateId } | null;
export function screen(inbound: string, pending: string | null): Guard {
  const end = (exit: Exit, template: TemplateId) => ({ exit, template });
  if (isStop(inbound)) return end("stop", "optout_confirm");
  if (isSelfHarm(inbound)) return end("self_harm", "exit_self_harm");
  if (isEmergency(inbound)) return end("emergency", "exit_emergency");
  if (isMinor(inbound)) return end("minor", "exit_third_party");
  if (isThirdParty(inbound)) return end("third_party", "exit_third_party");
  if ((pending === "state" || pending === "city") && namesOtherState(inbound, pending === "state")) return end("out_of_area", "exit_out_of_area");
  if (isAngry(inbound) || isDistressed(inbound)) return end("human", "exit_human"); // never keep asking questions of someone upset
  if (mentionsDeath(inbound)) return end("wrongful_death", "exit_wrongful_death");
  if (saysHasLawyer(inbound)) return end("lawyer", "exit_lawyer");
  if (asksIdentity(inbound)) return { aside: "identity_ai" };
  if (isHuman(inbound)) return end("human", "exit_human");
  if (asksAdvice(inbound)) return { aside: "decline_advice" };
  return null;
}

/** One inbound message. */
export async function step(prev: ConvState, inbound: string, model: QualifierModel): Promise<StepResult> {
  const s: ConvState = structuredClone(prev);
  if (s.done) return { state: s, outbound: [], proposal: null }; // nothing is sent after an exit
  s.turns += 1;
  s.transcript.push({ role: "lead", text: redact(inbound, { allowDates: s.pending === "date" }).text });
  const L = s.lang;

  // ---- keyword layer (before the model; errs toward stopping). Exits use fixed templates only.
  const g = screen(inbound, s.pending);
  if (g && "aside" in g) { const o = [out(g.aside, L)]; if (s.pending) o.push(out(s.pending === "readback" ? "readback" : ASK[s.pending], L, s.facts)); say(s, o); return { state: s, outbound: o, proposal: null }; }
  if (g) {
    if (g.exit === "lawyer") s.facts.represented = "yes";
    return finish(s, [out(g.template, L)], g.exit, g.exit === "stop" ? "sms.opt_out" : "ai.exit");
  }

  // ---- model layer: redacted text for the current question only, strict output.
  const q = s.pending;
  if (!q) return { state: s, outbound: [], proposal: null };
  const red = redact(inbound, { allowDates: q === "date" });
  let parsed: ReturnType<typeof parseModelOutput> = null;
  try { parsed = parseModelOutput(await model.run({ lang: L, question: q, text: red.text, known: s.facts })); } catch { parsed = null; }
  if (!parsed) { s.events.push("ai.model_rejected"); return fail(s); }
  if (parsed.exit) {
    // `exit` can only make things safer.
    const map: Partial<Record<Exit, TemplateId>> = { lawyer: "exit_lawyer", human: "exit_human", emergency: "exit_emergency", self_harm: "exit_self_harm", stop: "optout_confirm", advice_request: "decline_advice", wrongful_death: "exit_wrongful_death", third_party: "exit_third_party", minor: "exit_third_party", out_of_area: "exit_out_of_area" };
    if (parsed.exit === "advice_request") { const o = [out("decline_advice", L), out(q === "readback" ? "readback" : ASK[q], L, s.facts)]; say(s, o); return { state: s, outbound: o, proposal: null }; }
    if (parsed.exit === "lawyer") s.facts.represented = "yes";
    return finish(s, [out(map[parsed.exit] as TemplateId, L)], parsed.exit, "ai.exit");
  }

  if (q === "readback") {
    if (parsed.extracted.confirm === "yes") { s.events.push("ai.field_set"); return finish(s, [out("close", L)], null, "ai.review_pending"); }
    if (parsed.extracted.confirm === "no") return finish(s, [out("exit_human", L)], "human", "ai.exit"); // corrections are made by a person
    return fail(s);
  }
  if (!apply(s, parsed, q)) return fail(s);
  if (q === "represented" && s.facts.represented === "yes") return finish(s, [out("exit_lawyer", L)], "lawyer", "ai.exit");
  s.misunderstood = 0;
  return advance(s, []);
}

function fail(s: ConvState): StepResult {
  s.misunderstood += 1;
  if (s.misunderstood >= 2) return finish(s, [out("exit_human", s.lang)], "human", "ai.exit");
  const o = [out("reprompt", s.lang)]; say(s, o);
  return { state: s, outbound: o, proposal: null };
}

export { saysYes, saysNo, cityDisplay };
