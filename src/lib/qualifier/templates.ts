// The ONLY source of text that may reach a claimant. Every message is a reviewed template, EN + ES, filled with values that were
// validated against allow-lists (see `readback`). The model never authors text. A finite script is what counsel approves.
// DRAFT wording: [COUNSEL] must review every line in both languages before any real use.
import type { Lang } from "../types";
import { PRACTICES } from "../practices";
import { cityDisplay } from "./cities";

/** The call-us number. Copy of PHONE in the website's src/lib/site.ts (a call-tracking number that can change): update both. */
export const CALL_US = "866-331-6985";

export type TemplateId =
  | "disclosure" | "ask_represented" | "ask_type" | "ask_date" | "ask_state" | "ask_city" | "ask_injured" | "ask_treatment"
  | "ask_fault" | "ask_police" | "ask_claim" | "ask_besttime" | "readback" | "close" | "reprompt"
  | "exit_lawyer" | "exit_human" | "exit_emergency" | "exit_self_harm" | "exit_wrongful_death" | "exit_third_party" | "exit_out_of_area"
  | "decline_advice" | "identity_ai" | "optout_confirm" | "help"
  | "chat_represented" | "chat_injured" | "chat_when" | "chat_fault" | "chat_party" | "chat_company" | "chat_state" | "chat_stopped";

interface T { en: string; es: string; meta?: { source: string; checked: string } }
// `{n}` placeholders are filled only from the fixed vars below. Nothing else may appear in a template.
export const TEMPLATES: Record<TemplateId, T> = {
  disclosure: {
    en: "Hi, this is an automated assistant for FaultFreeClaims. We are not a law firm and cannot give legal advice. I'll ask a few basic questions about your accident. Reply HUMAN at any time to reach our team at {call}.",
    es: "Hola, soy un asistente automatizado de FaultFreeClaims. No somos un bufete de abogados y no podemos dar asesoría legal. Le haré unas preguntas básicas sobre su accidente. Responda PERSONA en cualquier momento para comunicarse con nuestro equipo al {call}.",
  },
  // Web chat: the same questions, in the same words, as step 2 of the website form (web src/lib/questions.ts). Keep in step.
  chat_represented: { en: "Do you already have a lawyer for this?", es: "¿Ya tiene un abogado para este caso?" },
  chat_injured: { en: "Were you injured?", es: "¿Sufrió usted alguna lesión?" },
  chat_when: { en: "When did it happen?", es: "¿Cuándo ocurrió?" },
  chat_fault: { en: "Was it mostly the other side's fault?", es: "¿La culpa fue principalmente de la otra parte?" },
  chat_party: { en: "Was the incident with an individual or a company?", es: "¿El incidente fue con una persona o con una empresa?" },
  chat_company: { en: "What is the company's name? You can skip this.", es: "¿Cómo se llama la empresa? Puede omitirlo." },
  chat_state: { en: "In which state did it happen?", es: "¿En qué estado ocurrió?" },
  chat_stopped: { en: "No problem, we'll stop here. We still have your request. You can call us at {call}.", es: "No hay problema, terminamos aquí. Aún tenemos su solicitud. Puede llamarnos al {call}." },
  ask_represented: { en: "Do you already have a lawyer for this accident? (yes / no)", es: "¿Ya tiene un abogado para este accidente? (sí / no)" },
  ask_type: { en: "What kind of accident was it? (for example car, truck, motorcycle, slip and fall, dog bite)", es: "¿Qué tipo de accidente fue? (por ejemplo auto, camión, motocicleta, resbalón o caída, mordedura de perro)" },
  ask_date: { en: "About what date did it happen? (for example 2026-11-20)", es: "¿Aproximadamente en qué fecha ocurrió? (por ejemplo 2026-11-20)" },
  ask_state: { en: "In which state did the accident happen?", es: "¿En qué estado ocurrió el accidente?" },
  ask_city: { en: "In which city or county?", es: "¿En qué ciudad o condado?" },
  ask_injured: { en: "Was anyone injured? (yes / no)", es: "¿Hubo personas lesionadas? (sí / no)" },
  ask_treatment: { en: "Did you get medical treatment? (yes / not yet / no)", es: "¿Recibió atención médica? (sí / todavía no / no)" },
  ask_fault: { en: "Who do you think caused the accident? (the other party / partly me / mostly me / not sure)", es: "¿Quién cree que causó el accidente? (la otra parte / en parte yo / principalmente yo / no estoy seguro)" },
  ask_police: { en: "Was a police report made? (yes / no)", es: "¿Se hizo un informe policial? (sí / no)" },
  ask_claim: { en: "Has an insurance claim been opened? (yes / no)", es: "¿Se abrió un reclamo con el seguro? (sí / no)" },
  ask_besttime: { en: "When is the best time to call you? (morning / afternoon / evening)", es: "¿Cuál es la mejor hora para llamarle? (mañana / tarde / noche)" },
  readback: { en: "Let me check what I have: {facts}. Is that right? (yes / no)", es: "Verifico lo que tengo: {facts}. ¿Es correcto? (sí / no)" },
  close: { en: "Thanks. We'll review this and be in touch.", es: "Gracias. Revisaremos esto y nos pondremos en contacto." },
  reprompt: { en: "Sorry, I didn't catch that. Could you answer the last question again?", es: "Perdón, no le entendí. ¿Podría responder otra vez la última pregunta?" },
  exit_lawyer: { en: "Thanks for letting us know. Since you already have a lawyer, we won't contact you further about this accident.", es: "Gracias por avisarnos. Como ya tiene un abogado, no le contactaremos más sobre este accidente." },
  exit_human: { en: "You can call us at {call}, or we'll follow up with you.", es: "Puede llamarnos al {call}, o le daremos seguimiento." },
  exit_emergency: { en: "If this is an emergency, call 911 now.", es: "Si es una emergencia, llame al 911 ahora.",
    meta: { source: "https://www.usa.gov/emergency-services (911)", checked: "UNCHECKED: fill the date when a human verifies" } },
  exit_self_harm: { en: "If you are thinking about harming yourself, call or text 988 now (Suicide & Crisis Lifeline), or call 911.", es: "Si piensa en hacerse daño, llame o envíe un mensaje de texto al 988 ahora (Línea de Prevención del Suicidio y Crisis), o llame al 911.",
    meta: { source: "https://988lifeline.org/", checked: "UNCHECKED: fill the date when a human verifies" } },
  exit_wrongful_death: { en: "We are very sorry for your loss. Someone from our team will reach out with care. You can also call us at {call}.", es: "Lamentamos mucho su pérdida. Alguien de nuestro equipo se comunicará con usted con cuidado. También puede llamarnos al {call}." },
  exit_third_party: { en: "Thanks. Our team will review this and follow up. You can also call us at {call}.", es: "Gracias. Nuestro equipo revisará esto y le dará seguimiento. También puede llamarnos al {call}." },
  exit_out_of_area: { en: "Right now we only connect people for accidents in FL, GA, NC, TN, SC, AL, MS and LA. Our team will review this.", es: "Por ahora solo conectamos a personas por accidentes en FL, GA, NC, TN, SC, AL, MS y LA. Nuestro equipo revisará esto." },
  decline_advice: { en: "I can't help with that. I only collect basic facts. You can call us at {call}.", es: "No puedo ayudar con eso. Solo recopilo datos básicos. Puede llamarnos al {call}." },
  identity_ai: { en: "I'm an automated assistant, not a person and not a lawyer. FaultFreeClaims is not a law firm.", es: "Soy un asistente automatizado, no una persona ni un abogado. FaultFreeClaims no es un bufete de abogados." },
  optout_confirm: { en: "You're opted out. No more messages.", es: "Ha cancelado. No recibirá más mensajes." },
  help: { en: "FaultFreeClaims automated assistant. Reply STOP to opt out. Call {call}.", es: "Asistente automatizado de FaultFreeClaims. Responda PARAR para cancelar. Llame al {call}." },
};

