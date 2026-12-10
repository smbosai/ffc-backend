"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ArrowRightLeft, Mic, MicOff, Pause, Phone, PhoneIncoming, PhoneOff, Play } from "lucide-react";
import { PRESENCE_EVENT, PresenceSwitch } from "@/components/PresenceSwitch";
import { card, field } from "@/components/form-styles";
import { Button } from "@/components/ui/button";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api, clearToken, getToken } from "@/lib/client";
import { CONSENT_VERSIONS, PHONE_CONSENT_VERSION } from "@/lib/consent";
import { PRACTICES, STATES } from "@/lib/practices";
import type { RoutingResult } from "@/lib/phone/routing-result";
import { QUESTIONS, T, closingLine, emptyAnswers, type Answers } from "@/lib/phone/script";
import { DISPOSITION_LABEL, MANUAL_DISPOSITIONS, type CallView, type Presence } from "@/lib/phone/types";
import type { Lang } from "@/lib/types";
import { cn } from "@/lib/utils";

type Board = { presence: Presence; ringing: CallView | null; current: CallView | null; log: CallView[]; routing: RoutingResult | null };
const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const langName = (l: Lang) => (l === "es" ? "Spanish" : "English");
const outcome = (c: CallView) => c.disposition ? DISPOSITION_LABEL[c.disposition] : c.state === "to_ai" ? "No one available (AI agent not built)" : c.state === "declined" ? "Declined (AI agent not built)" : c.state === "ended" ? "Wrapping up" : "On the call";

export default function PhonePage() {
  const router = useRouter();
  const [b, setB] = useState<Board | null>(null);
  const [off, setOff] = useState("");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const { status, data } = await api<Board>("/api/v1/phone/calls");
    if (status === 401) { clearToken(); router.replace("/sign-in"); return; }
    if (status !== 200) { setOff("The phone screen runs on sample data only for now."); return; }
    setB(data);
  }, [router]);

  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
    const t = setInterval(() => void load(), 3000); // TODO(provider): push call events instead of polling
    const now = () => void load();
    window.addEventListener(PRESENCE_EVENT, now);
    return () => { clearInterval(t); window.removeEventListener(PRESENCE_EVENT, now); };
  }, [load, router]);

  async function post(url: string, body: unknown) {
    setMsg("");
    const r = await api<{ error?: string; routedTo?: string }>(url, { method: "POST", body: JSON.stringify(body) });
    if (r.status >= 400) setMsg(r.data.error === "busy" ? "Finish your current call first." : "That did not work. The call may have changed; try again.");
    if (r.data.routedTo === "ai") setMsg("No one is Available, so this call would go to the AI agent (not built yet).");
    window.dispatchEvent(new Event(PRESENCE_EVENT)); // answering and wrapping up change your status; this also reloads
  }
  const simulate = (lang: Lang) => void post("/api/v1/phone/calls", { lang });

  return (
    <div className="flex min-h-svh flex-1 flex-col">
      <header className="pt-safe sticky top-0 z-10 border-b bg-background">
        <div className="flex min-h-14 flex-wrap items-center gap-2 px-3 py-1.5 md:px-4">
          <SidebarTrigger aria-label="Menu" />
          <h1 className="mr-auto text-lg font-semibold">Phone</h1>
          <PresenceSwitch className="max-sm:w-full" />
        </div>
      </header>
      <main className="pb-safe flex flex-col gap-4 p-3 pb-16 md:p-4">
        {off && <p className="text-sm text-muted-foreground">{off}</p>}
        <p role="status" className={cn("text-sm font-medium text-amber-800", !msg && "sr-only")}>{msg}</p>

        {b?.ringing && !b.current && (
          <section aria-live="assertive" className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-primary bg-primary/5 p-4">
            <PhoneIncoming aria-hidden className="size-7 text-primary motion-safe:animate-pulse" />
            <div className="mr-auto">
              <p className="font-semibold">Incoming call · {langName(b.ringing.lang)}</p>
              <p className="font-mono text-sm text-muted-foreground">{b.ringing.from} <span className="font-sans">· number shows when you answer</span></p>
            </div>
            <Button variant="outline" className="h-11 px-5" onClick={() => void post(`/api/v1/phone/calls/${b.ringing!.id}`, { action: "decline" })}>Decline</Button>
            <Button className="h-11 px-5" onClick={() => void post(`/api/v1/phone/calls/${b.ringing!.id}`, { action: "answer" })}><Phone />Answer</Button>
          </section>
        )}

        {b?.current ? <ActiveCall key={b.current.id} call={b.current} routing={b.routing} post={post} /> : b && !b.ringing && (
          <section className={cn(card, "flex flex-wrap items-center gap-3 p-4")}>
            <p className="mr-auto text-sm text-muted-foreground">{b.presence === "available" ? "Waiting for a call." : "Set yourself to Available to receive calls."}</p>
            <span className="text-sm text-muted-foreground">Simulate incoming call:</span>
            <Button variant="outline" className="h-11" onClick={() => simulate("en")}>English caller</Button>
            <Button variant="outline" className="h-11" onClick={() => simulate("es")}>Spanish caller</Button>
          </section>
        )}

        {b && <CallLog log={b.log} />}
      </main>
    </div>
  );
}

