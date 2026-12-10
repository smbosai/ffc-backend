// Best-effort redaction before text goes to the model and before it is stored. Pure. It does NOT claim to catch medical
// terms or names; see docs/AI-QUALIFIER.md 7.3. Handles English and Spanish.
export interface Redaction { text: string; counts: Record<string, number> }

const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|ene(?:ro)?|abr(?:il)?|ago(?:sto)?|dic(?:iembre)?|enero|febrero|marzo|mayo|junio|julio|septiembre|setiembre|octubre|noviembre|diciembre";
const STREET = "st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|ct|court|way|pkwy|parkway|hwy|highway|calle|avenida|ave\\.|carretera|camino|paseo|blvd\\.";
const RULES: [string, RegExp][] = [
  ["url", /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|io|ly|co|us|me)\/\S*/gi],
  ["email", /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi],
  ["ssn", /\b\d{3}[- ]?\d{2}[- ]?\d{4}\b/g],
  ["card", /\b(?:\d[ -]?){13,19}\b/g],
  ["phone", /(?:\+?1[ .-]?)?\(?\b\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b/g],
  ["address", new RegExp(`\\b\\d{1,6}\\s+(?:[A-Za-zÁÉÍÓÚÑáéíóúñ0-9.']+\\s+){0,4}(?:${STREET})\\b\\.?`, "gi")],
];
const DATE_RULES: [string, RegExp][] = [
  ["date", /\b\d{1,2}[/-]\d{1,2}[/-](?:\d{4}|\d{2})\b/g],
  ["date", /\b\d{4}-\d{2}-\d{2}\b/g],
  ["date", new RegExp(`\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?\\b`, "gi")],
  ["date", new RegExp(`\\b\\d{1,2}\\s+(?:de\\s+)?(?:${MONTHS})(?:\\s+(?:de|del)\\s+\\d{4}|\\s+\\d{4})?\\b`, "gi")],
];

/** `allowDates`: true only while the current question is the accident date. Otherwise dates (possible DOBs) are redacted. */
export function redact(input: string, opts: { allowDates?: boolean } = {}): Redaction {
  let text = input; const counts: Record<string, number> = {};
  const apply = ([name, re]: [string, RegExp]) => { text = text.replace(re, () => { counts[name] = (counts[name] ?? 0) + 1; return `[${name}]`; }); };
  RULES.forEach(apply);
  if (!opts.allowDates) DATE_RULES.forEach(apply);
  return { text, counts };
}
