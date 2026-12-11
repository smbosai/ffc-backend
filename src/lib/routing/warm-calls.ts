// A lead held until a firm opens still deserves a call now. Staff only. Marking one done changes nothing about the
// hold or the routing: it is a record that we called.
import { PRACTICES } from "../practices";
import { store } from "../store";
import type { Lead } from "../types";
import { callbackOrder } from "../value/lead-value";
import { routingRecords, WAITING } from "./router";

const TYPE: Record<string, string> = {
  "car-accidents": "car accident", "truck-accidents": "truck accident", "motorcycle-accidents": "motorcycle accident", "rideshare-accidents": "rideshare accident",
  "pedestrian-accidents": "pedestrian accident", "slip-and-fall": "slip and fall", "workplace-injuries": "workplace injury", "construction-accidents": "construction accident",
  "dog-bites": "dog bite", "wrongful-death": "wrongful death",
};
const STATE: Record<string, [string, string]> = {
  FL: ["Florida", "Florida"], GA: ["Georgia", "Georgia"], NC: ["North Carolina", "Carolina del Norte"], TN: ["Tennessee", "Tennessee"],
  SC: ["South Carolina", "Carolina del Sur"], AL: ["Alabama", "Alabama"], MS: ["Mississippi", "Misisipi"], LA: ["Louisiana", "Luisiana"],
};

/** What to say, in the person's language. No firm is named. The Spanish is a draft: [REVIEW] before real calls. */
export function warmScript(l: Lead, opensAt: string, tz: string): string {
  const es = l.language === "es";
  const at = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(es ? "es-US" : "en-US", { timeZone: tz, ...o }).format(Date.parse(opensAt));
  const day = at({ weekday: "long" }), time = at({ hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  const practice = PRACTICES.find((p) => p.slug === l.source.practice);
  const state = STATE[l.state]?.[es ? 1 : 0] ?? l.state;
  if (es) {
    const type = practice ? ` de ${practice.es.toLowerCase().replace("uber y lyft", "Uber y Lyft")}` : "";
    return `Hemos recibido su solicitud. Una oficina de abogados independiente que atiende casos${type} en ${state} abre el ${day} a las ${time} y se pondrá en contacto entonces. Si algo cambia, llámenos al 866-331-6985.`;
  }
  return `We've received your request. An independent attorney's office that handles ${TYPE[l.source.practice] ?? "accident"} cases in ${state} opens at ${time} on ${day} and will be in touch then. If anything changes, call us at 866-331-6985.`;
}

export interface WarmCall { leadId: string; name: string; phone: string; language: Lead["language"]; opensAt: string; script: string }

export async function warmCalls(now: number = Date.now()): Promise<WarmCall[]> {
  const waiting = new Map(routingRecords().filter((r) => r.queue === WAITING && !r.warmCallAt).map((r) => [r.leadId, r]));
  const leads = (await Promise.all([...waiting.keys()].map((id) => store.get(id)))).filter((l): l is Lead => Boolean(l));
  // The same order as every other call list (it also leaves out do-not-contact). It ranks "new" leads, so say so here.
  return callbackOrder(leads.map((l) => ({ ...l, status: "new" as const })), new Date(now)).map((l) => {
    const r = waiting.get(l.id)!;
    return { leadId: l.id, name: l.name, phone: l.phone, language: l.language, opensAt: r.retryAt!, script: warmScript(l, r.retryAt!, r.retryTz!) };
  });
}

export async function warmCallDone(leadId: string, actor: string): Promise<boolean> {
  const r = routingRecords().find((x) => x.leadId === leadId);
  if (!r || r.queue !== WAITING || r.warmCallAt) return false;
  r.warmCallAt = new Date(Date.now()).toISOString(); // claimed before any await
  await store.record({ leadId, actor, action: "lead.warm_call_done", detail: {} });
  return true;
}
