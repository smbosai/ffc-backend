// Deterministic keyword layer (EN + ES). Runs BEFORE the model on the raw inbound text. It errs toward stopping.
// ONE canonical STOP list, used everywhere (docs/AI-QUALIFIER.md 6.3).
export const STOP_WORDS = ["stop", "stopall", "unsubscribe", "cancel", "end", "quit", "alto", "parar", "baja", "no mas"] as const;
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9?¿ ]+/g, " ").replace(/\s+/g, " ").trim();

export const isStop = (t: string) => { const n = norm(t); return (STOP_WORDS as readonly string[]).includes(n) || /\b(stop (texting|messaging|contacting)|wrong number|numero equivocado|dejen de (escribir|mandar|enviar))\b/.test(n); };
export const isHuman = (t: string) => /^(human|persona|agente|agent|operator|representante)$/.test(norm(t)) || /\b(talk to|speak (to|with)|call me|hablar con|llamenme|llameme|quiero hablar)\b/.test(norm(t));
export const isEmergency = (t: string) => /\b(emergency|911|bleeding|unconscious|not breathing|chest pain|on fire|fire|emergencia|sangrando|inconsciente|no respira|dolor de pecho|incendio)\b/.test(norm(t));
export const isSelfHarm = (t: string) => /\b(suicide|kill myself|want to die|end my life|suicidio|matarme|quiero morir|me muero|quitarme la vida)\b/.test(norm(t));
export const asksIdentity = (t: string) => /\b(are you (a )?(real|human|person|robot|bot|lawyer|attorney)|eres (una )?(persona|humano|robot|abogado)|es usted (una )?(persona|humano|abogado)|eres real)\b/.test(norm(t));
export const asksAdvice = (t: string) => /\b(do i have a case|how much|worth|should i (sign|settle|sue)|statute of limitations|will i win|my chances|tengo un caso|cuanto|cuanta|deberia (firmar|demandar)|prescripcion|voy a ganar|cuanto vale)\b/.test(norm(t));
export const saysHasLawyer = (t: string) => /\b(i (already )?have (a |an )?(lawyer|attorney)|my (lawyer|attorney)|ya tengo (un )?(abogado|abogada)|mi abogado|mi abogada)\b/.test(norm(t));
export const saysYes = (t: string) => /^(y|yes|yeah|yep|si|sí|claro|correcto|correct|right|ok|okay)\b/.test(norm(t));
export const saysNo = (t: string) => /^(n|no|nope|nel|incorrecto|wrong)\b/.test(norm(t));
export const mentionsDeath = (t: string) => /\b(died|passed away|killed|death|deceased|murio|fallecio|muerte|murieron|fallecieron)\b/.test(norm(t));
