// The model boundary. The model gets redacted text for ONE question and returns strict JSON. It has no tools and writes no
// outbound text. Anything outside the schema is rejected. `exit` can only make things safer.
import type { Lang } from "../types";
import type { Facts, TemplateId } from "./templates";
import { TEMPLATES } from "./templates";

export const QUESTIONS = ["represented", "type", "date", "state", "city", "injured", "treatment", "fault", "police", "claim", "besttime"] as const;
export type Question = (typeof QUESTIONS)[number];
export const EXITS = ["lawyer", "human", "emergency", "self_harm", "stop", "advice_request", "wrongful_death", "third_party", "minor", "out_of_area"] as const;
export type Exit = (typeof EXITS)[number];

export interface ModelInput { lang: Lang; question: Question | "readback" | "when" | "party"; text: string /* already redacted */; known: Facts }
export interface Extracted { represented?: "yes" | "no"; accidentType?: string; accidentDate?: string; state?: string; city?: string; injured?: "yes" | "no"; treatment?: "yes" | "notyet" | "no"; fault?: "no" | "partly" | "mostly" | "unsure"; policeReport?: "yes" | "no"; insuranceClaim?: "yes" | "no"; bestTime?: "morning" | "afternoon" | "evening"; confirm?: "yes" | "no"; accidentWhen?: "week" | "month" | "year" | "older"; otherPartyType?: "person" | "company" | "unsure" }
export interface ModelOutput { extracted: Extracted; exit: Exit | null; next: TemplateId | null }
export interface QualifierModel { run(i: ModelInput): Promise<unknown> }

const KEYS = new Set(["extracted", "exit", "next"]);
const EX_KEYS = new Set(["represented", "accidentType", "accidentDate", "state", "city", "injured", "treatment", "fault", "policeReport", "insuranceClaim", "bestTime", "confirm", "accidentWhen", "otherPartyType"]);

/** Strict validation of whatever the model returned. Unknown keys, bad enums or unknown template ids reject the whole output. */
export function parseModelOutput(raw: unknown): ModelOutput | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).some((k) => !KEYS.has(k))) return null;
  const ex = o.extracted ?? {};
  if (!ex || typeof ex !== "object" || Array.isArray(ex)) return null;
  const e = ex as Record<string, unknown>;
  if (Object.keys(e).some((k) => !EX_KEYS.has(k))) return null;
  const yn = ["yes", "no"], out: Extracted = {};
  const enumv = (k: keyof Extracted, allowed: readonly string[]) => { if (e[k] === undefined) return true; if (typeof e[k] !== "string" || !allowed.includes(e[k] as string)) return false; (out as Record<string, unknown>)[k] = e[k]; return true; };
  if (!enumv("represented", yn) || !enumv("injured", yn) || !enumv("policeReport", yn) || !enumv("insuranceClaim", yn) || !enumv("confirm", yn)
    || !enumv("accidentWhen", ["week", "month", "year", "older"]) || !enumv("otherPartyType", ["person", "company", "unsure"])
    || !enumv("treatment", ["yes", "notyet", "no"]) || !enumv("fault", ["no", "partly", "mostly", "unsure"]) || !enumv("bestTime", ["morning", "afternoon", "evening"])) return null;
  for (const k of ["accidentType", "accidentDate", "state", "city"] as const) {
    if (e[k] === undefined) continue;
    if (typeof e[k] !== "string" || (e[k] as string).length > 80) return null;
    out[k] = e[k] as string; // content is validated against allow-lists by the orchestrator
  }
  const exit = o.exit ?? null;
  if (exit !== null && !(EXITS as readonly unknown[]).includes(exit)) return null;
  const next = o.next ?? null;
  if (next !== null && !(typeof next === "string" && next in TEMPLATES)) return null;
  return { extracted: out, exit: exit as Exit | null, next: next as TemplateId | null };
}
