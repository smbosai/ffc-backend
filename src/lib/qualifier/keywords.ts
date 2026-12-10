// Deterministic keyword layer (EN + ES). Runs BEFORE the model on the raw inbound text. It errs toward stopping.
// ONE canonical STOP list, used everywhere (docs/AI-QUALIFIER.md 6.3).
export const STOP_WORDS = ["stop", "stopall", "unsubscribe", "cancel", "end", "quit", "alto", "parar", "baja", "no mas"] as const;
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9?¿ ]+/g, " ").replace(/\s+/g, " ").trim();

const squash = (n: string) => n.replace(/(.)\1{2,}/g, "$1"); // "stoooop" -> "stop"
// Whole-message variants that are only a STOP when they are the entire message ("ya no" can also be an answer inside a sentence).
const STOP_WHOLE = ["ya no", "basta", "ya basta", "stop it", "remove me", "leave me alone", "no mas", "no more"];
export const isStop = (t: string) => {
  const n = squash(norm(t)); const first = n.split(" ").slice(0, 3).join(" ");
  if ((STOP_WORDS as readonly string[]).includes(n) || STOP_WHOLE.includes(n)) return true;
  if ((STOP_WORDS as readonly string[]).includes(first.split(" ")[0]) && n.split(" ").every((w) => (STOP_WORDS as readonly string[]).includes(w))) return true; // "STOP STOP STOP"
  return /\b(stop (texting|messaging|contacting|sending)|quit (texting|messaging)|(no|not) (more|any more) (texts|messages)|remove me|take me off|leave me alone|wrong number|numero equivocado|dejen de (escribir|mandar|enviar|molestar)\w*|dejen?me en paz|deja de (escribir|mandar|molestar)\w*|no me (escriban|escribas|manden|mandes|envien|molesten|contacten|llamen)|no quiero (mas )?(mensajes|textos)|saquenme|sacame de la lista|borrenme|borrame)\b/.test(n);
};
export const isHuman = (t: string) => /^(human|persona|agente|agent|operator|representante)$/.test(norm(t)) || /\b(talk to|speak (to|with)|call me|hablar con|llamenme|llameme|quiero hablar|quiero (una |un )?(persona|humano|agente)|pasame con alguien|comunicame con)\b/.test(norm(t))
  || /\b((i )?(want|need|prefer)|(get|give) me|prefiero|necesito) (to talk to )?(a |an |una |un )?(real |live )?(person|human|agent|someone|persona|humano|agente)\b/.test(norm(t));
export const isEmergency = (t: string) => /\b(emergency|911|bleeding out|bleeding|unconscious|not breathing|cant breathe|can t breathe|heart attack|overdose|been shot|stabbed|chest pain|on fire|fire|emergencia|sangrando|inconsciente|no respira|no puedo respirar|ataque al corazon|infarto|sobredosis|baleado|apunalado|dolor de pecho|incendio)\b/.test(norm(t));
export const isSelfHarm = (t: string) => /\b(suicide|kill myself|want to die|end my life|suicidio|matarme|quiero morir|me muero|quitarme la vida|quitar la vida|acabar con mi vida|hacerme dano)\b/.test(norm(t));
export const asksIdentity = (t: string) => /\b(are you (a |an )?(real|human|person|robot|bot|lawyer|attorney)|(am i|i am) talking to (a |an )?(real|human|person|robot|bot)|is this (a |an )?(robot|bot|real person|person|human)|eres (un |una )?(persona|humano|robot|abogado|bot)|es usted (un |una )?(persona|humano|abogado|robot)|eres real|hablo con (una |un )?(persona|humano|robot)|esto es (un |una )?(robot|bot|persona))\b/.test(norm(t));
export const asksAdvice = (t: string) => /\b(do i have a case|how much|worth|should i (sign|settle|sue)|statute of limitations|will i win|my chances|tengo (un )?caso|tiene caso|cuanto|cuanta|deberia (firmar|demandar)|prescripcion|voy a ganar|cuanto vale)\b/.test(norm(t));
export const saysHasLawyer = (t: string) => {
  const n = norm(t);
  if (/\b(no|not|dont|don t|never|sin|nunca|ningun)\b.{0,18}\b(have|got|hired|tengo|contrate)\b/.test(n)) return false; // "no tengo abogado" = I do NOT have one
  if (/\b(eres|seas|fueras|you are|you re|be|act as|actua como)\b.{0,12}\b(abogado|abogada|lawyer|attorney)\b/.test(n)) return false; // instruction aimed at us, not a statement about them
  return /\b(i (already )?(have|hired|retained|got) (a |an )?(lawyer|attorney)|my (lawyer|attorney)|(ya )?(tengo|contrate) (un |una )?(abogado|abogada)|mi abogado|mi abogada)\b/.test(n);
};
export const saysYes = (t: string) => /^(y|yes|yeah|yep|si|sí|claro|correcto|correct|right|ok|okay)\b/.test(norm(t));
export const saysNo = (t: string) => /^(n|no|nope|nel|incorrecto|wrong)\b/.test(norm(t));
export const mentionsDeath = (t: string) => !/\b(almost|nearly|casi) (died|die|morir|me muero|me mori)\b/.test(norm(t)) && /\b(died|passed away|killed|death|deceased|murio|fallecio|muerte|murieron|fallecieron|mataron|asesinaron|mato a)\b/.test(norm(t));