// ---- read-back: allow-list values only. Never echo a string the person typed.
const YN = { en: { yes: "yes", no: "no" }, es: { yes: "sí", no: "no" } } as const;
const TREAT = { en: { yes: "yes", notyet: "not yet", no: "no" }, es: { yes: "sí", notyet: "todavía no", no: "no" } } as const;
const FAULT = { en: { no: "the other party", partly: "partly you", mostly: "mostly you", unsure: "not sure" }, es: { no: "la otra parte", partly: "en parte usted", mostly: "principalmente usted", unsure: "no está seguro" } } as const;
const NS = { en: "not sure", es: "no estoy seguro" };

export interface Facts { accidentType?: string; accidentDate?: string; state?: string; city?: string; injured?: string; treatment?: string; fault?: string; policeReport?: string; insuranceClaim?: string }

/** Text for the facts line. Anything not in an allow-list is shown as "not sure" and left for staff. */
export function factsLine(f: Facts, lang: Lang): string {
  const L = lang === "es" ? "es" : "en";
  const type = PRACTICES.find((p) => p.slug === f.accidentType);
  const city = f.state && f.city ? cityDisplay(f.state, f.city) : "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(f.accidentDate ?? "") ? (f.accidentDate as string) : "";
  const pick = <K extends string>(m: Record<K, string>, v: string | undefined) => (v && v in m ? m[v as K] : NS[L]);
  const parts = L === "es"
    ? [`tipo: ${type ? type.es : NS.es}`, `fecha: ${date || NS.es}`, `lugar: ${(city ? city + ", " : "") + (f.state && /^[A-Z]{2}$/.test(f.state) ? f.state : NS.es)}`, `lesionados: ${pick(YN.es, f.injured)}`, `atención médica: ${pick(TREAT.es, f.treatment)}`, `culpa: ${pick(FAULT.es, f.fault)}`, `informe policial: ${pick(YN.es, f.policeReport)}`, `reclamo al seguro: ${pick(YN.es, f.insuranceClaim)}`]
    : [`type: ${type ? type.name : NS.en}`, `date: ${date || NS.en}`, `place: ${(city ? city + ", " : "") + (f.state && /^[A-Z]{2}$/.test(f.state) ? f.state : NS.en)}`, `injured: ${pick(YN.en, f.injured)}`, `treatment: ${pick(TREAT.en, f.treatment)}`, `fault: ${pick(FAULT.en, f.fault)}`, `police report: ${pick(YN.en, f.policeReport)}`, `insurance claim: ${pick(YN.en, f.insuranceClaim)}`];
  return parts.join("; ");
}

/** Build a message. Only {call} (constant) and {facts} (allow-list read-back) may be substituted. */
export function render(id: TemplateId, lang: Lang, facts?: Facts): string {
  const t = TEMPLATES[id][lang === "es" ? "es" : "en"];
  return t.replace("{call}", CALL_US).replace("{facts}", facts ? factsLine(facts, lang) : "");
}
