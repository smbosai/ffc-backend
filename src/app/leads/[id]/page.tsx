"use client";
import { isTestLead } from "@/lib/test-lead";
import Link from "next/link";
import { use, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, clearToken, getToken } from "@/lib/client";
import { moveError, needsReason } from "@/lib/moves";
import { MoveReasonDialog, type PendingMove } from "@/components/MoveReasonDialog";
import { FAULT_LABEL, OTHER_PARTY_LABEL, STATUSES, STATUS_LABEL, STOP_LIFT_VERIFICATIONS, WHEN_LABEL, type AuditEvent, type Lead, type LeadStatus, type Note } from "@/lib/types";
import { StatusBadge } from "@/components/StatusBadge";
import { DeletionCard } from "@/components/DeletionCard";
import { NewConsentBanner } from "@/components/NewConsentBanner";
import { DuplicateCard } from "@/components/DuplicateCard";
import { ValueCard } from "@/components/LeadValue";
import { CallOutcomes } from "@/components/CallOutcomes";
import { AiReviewCard } from "@/components/AiReviewCard";
import { ChatCard } from "@/components/ChatCard";
import { ActivityCard } from "@/components/ActivityCard";
import { SpamHold } from "@/components/SpamHold";
import { QualifierCard } from "@/components/QualifierCard";
import { ReferralCard } from "@/components/ReferralCard";

type Detail = { lead: Lead; notes: Note[]; audit: AuditEvent[] };

const Row = ({ k, v }: { k: string; v: string }) => (
  <div className="flex justify-between gap-4 border-b border-slate-100 py-2 text-sm last:border-0">
    <dt className="text-slate-500">{k}</dt><dd className="text-right font-medium">{v || "—"}</dd>
  </div>
);

const FILLED_LABEL: Record<string, string> = { injured: "Injured", treatment: "Treatment", represented: "Has attorney", fault: "Fault", accidentDate: "Date", accidentWhen: "When", state: "State", accidentType: "Type", bestTime: "Best time", policeReport: "Police report", otherPartyType: "Other party" };

