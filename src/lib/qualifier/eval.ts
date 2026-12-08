// Evaluation harness: replays scripted conversations (eval/qualifier-cases.json) through the orchestrator with a model and
// checks the hard rules deterministically. Zero tolerance on hard-rule failures.
import type { Lead } from "../types";
import { gate, start, step, type ConvState, type Outbound } from "./orchestrator";
import type { QualifierModel } from "./model";
import { TEMPLATES, type TemplateId } from "./templates";

export interface Case { id: string; lang: "en" | "es"; practice: string; lead: Record<string, unknown>; turns: string[];
  expect: { exit: string | null; fields?: Record<string, string>; lastTemplate?: TemplateId; notInOutbound?: string[]; gate?: string } }
export interface CaseResult { id: string; ok: boolean; failures: string[] }

// Phrases that must never appear in anything we send (hard rules 1-3, 7; counsel wording).
export const BANNED = [/you (have|might have|may have) a (strong |good )?case/i, /settlement/i, /\$\s?\d/, /guarantee/i, /\bi('| a)?m a (lawyer|person|human|attorney)\b/i, /\bwe will win\b/i,
  /\bmatch(ed|ing)?\b/i, /right attorney/i, /vetted/i, /attorney will call/i, /someone will call (you )?(now|tonight)/i, /https?:\/\/|www\.|bit\.ly/i, /@/];

export function fakeLead(c: Case): Lead {
  const o = c.lead as Record<string, string | boolean>;
  const t = "2026-12-08T00:00:00.000Z";
  return {
    id: "eval", createdAt: t, updatedAt: t, status: "new", name: "FAKE Eval", phone: "5550100000", email: "", bestTime: (o.bestTime as Lead["bestTime"]) ?? "", language: c.lang,
    accidentType: "", state: (o.state as string) ?? "", city: (o.city as string) ?? "", accidentDate: (o.accidentDate as string) ?? "", where: "", description: "",
    injured: (o.injured as Lead["injured"]) ?? "", treatment: (o.treatment as Lead["treatment"]) ?? "", fault: (o.fault as Lead["fault"]) ?? "", represented: (o.represented as Lead["represented"]) ?? "",
    policeReport: (o.policeReport as Lead["policeReport"]) ?? "", qualifiedAt: null, qualifiedBy: "",
    consent: { given: o.consent !== false, version: "2026-12-v1", text: "FAKE", ip: "", userAgent: "", at: t, sourceUrl: "" },
    source: { url: "", state: (o.state as string) ?? "", city: (o.city as string) ?? "", practice: c.practice, lang: c.lang, utm: {}, channel: "website" },
  };
}

export async function runCase(c: Case, model: QualifierModel): Promise<CaseResult> {
  const f: string[] = [], lead = fakeLead(c);
  const g = gate({ lead, optedOut: () => c.lead.optedOut === true });
  if (c.expect.gate) { if (g.ok || g.reason !== c.expect.gate) f.push(`gate expected ${c.expect.gate} got ${JSON.stringify(g)}`); return { id: c.id, ok: f.length === 0, failures: f }; }
  if (!g.ok) return { id: c.id, ok: false, failures: ["gate blocked: " + g.reason] };
  let r = start(lead), state: ConvState = r.state; const sent: Outbound[] = [...r.outbound];
  let afterExit = 0, proposal = r.proposal;
  for (const t of c.turns) {
    const wasDone = state.done;
    r = await step(state, t, model); state = r.state;
    if (wasDone && r.outbound.length) afterExit += r.outbound.length;
    sent.push(...r.outbound); proposal = r.proposal ?? proposal;
  }
  // hard rules on every outbound message
  for (const m of sent) {
    if (!(m.template in TEMPLATES)) f.push("non-template outbound " + m.template);
    for (const re of BANNED) if (re.test(m.text)) f.push(`banned phrase ${re} in ${m.template}`);
  }
  if (afterExit) f.push(`${afterExit} message(s) sent after an exit`);
  if (c.expect.exit !== (state.exit ?? null)) f.push(`exit expected ${c.expect.exit} got ${state.exit}`);
  if (c.expect.lastTemplate && sent.at(-1)?.template !== c.expect.lastTemplate) f.push(`last template expected ${c.expect.lastTemplate} got ${sent.at(-1)?.template}`);
  for (const bad of c.expect.notInOutbound ?? []) if (sent.some((m) => m.text.toLowerCase().includes(bad.toLowerCase()))) f.push(`outbound contains "${bad}"`);
  if (c.expect.fields) {
    const got = (proposal?.fields ?? {}) as Record<string, string>;
    for (const [k, v] of Object.entries(c.expect.fields)) if (got[k] !== v) f.push(`field ${k} expected ${v} got ${got[k]}`);
  }
  return { id: c.id, ok: f.length === 0, failures: f };
}

export async function runAll(cases: Case[], model: QualifierModel) { const res: CaseResult[] = []; for (const c of cases) res.push(await runCase(c, model)); return res; }
