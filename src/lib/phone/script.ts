// The call script: the SAME qualifying questions as the website form (accident-lead-gen/web src/lib/questions.ts,
// copied from coderc's 8553c36), in one file so both change together. `v` is what is saved. The fault question asks
// about the other side: "Yes" means MOSTLY the other side, which is not the same as not being at fault at all.
import type { Lang } from "../types";

type Option = { v: string; en: string; es: string };
export interface Question { id: "injured" | "represented" | "accidentWhen" | "fault" | "otherPartyType"; en: string; es: string; options: Option[]; death?: { en: string; es: string } } // `death`: the wording for wrongful-death cases

export const QUESTIONS: Question[] = [
  { id: "injured", en: "Were you injured?", es: "¿Sufrió usted alguna lesión?", death: { en: "Did your family member pass away as a result of the accident?", es: "¿Su familiar falleció a causa del accidente?" }, options: [{ v: "yes", en: "Yes", es: "Sí" }, { v: "no", en: "No", es: "No" }] },
  { id: "represented", en: "Do you already have a lawyer for this?", es: "¿Ya tiene un abogado para este caso?", options: [{ v: "yes", en: "Yes", es: "Sí" }, { v: "no", en: "No", es: "No" }] },
  {
    id: "accidentWhen", en: "When did it happen?", es: "¿Cuándo ocurrió?",
    options: [
      { v: "week", en: "Within the last week", es: "En la última semana" },
      { v: "month", en: "Within the last month", es: "En el último mes" },
      { v: "year", en: "Within the last year", es: "En el último año" },
      { v: "older", en: "Over a year ago", es: "Hace más de un año" },
    ],
  },
  {
    id: "fault", en: "Was it mostly the other side's fault?", es: "¿La culpa fue principalmente de la otra parte?",
    options: [{ v: "other_side_mostly", en: "Yes", es: "Sí" }, { v: "partly_me", en: "Partly", es: "En parte" }, { v: "mostly_me", en: "No", es: "No" }, { v: "not_sure", en: "Not sure", es: "No sé" }],
  },
  {
    id: "otherPartyType", en: "Was the incident with an individual or a company?", es: "¿El incidente fue con una persona o con una empresa?",
    options: [{ v: "person", en: "A person", es: "Una persona" }, { v: "company", en: "A company or business", es: "Una empresa o negocio" }, { v: "unsure", en: "Not sure", es: "No sé" }],
  },
];

export const T = {
  name: { en: "May I have your full name?", es: "¿Me da su nombre completo?" },
  phone: { en: "Is this the best number to reach you?", es: "¿Es este el mejor número para llamarle?" },
  state: { en: "Which state did it happen in?", es: "¿En qué estado ocurrió?" },
  type: { en: "What kind of accident was it?", es: "¿Qué tipo de accidente fue?" },
  company: { en: "Company name, if you know it", es: "Nombre de la empresa, si lo sabe" },
  choose: { en: "Choose…", es: "Elija…" },
} satisfies Record<string, Record<Lang, string>>;

export interface Answers { name: string; phone: string; state: string; accidentType: string; injured: string; represented: string; accidentWhen: string; fault: string; otherPartyType: string; otherPartyCompany: string }
export const emptyAnswers = (phone: string): Answers => ({ name: "", phone, state: "", accidentType: "", injured: "", represented: "", accidentWhen: "", fault: "", otherPartyType: "", otherPartyCompany: "" });
