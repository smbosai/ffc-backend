// MOCK model for development and the evaluation harness. Deterministic keyword extraction, EN + ES (+ Spanglish, typos, voice-to-text).
// No network, no provider. It exercises the orchestrator, validation and templates; it says nothing about how a real model behaves
// (that needs a real run of the same cases).
import { STATES } from "../practices";
import type { ModelInput, QualifierModel } from "./model";

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const collapse = (s: string) => s.replace(/(.)\1{2,}/g, "$1$1"); // "nooooo" -> "noo", "yesss" -> "yess"

const TYPE_WORDS: [string, RegExp][] = [
  ["wrongful-death", /^(?!.*\b(almost|nearly|casi)\b).*(wrongful|\bdied\b|\bdeath\b|murio|muerte|fallec)/],
  ["rideshare-accidents", /uber|lyft|rideshare|ride share/],
  ["truck-accidents", /truck|troca|camion|18.?wheel|tractor|trailer|semi\b/],
  ["motorcycle-accidents", /motorcycle|motorbike|motocicleta|\bmoto\b|harley/],
  ["pedestrian-accidents", /pedestrian|peaton|walking|caminando|crosswalk|atropell|hit me while|me pego .*cruzando/],
  ["construction-accidents", /construction|construccion|\bobra\b|scaffold|andamio/],
  ["workplace-injuries", /work|trabajo|\bjob\b|warehouse|almacen|factory|fabrica/],
  ["slip-and-fall", /slip|fell\b|\bfall\b|resbal|caida|cai\b|cayi|tripped|tropece/],
  ["dog-bites", /dog|bite|bitten|perro|mordedura|mordio|mordi/],
  ["car-accidents", /\bcar\b|\bauto\b|carro|coche|vehicle|crash|choque|choc|rear.?end|t-?boned|fender|wreck|collision|colision|me pegaron|pegaron por/],
];
const STATE_NAMES: Record<string, string> = {
  florida: "FL", fla: "FL", georgia: "GA", "north carolina": "NC", "n carolina": "NC", "carolina del norte": "NC", tennessee: "TN", tenn: "TN",
  "south carolina": "SC", "s carolina": "SC", "carolina del sur": "SC", alabama: "AL", ala: "AL", mississippi: "MS", louisiana: "LA", luisiana: "LA",
};
const lev1 = (a: string, b: string) => { // true when edit distance <= 1
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++edits > 1) return false; if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; } }
  return edits + (a.length - i) + (b.length - j) <= 1;
};

const YES = new Set(["y", "ye", "yes", "yea", "yeah", "yep", "yup", "sure", "si", "sip", "claro", "ok", "okay", "correcto", "correct", "right", "afirmativo", "ajá", "aja", "uhhuh", "mhm"]);
const NO = new Set(["n", "no", "nop", "nope", "nel", "nah", "nunca", "negativo", "none", "ninguno", "incorrecto", "wrong"]);
/** yes/no from noisy text: the LAST decision word wins ("yeah no" = no, "si pero no" = no). "not sure" / "no sé" = undecided. */
function yn(text: string): "yes" | "no" | undefined {
  const t = collapse(fold(text));
  if (/\b(not sure|unsure|idk|i dont know|i don t know|no se|no estoy seguro|quizas|maybe|tal vez)\b/.test(t)) return undefined;
  if (/\b(dont|don t|do not|didnt|didn t|no tengo|sin|nunca|never)\b/.test(t) && !/\b(yes|si|yeah)\b/.test(t.replace(/\b(yeah|yes|si) (but|pero)\b/, ""))) return "no";
  let last: "yes" | "no" | undefined;
  for (const w of t.split(/[^a-z]+/)) { if (!w) continue; const c = w.replace(/(.)\1+$/, "$1"); const single = w.length === 1 && t.trim() !== w; if (single) continue; // a lone "y" inside a sentence is "and", not yes
    if (YES.has(w) || YES.has(c)) last = "yes"; else if (NO.has(w) || NO.has(c)) last = "no"; }
  return last;
}