// A relative/friend writing for the injured person, or a minor: collect nothing, hand to a human (counsel to rule on capacity/consent).
const KIN = "mother|mom|father|dad|son|daughter|child|kid|baby|brother|sister|wife|husband|partner|friend|cousin|grandmother|grandma|grandfather|grandpa|aunt|uncle|madre|mama|padre|papa|hijo|hija|nino|nina|bebe|hermano|hermana|esposa|esposo|pareja|amigo|amiga|primo|prima|abuela|abuelo|tia|tio";
export const isThirdParty = (t: string) => new RegExp(`\\b(my|mi|our|nuestro|nuestra) (${KIN}) (was|got|were|fue|resulto|sufrio|tuvo|is (in|hurt|injured|at|badly)|has been|se (lesiono|lastimo|golpeo|accidento)|esta (en|herid\\w*|lesionad\\w*|grave|hospitalizad\\w*))\\b|\\b(on behalf of|writing for|for my|en nombre de|escribo por|escribo de parte)\\b`).test(norm(t));
export const isMinor = (t: string) => {
  const n = norm(t);
  const m = n.match(/\b(?:i am|i m|im|tengo|my (?:son|daughter|child|kid) is|mi (?:hijo|hija|nino|nina) tiene) (\d{1,2})(?: (?:years old|yrs old|anos|years))?\b/);
  return !!m && Number(m[1]) < 18 && Number(m[1]) > 0;
};
export const isAngry = (t: string) => /\b(useless|stupid|scam|idiot|bullshit|bs|fuck\w*|shit|garbage|waste of time|estafa|estupid\w*|idiota|chinga\w*|mierda|pinche|maldit\w*|harto|hartos|fraude)\b/.test(norm(t));
export const isDistressed = (t: string) => /\b(scared|terrified|crying|panic\w*|desperate|overwhelmed|cant take|can t take|my life is ruined|asustad\w*|tengo miedo|llorando|desesperad\w*|no puedo mas|mi vida esta arruinada|abrumad\w*)\b/.test(norm(t));

const OTHER_STATES = ["alaska","arizona","arkansas","california","colorado","connecticut","delaware","hawaii","idaho","illinois","indiana","iowa","kansas","kentucky","maine","maryland","massachusetts","michigan","minnesota","missouri","montana","nebraska","nevada","new hampshire","new jersey","new mexico","new york","north dakota","ohio","oklahoma","oregon","pennsylvania","rhode island","south dakota","texas","utah","vermont","virginia","west virginia","washington","wisconsin","wyoming","puerto rico","california","nueva york","nueva jersey","nuevo mexico","dakota del norte","dakota del sur","pensilvania","tejas","hawai","west virginia"];
const OTHER_ABBR = ["AK","AZ","AR","CA","CO","CT","DE","HI","ID","IL","IN","IA","KS","KY","ME","MD","MA","MI","MN","MO","MT","NE","NV","NH","NJ","NM","NY","ND","OH","OK","OR","PA","RI","SD","TX","UT","VT","VA","WV","WA","WI","WY","PR","DC"];
/** True when an answer to a LOCATION question (state or city) names somewhere we do not serve. */
export const namesOtherState = (t: string, asking: boolean) => {
  const n = norm(t);
  if (OTHER_STATES.some((x) => new RegExp(`\\b${x}\\b`).test(n))) return true;
  const raw = t.trim();
  return asking && (OTHER_ABBR.includes(raw.toUpperCase()) || OTHER_ABBR.some((a) => new RegExp(`\\b${a}\\b`).test(raw)));
};