export default function LeadDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [d, setD] = useState<Detail | null>(null);
  const [missing, setMissing] = useState(false);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState<PendingMove | null>(null);

  const load = useCallback(async () => {
    const { status, data } = await api<Detail>(`/api/v1/leads/${id}`);
    if (status === 401) { clearToken(); router.replace("/sign-in"); return; }
    if (status === 404) { setMissing(true); return; }
    setD(data);
  }, [id, router]);

  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
  }, [load, router]);

  // "Refer" on an inbox card links to #refer; the section only exists once the lead has loaded.
  const loaded = Boolean(d);
  useEffect(() => { if (loaded && location.hash === "#refer") document.getElementById("refer")?.scrollIntoView(); }, [loaded]);

  async function patch(body: { status?: LeadStatus; note?: string; reason?: string; reasonNote?: string }) {
    await api(`/api/v1/leads/${id}`, { method: "PATCH", body: JSON.stringify(body) });
    setNote("");
    await load();
  }

  if (missing) return <main className="p-6">Lead not found. <Link href="/" className="underline">Back</Link></main>;
  if (!d) return <main className="p-6 text-sm text-slate-500">Loading…</main>;
  const { lead: l } = d;
  const tel = l.phone.replace(/[^\d+]/g, "");

  return (
    <div className="flex flex-1 flex-col">
      <header className="pt-safe sticky top-0 z-10 border-b bg-background">
        <div className="flex min-h-14 items-center gap-2 px-2">
          <Link href="/" className="flex min-h-11 min-w-11 items-center justify-center text-xl" aria-label="Back">←</Link>
          <h1 className="truncate text-lg font-bold">{l.name}</h1>
        </div>
      </header>
      <main className="pb-safe flex flex-col gap-4 p-3 pb-8">
        <div className="flex items-center justify-between"><StatusBadge status={l.status} />
          <span className="text-xs text-slate-500">{new Date(l.createdAt).toLocaleString()}</span></div>
        {isTestLead(l) && <p role="status" className="rounded-lg border border-violet-400 bg-violet-50 p-3 text-sm text-violet-900">TEST lead from the go-live check. Not a real person: it is never sent to a firm or counted in reports.</p>}
        {l.spamSuspect && <SpamHold lead={l} onChanged={load} />}
        {l.newAfterStop ? (
          <NewConsentBanner leadId={l.id} stoppedAt={l.newAfterStop} receivedAt={l.createdAt} onCleared={load} />
        ) : l.doNotContact ? (
          <p className="rounded-lg bg-red-100 p-3 text-sm font-semibold text-red-900">Do not contact: this person asked us to stop. Do not call, text or email.</p>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <a href={`tel:${tel}`} className="flex min-h-12 items-center justify-center rounded-lg bg-emerald-600 font-semibold text-white">Call</a>
            <a href={`sms:${tel}`} className="flex min-h-12 items-center justify-center rounded-lg bg-slate-800 font-semibold text-white">Text</a>
          </div>
        )}
        <CallOutcomes key={`out-${l.updatedAt}`} leadId={l.id} status={l.status} represented={l.represented} doNotContact={l.doNotContact} onDone={load} />
        <DuplicateCard leadId={l.id} onChanged={load} />
        <DeletionCard lead={l} onChanged={load} />
        <ValueCard l={l} />
        <section className="rounded-xl bg-white p-3 shadow-sm">
          <h2 className="mb-1 font-semibold">Move to</h2>
          <div className="flex flex-wrap gap-2">
            {STATUSES.filter((s) => s !== l.status && !moveError(l, s)).map((s) => (
              <button key={s} onClick={() => (needsReason(l.status, s) ? setPending({ lead: l, to: s }) : void patch({ status: s }))} className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm">{STATUS_LABEL[s]}</button>
            ))}
          </div>
        </section>
        <MoveReasonDialog move={pending} onCancel={() => setPending(null)} onConfirm={(m, reason, reasonNote) => { setPending(null); void patch({ status: m.to, reason, reasonNote }); }} />
        <AiReviewCard key={`ai-${l.updatedAt}`} lead={l} onChanged={load} />
        <ChatCard key={`chat-${l.updatedAt}`} leadId={l.id} />
        <QualifierCard key={`q-${l.updatedAt}`} lead={l} onSaved={load} />
        <div id="refer" className="scroll-mt-16"><ReferralCard lead={l} onChanged={load} /></div>
        <section className="rounded-xl bg-white p-3 shadow-sm"><h2 className="font-semibold">Contact</h2><dl>
          <Row k="Phone" v={l.phone} /><Row k="Email" v={l.email} /><Row k="Best time" v={l.bestTime} /><Row k="Language" v={l.language.toUpperCase()} /></dl></section>
        <section className="rounded-xl bg-white p-3 shadow-sm"><h2 className="font-semibold">Accident</h2><dl>
          {l.filledFrom && Object.keys(l.filledFrom).length > 0 && (
            <ul className="mb-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
              {Object.entries(l.filledFrom).map(([k, m]) => <li key={k}>{FILLED_LABEL[k] ?? k}: from duplicate {m.ref}, {new Date(m.at).toLocaleDateString()}</li>)}
            </ul>
          )}
          <Row k="Type" v={l.accidentType} /><Row k="Where" v={[l.city, l.state].filter(Boolean).join(", ")} /><Row k="Date" v={l.accidentDate || WHEN_LABEL[l.accidentWhen]} />
          <Row k={l.source.practice === "wrongful-death" ? "Family member passed away" : "Injured"} v={l.injured} /><Row k="Treatment" v={l.treatment} /><Row k="Fault" v={FAULT_LABEL[l.fault]} /><Row k="Has attorney" v={l.represented} />
          <Row k="Other party" v={OTHER_PARTY_LABEL[l.otherPartyType]} />{l.otherPartyCompany && <Row k="Company" v={l.otherPartyCompany} />}</dl>
          {l.description && <p className="mt-2 text-sm">{l.description}</p>}</section>
        <section className="rounded-xl bg-white p-3 shadow-sm"><h2 className="font-semibold">Consent &amp; source</h2><dl>
          <Row k="Consent given" v={new Date(l.consent.at).toLocaleString()} /><Row k="Channel" v={l.source.channel} />
          <Row k="Page" v={l.consent.sourceUrl} /><Row k="UTM" v={Object.entries(l.source.utm).map(([k, v]) => `${k}=${v}`).join(" ")} /></dl>
          <p className="mt-2 text-xs text-slate-500">“{l.consent.text}”</p>
          {l.consentProofs?.map((p) => <p key={p.hash} className="mt-1 break-all font-mono text-xs text-slate-500">SHA-256 {p.hash}</p>)}
          <Link href={`/leads/${l.id}/consent`} className="flex min-h-11 items-center text-sm underline">Consent certificate</Link></section>
        <section className="rounded-xl bg-white p-3 shadow-sm"><h2 className="font-semibold">Notes</h2>
          <ul className="my-2 flex flex-col gap-2">{d.notes.map((n) => <li key={n.id} className="rounded-lg bg-slate-50 p-2 text-sm">{n.body}
            <div className="text-xs text-slate-500">{new Date(n.createdAt).toLocaleString()}</div></li>)}</ul>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} aria-label="New note" className="w-full rounded-lg border border-slate-300 p-2 text-base" />
          <button disabled={!note.trim()} onClick={() => patch({ note })} className="mt-2 min-h-11 rounded-lg bg-primary px-4 font-semibold text-white disabled:opacity-50">Add note</button></section>
        <ActivityCard key={`act-${l.updatedAt}`} of="lead" id={l.id} fallback={
          <section className="rounded-xl bg-white p-3 shadow-sm"><h2 className="font-semibold">Activity</h2>
            <ul className="mt-1 text-xs text-slate-600">{d.audit.filter((a) => a.action !== "lead.viewed").map((a) => <li key={a.id}>{new Date(a.at).toLocaleString()} · {a.action}{a.detail.to ? ` → ${a.detail.to}` : ""}{a.action === "dnc.cleared" ? `: ${STOP_LIFT_VERIFICATIONS[a.detail.verification as keyof typeof STOP_LIFT_VERIFICATIONS] ?? ""}` : ""}</li>)}</ul></section>
        } />
      </main>
    </div>
  );
}