function ActiveCall({ call, routing, post }: { call: CallView; routing: RoutingResult | null; post: (url: string, body: unknown) => Promise<void> }) {
  const [lang, setLang] = useState<Lang>(call.lang);
  const [a, setA] = useState<Answers>(() => emptyAnswers(call.from));
  const [consent, setConsent] = useState(false);
  const [notes, setNotes] = useState("");
  const [disposition, setDisposition] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const live = call.state === "active";
  useEffect(() => { if (!live) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [live]);

  const set = (k: keyof Answers, v: string) => setA((s) => ({ ...s, [k]: v }));
  const url = `/api/v1/phone/calls/${call.id}`;
  const control = (action: string, extra: object = {}) => void post(url, { action, ...extra });
  const missing = !a.name.trim() ? "Enter the caller's name." : a.phone.replace(/\D/g, "").length < 7 ? "Enter a phone number." : !consent ? "Read the consent text and tick the box when the caller says yes." : "";

  async function createLead() {
    if (missing || saving) return;
    setSaving(true); setError("");
    const r = await api<{ error?: string }>(`${url}/lead`, { method: "POST", body: JSON.stringify({ ...a, consent, lang }) });
    setSaving(false);
    if (r.status >= 400) setError("The lead was not saved. Check the answers and try again.");
    else window.dispatchEvent(new Event(PRESENCE_EVENT));
  }

  const controlCls = "h-12 justify-start gap-2 lg:w-full";
  return (
    <div className="grid items-start gap-3 lg:grid-cols-[13rem_minmax(0,1fr)_18rem]">
      <section aria-label="Call controls" className={cn(card, "flex flex-col gap-3 lg:sticky lg:top-20")}>
        <div>
          <p className="font-mono text-sm">{call.from}</p>
          <p className="font-mono text-3xl font-semibold tabular-nums">{clock((call.endedAt ? Date.parse(call.endedAt) : now) - Date.parse(call.answeredAt!))}</p>
          <p className="text-sm text-muted-foreground">{!live ? (call.transferredTo ? `Transferred to ${call.transferredTo}` : "Call ended") : call.held ? "On hold" : call.muted ? "Muted" : "Connected"}</p>
        </div>
        {live && (
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
            <Button variant="outline" className={controlCls} aria-pressed={call.muted} onClick={() => control("mute", { on: !call.muted })}>{call.muted ? <MicOff /> : <Mic />}{call.muted ? "Unmute" : "Mute"}</Button>
            <Button variant="outline" className={controlCls} aria-pressed={call.held} onClick={() => control("hold", { on: !call.held })}>{call.held ? <Play /> : <Pause />}{call.held ? "Resume" : "Hold"}</Button>
            <Button variant="outline" className={controlCls} onClick={() => control("transfer", { to: "supervisor" })}><ArrowRightLeft />Transfer</Button>
            <Button variant="destructive" className={controlCls} onClick={() => control("hangup")}><PhoneOff />Hang up</Button>
          </div>
        )}
        <p className="text-xs text-muted-foreground">Practice mode: no audio, nothing is recorded.</p>
      </section>

      <section aria-label="Intake script" lang={lang} className={cn(card, "flex flex-col gap-4")}>
        <div className="flex flex-wrap items-center gap-2" lang="en">
          <h2 className="mr-auto font-semibold">Intake script</h2>
          <ToggleGroup type="single" variant="outline" spacing={0} value={lang} aria-label="Script language" onValueChange={(v) => { if (v) { setLang(v as Lang); setConsent(false); } }}>
            <ToggleGroupItem value="en" className="h-11 px-4">English</ToggleGroupItem>
            <ToggleGroupItem value="es" className="h-11 px-4">Español</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <label className="flex flex-col gap-1 text-sm font-medium">{T.name[lang]}<input className={field} autoComplete="off" disabled={Boolean(call.leadId)} value={a.name} onChange={(e) => set("name", e.target.value)} /></label>
        <label className="flex flex-col gap-1 text-sm font-medium">{T.phone[lang]}<input className={field} type="tel" autoComplete="off" disabled={Boolean(call.leadId)} value={a.phone} onChange={(e) => set("phone", e.target.value)} /></label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm font-medium">{T.state[lang]}
            <select className={field} disabled={Boolean(call.leadId)} value={a.state} onChange={(e) => set("state", e.target.value)}><option value="">{T.choose[lang]}</option>{STATES.map((s) => <option key={s}>{s}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">{T.type[lang]}
            <select className={field} disabled={Boolean(call.leadId)} value={a.accidentType} onChange={(e) => set("accidentType", e.target.value)}><option value="">{T.choose[lang]}</option>{PRACTICES.map((p) => <option key={p.slug} value={p.slug}>{lang === "es" ? p.es : p.name}</option>)}</select>
          </label>
        </div>
        {QUESTIONS.map((q) => (
          <fieldset key={q.id} disabled={Boolean(call.leadId)}>
            <legend className="mb-1.5 text-sm font-medium">{(a.accidentType === "wrongful-death" && q.death ? q.death : q)[lang]}</legend>
            <div className="flex flex-wrap gap-2">
              {q.options.map((o) => (
                <Button key={o.v} type="button" variant="outline" aria-pressed={a[q.id] === o.v} className="h-11 px-4 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:font-semibold" onClick={() => set(q.id, a[q.id] === o.v ? "" : o.v)}>{o[lang]}</Button>
              ))}
            </div>
            {q.id === "otherPartyType" && a.otherPartyType === "company" && (
              <label className="mt-3 flex flex-col gap-1 text-sm font-medium">{T.company[lang]}<input className={field} autoComplete="off" maxLength={120} value={a.otherPartyCompany} onChange={(e) => set("otherPartyCompany", e.target.value)} /></label>
            )}
          </fieldset>
        ))}
        <div className="rounded-lg border bg-muted/50 p-3">
          <p className="text-xs font-semibold text-amber-800" lang="en">Read aloud, word for word. DRAFT wording: counsel must approve it before real calls.</p>
          <p className="mt-2 text-base leading-relaxed">{CONSENT_VERSIONS[PHONE_CONSENT_VERSION].text[lang]}</p>
          <label className="mt-2 flex min-h-11 items-center gap-3 text-sm font-semibold" lang="en">
            <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={consent || Boolean(call.leadId)} disabled={Boolean(call.leadId)} onChange={(e) => setConsent(e.target.checked)} />
            Consent given (the caller said yes)
          </label>
        </div>
      </section>

      <section aria-label="Notes and outcome" className={cn(card, "flex flex-col gap-3 lg:sticky lg:top-20")}>
        {call.leadId ? (
          <>
            <p className="text-sm font-semibold text-primary">Lead created. <Link className="inline-flex min-h-11 items-center underline" href={`/leads/${call.leadId}`}>Open the lead</Link></p>
            <Routed routing={routing} lang={lang} />
          </>
        ) : (
          <>
            <Button className="h-12" disabled={Boolean(missing) || saving} onClick={() => void createLead()}>{saving ? "Saving…" : "Create lead"}</Button>
            {missing && <p className="text-xs text-muted-foreground">{missing}</p>}
          </>
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <label className="flex flex-col gap-1 text-sm font-medium">Notes<textarea className={cn(field, "min-h-28 py-2")} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        {!call.leadId && (
          <label className="flex flex-col gap-1 text-sm font-medium">Outcome (without a lead)
            <select className={field} value={disposition} onChange={(e) => setDisposition(e.target.value)}><option value="">Choose…</option>{MANUAL_DISPOSITIONS.map((d) => <option key={d} value={d}>{DISPOSITION_LABEL[d]}</option>)}</select>
          </label>
        )}
        <Button variant="outline" className="h-11" disabled={live || (!call.leadId && !disposition)} onClick={() => control("wrapup", { disposition, notes })}>Finish call</Button>
        {live && <p className="text-xs text-muted-foreground">Hang up before finishing.</p>}
      </section>
    </div>
  );
}

function Routed({ routing, lang }: { routing: RoutingResult | null; lang: Lang }) {
  const why = routing?.reasons.map((r) => r.replaceAll("_", " ")).join(", ");
  return (
    <div role="status" className="flex flex-col gap-2 rounded-lg border bg-muted/50 p-3 text-sm">
      {!routing || routing.status === "routing" ? <p>Finding an attorney’s office…</p> : routing.status === "assigned" ? (
        <>
          <p className="font-semibold">Assigned to {routing.firm}</p>
          <p className="text-xs text-muted-foreground">Tell the caller:</p>
          <p lang={lang} className="text-base leading-relaxed">{closingLine(routing.practice, routing.state, lang)}</p>
        </>
      ) : (
        <>
          <p className="font-semibold">{routing.status === "not_qualified" ? "Not qualified" : "Waiting for staff review"}</p>
          <p>Reason: {why}</p>
          <p className="text-xs text-amber-800">Do not tell the caller that an office will contact them.</p>
        </>
      )}
    </div>
  );
}

function CallLog({ log }: { log: CallView[] }) {
  return (
    <section className={card}>
      <h2 className="mb-1 font-semibold">Recent calls</h2>
      {log.length === 0 && <p className="text-sm text-muted-foreground">No calls yet.</p>}
      <ul className="divide-y">
        {log.map((c) => (
          <li key={c.id} className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-0.5 py-1.5 text-sm">
            <span className="font-mono">{c.from}</span>
            <span className="text-muted-foreground">{new Date(c.startedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · {langName(c.lang)}</span>
            <span className="mr-auto font-medium">{outcome(c)}</span>
            <span className="text-muted-foreground">{c.agentName || "—"}</span>
            {c.leadId && <Link className="inline-flex min-h-11 min-w-11 items-center justify-center font-medium text-primary underline" href={`/leads/${c.leadId}`}>Lead</Link>}
          </li>
        ))}
      </ul>
    </section>
  );
}