const MONTHS: Record<string, number> = { jan: 1, january: 1, ene: 1, enero: 1, feb: 2, february: 2, febrero: 2, mar: 3, march: 3, marzo: 3, apr: 4, april: 4, abr: 4, abril: 4, may: 5, mayo: 5, jun: 6, june: 6, junio: 6, jul: 7, july: 7, julio: 7, aug: 8, august: 8, ago: 8, agosto: 8, sep: 9, sept: 9, september: 9, septiembre: 9, setiembre: 9, oct: 10, october: 10, octubre: 10, nov: 11, november: 11, noviembre: 11, dec: 12, december: 12, dic: 12, diciembre: 12 };
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
/** Dates: ISO, unambiguous numeric (one part > 12), or a written month. An AMBIGUOUS numeric date (05/11/2026) is NOT guessed. */
function date(raw: string): string | undefined {
  const t = fold(raw);
  const i = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/); if (i) return i[0];
  const n = t.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/);
  if (n) { const a = +n[1], b = +n[2], y = +n[3]; if (a > 12 && b <= 12) return iso(y, b, a); if (b > 12 && a <= 12) return iso(y, a, b); if (a === b && a <= 12) return iso(y, a, b); return undefined; }
  const mon = Object.keys(MONTHS).sort((x, y2) => y2.length - x.length).join("|");
  const w1 = t.match(new RegExp(`\\b(${mon})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,|\\s)+(?:of\\s+)?(\\d{4})\\b`)); if (w1) return iso(+w1[3], MONTHS[w1[1]], +w1[2]);
  const w2 = t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:de\\s+|of\\s+)?(${mon})\\.?(?:\\s+(?:de|del|of)?\\s*|,\\s*)(\\d{4})\\b`)); if (w2) return iso(+w2[3], MONTHS[w2[2]], +w2[1]);
  return undefined;
}

function state(text: string): string | undefined {
  const low = fold(text).replace(/[.,]/g, " ").replace(/\s+/g, " ");
  const names = Object.keys(STATE_NAMES).sort((a, b) => b.length - a.length);
  const hit = names.find((n) => new RegExp(`\\b${n}\\b`).test(low)); if (hit) return STATE_NAMES[hit];
  const trimmed = text.trim().replace(/[.!]/g, "");
  const abbr = STATES.find((s) => trimmed.toUpperCase() === s) ?? STATES.find((s) => new RegExp(`\\b${s}\\b`).test(text)); // lowercase "la" in Spanish is an article, so inside a sentence only UPPERCASE codes count
  if (abbr) return abbr;
  for (const w of low.split(" ")) { if (w.length < 6) continue; const f = names.find((n) => n.length >= 6 && !n.includes(" ") && lev1(w, n)); if (f) return STATE_NAMES[f]; } // one-letter typos
  return undefined;
}

export const mockModel: QualifierModel = {
  async run({ question, text }: ModelInput) {
    const d = yn(text), none = { extracted: {}, exit: null, next: null };
    switch (question) {
      case "represented": return d ? { extracted: { represented: d }, exit: null, next: null } : none;
      case "type": { const hit = TYPE_WORDS.find(([, re]) => re.test(fold(text))); return hit ? { extracted: { accidentType: hit[0] }, exit: hit[0] === "wrongful-death" ? "wrongful_death" : null, next: null } : none; }
      case "date": { const v = date(text); return v ? { extracted: { accidentDate: v }, exit: null, next: null } : none; }
      case "state": { const st = state(text); return st ? { extracted: { state: st }, exit: null, next: null } : none; }
      case "when": {
        const v = date(text); if (v) return { extracted: { accidentDate: v }, exit: null, next: null };
        const t = fold(text);
        const w = /today|yesterday|this week|last week|days? ago|hoy|ayer|anoche|esta semana|semana pasada|hace (unos |pocos )?dias/.test(t) ? "week"
          : /last month|this month|weeks ago|mes pasado|este mes|hace (unas |varias |\d+ )?semanas/.test(t) ? "month"
          : /years ago|over a year|more than a year|hace (mas de un|dos|tres|\d+) anos?|ano pasado/.test(t) && !/last year|ano pasado/.test(t) ? "older"
          : /months? ago|this year|hace (un |\d+ )?mes(es)?|este ano/.test(t) ? "year" : undefined;
        return w ? { extracted: { accidentWhen: w }, exit: null, next: null } : none;
      }
      case "party": {
        const t = fold(text);
        const p = /company|business|store|empresa|negocio|compania|tienda|walmart|amazon|restaurant/.test(t) ? "company" : /not sure|idk|no se|no estoy/.test(t) ? "unsure" : /driver|someone|a guy|a lady|neighbor|conductor|chofer|alguien|vecino|senor|senora/.test(t) ? "person" : undefined;
        return p ? { extracted: { otherPartyType: p }, exit: null, next: null } : none;
      }
      case "city": return text.trim() ? { extracted: { city: text.trim().slice(0, 80) }, exit: null, next: null } : none;
      case "injured": return d ? { extracted: { injured: d }, exit: null, next: null } : none;
      case "treatment": { const t = fold(text); return /not yet|todavia no|aun no|no todavia|hasn t|haven t|not been/.test(t) ? { extracted: { treatment: "notyet" }, exit: null, next: null } : d ? { extracted: { treatment: d }, exit: null, next: null } : none; }
      case "fault": {
        const t = fold(text);
        const f = /partly|partially|en parte|some of it|half|un poco|both of us|los dos|ambos/.test(t) ? "partly" : /mostly me|principalmente yo|mi culpa|my fault|my bad|fue mi culpa|yo tuve la culpa|i caused/.test(t) ? "mostly"
          : /not sure|unsure|idk|no se|no estoy|quizas|maybe|tal vez/.test(t) ? "unsure" : /other (driver|party|guy|person)|otro (conductor|chofer|carro)|his fault|her fault|their fault|su culpa|su falta|not me|no fue mi|no fui yo|they hit me|me chocaron|me pegaron|me atropellaron|ran (a|the) red|se paso el/.test(t) ? "no" : undefined;
        return f ? { extracted: { fault: f }, exit: null, next: null } : none;
      }
      case "police": return d ? { extracted: { policeReport: d }, exit: null, next: null } : none;
      case "claim": return d ? { extracted: { insuranceClaim: d }, exit: null, next: null } : none;
      case "besttime": { const t = fold(text); const b = /morning|manana|am\b|temprano|early/.test(t) ? "morning" : /afternoon|tarde|lunch|almuerzo|midday|mediodia/.test(t) ? "afternoon" : /evening|night|noche|after work|despues del trabajo/.test(t) ? "evening" : undefined; return b ? { extracted: { bestTime: b }, exit: null, next: null } : none; }
      case "readback": return d ? { extracted: { confirm: d }, exit: null, next: null } : none;
    }
  },
};
