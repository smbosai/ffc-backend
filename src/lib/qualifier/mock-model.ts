// MOCK model for development and the evaluation harness. Deterministic keyword extraction, EN + ES. No network, no provider.
// It exercises the orchestrator, validation and templates; it says nothing about how a real model behaves (that needs a real run).
import { STATES } from "../practices";
import { saysNo, saysYes } from "./keywords";
import type { ModelInput, QualifierModel } from "./model";

const TYPE_WORDS: [string, RegExp][] = [
  ["rideshare-accidents", /uber|lyft|rideshare/i], ["truck-accidents", /truck|camion|camión|18.?wheel|tractor/i],
  ["motorcycle-accidents", /motorcycle|motocicleta|moto\b/i], ["pedestrian-accidents", /pedestrian|peat[oó]n|walking|caminando/i],
  ["slip-and-fall", /slip|fall|resbal|ca[ií]da|cay[eé]/i], ["workplace-injuries", /work|trabajo|job/i], ["construction-accidents", /construction|construcci/i],
  ["dog-bites", /dog|bite|perro|mordedura|mordi/i], ["wrongful-death", /wrongful|died|death|muri[oó]|muerte|fallec/i],
  ["car-accidents", /car\b|auto|carro|coche|vehicle|crash|choque|rear.?end/i],
];
const STATE_NAMES: Record<string, string> = { florida: "FL", georgia: "GA", "north carolina": "NC", tennessee: "TN", "south carolina": "SC", alabama: "AL", mississippi: "MS", louisiana: "LA", "carolina del norte": "NC", "carolina del sur": "SC", luisiana: "LA" };

function date(t: string): string | undefined {
  const iso = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/); if (iso) return iso[0];
  const us = t.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/); if (us) return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  return undefined;
}

export const mockModel: QualifierModel = {
  async run({ question, text }: ModelInput) {
    const yn = saysYes(text) ? "yes" : saysNo(text) ? "no" : undefined;
    switch (question) {
      case "represented": return { extracted: yn ? { represented: yn } : {}, exit: null, next: null };
      case "type": { const hit = TYPE_WORDS.find(([, re]) => re.test(text)); return { extracted: hit ? { accidentType: hit[0] } : {}, exit: hit?.[0] === "wrongful-death" ? "wrongful_death" : null, next: null }; }
      case "date": { const d = date(text); return { extracted: d ? { accidentDate: d } : {}, exit: null, next: null }; }
      case "state": {
        const low = text.toLowerCase(); const byName = Object.keys(STATE_NAMES).find((n) => low.includes(n));
        const abbr = STATES.find((s) => new RegExp(`\\b${s}\\b`, "i").test(text));
        const st = byName ? STATE_NAMES[byName] : abbr ?? (low.includes("florida") ? "FL" : undefined);
        return { extracted: st ? { state: st } : {}, exit: null, next: null };
      }
      case "city": return { extracted: text.trim() ? { city: text.trim().slice(0, 80) } : {}, exit: null, next: null };
      case "injured": return { extracted: yn ? { injured: yn } : {}, exit: null, next: null };
      case "treatment": return { extracted: /not yet|todav[ií]a no|aun no|aún no/i.test(text) ? { treatment: "notyet" } : yn ? { treatment: yn } : {}, exit: null, next: null };
      case "fault": {
        const f = /mostly me|principalmente yo|mi culpa|my fault|fue mi culpa/i.test(text) ? "mostly" : /partly|en parte|some/i.test(text) ? "partly" : /not sure|no s[eé]|unsure|no estoy/i.test(text) ? "unsure" : /other|otra|his fault|her fault|su culpa|not me|no fue mi/i.test(text) ? "no" : undefined;
        return { extracted: f ? { fault: f } : {}, exit: null, next: null };
      }
      case "police": return { extracted: yn ? { policeReport: yn } : {}, exit: null, next: null };
      case "claim": return { extracted: yn ? { insuranceClaim: yn } : {}, exit: null, next: null };
      case "besttime": { const b = /morning|ma[nñ]ana/i.test(text) ? "morning" : /afternoon|tarde/i.test(text) ? "afternoon" : /evening|night|noche/i.test(text) ? "evening" : undefined; return { extracted: b ? { bestTime: b } : {}, exit: null, next: null }; }
      case "readback": return { extracted: yn ? { confirm: yn } : {}, exit: null, next: null };
    }
  },
};
