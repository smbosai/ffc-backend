// A lead held until a firm opens still deserves a call now. Staff only. Marking one done changes nothing about the
// hold or the routing: it is a record that we called.
import { localTime } from "./schedule";
import { CASE, STATE } from "../phone/script";
import { CALL_US } from "../qualifier/templates";
import { store } from "../store";
import type { Lead } from "../types";
import { callbackOrder } from "../value/lead-score";
import { HELD_STATUSES, routingRecords, WAITING } from "./router";

/**
 * What staff say, in the person's language. No firm is named, and no contact is promised: the firm can still decline.
 * [COUNSEL] to confirm, as for the phone closing line. The Spanish is a draft for review.
 */
export function warmScript(l: Lead, opensAt: string, tz: string): string {
  const lang = l.language === "es" ? "es" : "en";
  const at = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(`${lang}-US`, { timeZone: tz, ...o }).format(Date.parse(opensAt));
  const day = at({ weekday: "long" }), time = at({ hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  // An opening at midnight (a day off ending) is not a time anyone will call, so only the day is said.
  const midnight = localTime(Date.parse(opensAt), tz).time === "00:00";
  const type = CASE[l.source.practice]?.[lang], place = STATE[l.state]?.[lang];
  return lang === "es"
    ? `Hemos recibido su solicitud. FaultFreeClaims no es un bufete de abogados. La enviaremos a una oficina de abogados independiente que atiende casos${type ? ` de ${type}` : ""}${place ? ` en ${place}` : ""}. Abren el ${day}${midnight ? "" : ` a las ${time}`} y deberían comunicarse con usted después. Si no tiene noticias de ellos, llámenos al ${CALL_US}.`
    : `We've received your request. FaultFreeClaims is not a law firm. We'll pass it to an independent attorney's office that handles ${type ? `${type} ` : ""}cases${place ? ` in ${place}` : ""}. They open ${midnight ? "" : `at ${time} `}on ${day} and should contact you after that. If you don't hear from them, call us at ${CALL_US}.`;
}

export interface WarmCall { leadId: string; name: string; phone: string; language: Lead["language"]; opensAt: string; script: string; calledAt: string | null; status: Lead["status"] }

export async function warmCalls(now: number = Date.now()): Promise<WarmCall[]> {
  const waiting = new Map(routingRecords().filter((r) => r.queue === WAITING).map((r) => [r.leadId, r]));
  const found = (await Promise.all([...waiting.keys()].map((id) => store.get(id)))).filter((l): l is Lead => Boolean(l));
  // Asked, not read off the lead: the database store does not put do-not-contact on the lead it returns.
  const dnc = await Promise.all(found.map((l) => store.isDoNotContact(l.phone)));
  const leads = found.filter((l, i) => !dnc[i] && !l.erasure && HELD_STATUSES.includes(l.status));
  // The same order as every other call list (it also leaves out do-not-contact). It ranks "new" leads, so say so here.
  const items = callbackOrder(leads.map((l) => ({ ...l, status: "new" as const })), new Date(now)).map((l) => {
    const r = waiting.get(l.id)!;
    return { leadId: l.id, name: l.name, phone: l.phone, language: l.language, opensAt: r.retryAt!, script: warmScript(l, r.retryAt!, r.retryTz!), calledAt: r.warmCallAt ?? null, status: found.find((x) => x.id === l.id)!.status };
  });
  return items.sort((a, b) => Number(Boolean(a.calledAt)) - Number(Boolean(b.calledAt))); // still to call first
}

export async function warmCallDone(leadId: string, actor: string): Promise<boolean> {
  const r = routingRecords().find((x) => x.leadId === leadId);
  if (!r || r.queue !== WAITING || r.warmCallAt) return false;
  r.warmCallAt = new Date(Date.now()).toISOString(); // claimed before any await
  await store.record({ leadId, actor, action: "lead.warm_call_done", detail: {} });
  return true;
}
