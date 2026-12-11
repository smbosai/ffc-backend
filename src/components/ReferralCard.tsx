"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import { REFER_BLOCK_TEXT, referBlock } from "@/lib/moves";
import { DEFAULT_SHARED, REFERRAL_METHODS, REFERRAL_OUTCOMES, SHAREABLE_FIELDS, SYSTEM_OUTCOMES, type Attorney, type Lead, type Referral, type ShareableField } from "@/lib/types";
import { ALSO_REASONS } from "@/lib/types";
import { SEND_ERRORS, Thread, type ThreadMessage } from "@/components/Thread";
import { StateBadges } from "@/components/CoverageCard";
import { ReceivingBadge } from "@/components/ReceivingSwitch";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

const LABEL: Record<ShareableField, string> = {
  name: "Name", phone: "Phone", email: "Email", bestTime: "Best time to call", language: "Language", accidentType: "Accident type", state: "State", city: "City",
  accidentDate: "Accident date", where: "Where it happened", description: "Description (free text)", injured: "Injured", treatment: "Got treatment", fault: "At fault",
  represented: "Already has a lawyer", policeReport: "Police report", accidentWhen: "When (approx.)", otherPartyType: "Other party", otherPartyCompany: "Other party company",
};

type StaffReferral = Referral & { acknowledgedAt: string | null; confirmedBy: string; canConfirm: boolean; thread: boolean; revoked: boolean; unread: number; billing: string | null };
const BILLING: Record<string, string> = { accrued: "Fee accrued", disputed: "Fee disputed", pending_outcome: "Pending outcome", not_billable: "Not billable" };

function StaffThread({ leadId, referral }: { leadId: string; referral: StaffReferral }) {
  const [messages, setMessages] = useState<ThreadMessage[] | null>(null);
  const url = `/api/v1/leads/${leadId}/referrals/${referral.id}/messages`;
  const load = async () => { const r = await api<{ messages?: ThreadMessage[] }>(url); setMessages(r.data.messages ?? []); };
  if (!messages) return <Button variant="outline" className="mt-1 min-h-11 self-start" onClick={() => void load()}>Messages{referral.unread ? ` (${referral.unread} new)` : ""}</Button>;
  return <div className="mt-2"><Thread messages={messages} mine="ffc" onSend={referral.revoked ? undefined : async (body) => {
    const r = await api<{ error?: string }>(url, { method: "POST", body: JSON.stringify({ body }) });
    if (r.status !== 201) return SEND_ERRORS[r.data.error ?? ""] ?? "Could not send.";
    await load();
    return "";
  }} /></div>;
}

/** For a firm that took the lead off the portal: records its acknowledgement (and the lead fee). Admins only. */
function ConfirmByStaff({ leadId, referral, onDone }: { leadId: string; referral: StaffReferral; onDone: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [how, setHow] = useState("phone");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  if (!open) return <Button variant="outline" className="mt-1 min-h-11 self-start" onClick={() => setOpen(true)}>Firm confirmed by phone/email…</Button>;
  async function record() {
    const r = await api(`/api/v1/leads/${leadId}/referrals/${referral.id}/confirm`, { method: "POST", body: JSON.stringify({ how, note }) });
    if (r.status === 200) await onDone(); else setMsg("Could not record it. Reload and check the referral.");
  }
  return (
    <div className="mt-1 flex flex-col gap-2 rounded-lg border p-2">
      <p className="text-xs text-muted-foreground">This counts as the firm&apos;s acknowledgement: the lead fee is charged and the firm sees the lead in its portal.</p>
      <NativeSelect aria-label="How the firm confirmed" value={how} onChange={(e) => setHow(e.target.value)} className="w-full [&>select]:min-h-11 [&>select]:text-base"><NativeSelectOption value="phone">By phone</NativeSelectOption><NativeSelectOption value="email">By email</NativeSelectOption></NativeSelect>
      <Input aria-label="Confirmation note" placeholder="Who at the firm confirmed (required)" required value={note} onChange={(e) => setNote(e.target.value)} className="min-h-11 text-base" />
      <div className="flex gap-2"><Button className="min-h-11 px-4" disabled={!note.trim()} onClick={() => void record()}>Record</Button><Button variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button></div>
      {msg && <p role="status" className="text-sm text-red-700">{msg}</p>}
    </div>
  );
}

/** Matching attorneys, the "send to attorney" action with an explicit field picker, and referral history. */
export function ReferralCard({ lead, onChanged, startOpen = false, onCancel }: { lead: Lead; onChanged: () => void; startOpen?: boolean; onCancel?: () => void }) {
  const [matches, setMatches] = useState<Attorney[]>([]);
  const [blocked, setBlocked] = useState<{ id: string; firm: string; why: string }[]>([]); // cover this lead, cannot be sent now
  const [refs, setRefs] = useState<StaffReferral[]>([]);
  const [open, setOpen] = useState(startOpen);
  const [attorneyId, setAttorneyId] = useState("");
  const [fields, setFields] = useState<ShareableField[]>(DEFAULT_SHARED);
  const [method, setMethod] = useState("manual");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  const [warn, setWarn] = useState<{ attorneyId: string; warnings: string[] } | null>(null); // for the firm it was raised on
  const [alsoReason, setAlsoReason] = useState("");
  const [needsReason, setNeedsReason] = useState(false);

  const load = useCallback(async () => {
    const [m, r] = await Promise.all([
      api<{ attorneys: Attorney[]; blocked?: { id: string; firm: string; why: string }[] }>(`/api/v1/leads/${lead.id}/matches`),
      api<{ referrals: StaffReferral[] }>(`/api/v1/leads/${lead.id}/referrals`),
    ]);
    setMatches(m.data.attorneys ?? []); setBlocked(m.data.blocked ?? []); setRefs(r.data.referrals ?? []);
    setAttorneyId((cur) => cur || (m.data.attorneys?.[0]?.id ?? ""));
  }, [lead.id]);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await

  const toggle = (f: ShareableField) => setFields((s) => (s.includes(f) ? s.filter((x) => x !== f) : [...s, f]));

  async function send(confirm = false) {
    setMsg("Sending…");
    const { status, data } = await api<{ error?: string; warnings?: string[] }>(`/api/v1/leads/${lead.id}/referrals`, { method: "POST", body: JSON.stringify({ attorneyId, fields, method, note, confirm, alsoReason: needsReason ? alsoReason : "" }) });
    if (data.error === "firm_unavailable") { setMsg(""); setWarn({ attorneyId, warnings: data.warnings ?? [] }); return; }
    setWarn(null);
    if (data.error === "live_with_another_firm") setNeedsReason(true);
    if (status === 201) { setOpen(false); setNote(""); setMsg(""); setNeedsReason(false); setAlsoReason(""); await load(); onChanged(); }
    else setMsg(({ referrals_off: "Sending to firms is turned off until the database step is finished.", attorney_not_licensed: "No checked bar license for this state. Record it on the firm's page first.", duplicate_case: "This person is already with a firm through another request. If it is someone else, an admin can separate them under Same person.", already_referred: "This firm already has this lead.", live_with_another_firm: "Another firm already holds this lead. An admin can send it to this firm too, with a reason.", reason_has_contact: "Leave contact details out of the reason.", forbidden: "Only an admin can send a lead to a second firm.", do_not_contact: "This person asked us to stop contacting them (DNC).", consent_required: "No stored consent for this lead.", possible_spam: REFER_BLOCK_TEXT.possible_spam, already_represented: "This person already has a lawyer.", not_qualified: REFER_BLOCK_TEXT.not_qualified, ai_review_required: "Review the AI suggestion on this lead first.", attorney_inactive: "That firm's account is off.", attorney_paused: "That firm is paused and is not receiving leads.", terms_not_accepted: "That firm has not accepted its current terms.", attorney_not_a_match: "That attorney does not cover this lead." } as Record<string, string>)[data.error ?? ""] ?? "Could not record the referral.");
  }
  async function outcome(id: string, value: string) {
    const r = await api(`/api/v1/referrals/${id}`, { method: "PATCH", body: JSON.stringify({ outcome: value }) });
    if (r.status === 409) window.alert("That referral is closed. Send the lead again instead.");
    await load();
  }

  return (
    <section>
      <Card size="sm"><CardContent>
      <h2 className="font-semibold">Attorney clients</h2>
      <p className="mt-1 text-xs text-slate-500">We connect and refer; we are not a law firm.</p>
      <h3 className="mt-2 text-sm font-medium">Matches for {lead.state || "?"} · {lead.language.toUpperCase()}</h3>
      {matches.length === 0 && <p className="text-sm text-slate-500">{blocked.length ? "No firm can be sent this lead right now." : "No active attorney covers this lead yet."}</p>}
      <ul className="my-1 flex flex-col gap-1">{matches.map((a) => <li key={a.id} className="rounded-lg bg-slate-50 p-2 text-sm"><b>{a.firm}</b> <StateBadges states={a.states} /> <ReceivingBadge on /></li>)}</ul>
      {blocked.length > 0 && <ul aria-label="Firms that cannot be sent this lead" className="my-1 flex flex-col gap-1">{blocked.map((b) => <li key={b.id} className="rounded-lg border border-dashed p-2 text-sm text-muted-foreground">{b.firm}: {b.why}</li>)}</ul>}

      {lead.represented === "yes" ? (
        <p role="note" className="mt-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">This person says they already have a lawyer, so they cannot be sent to an attorney client.</p>
      ) : referBlock(lead) === "not_qualified" || referBlock(lead) === "possible_spam" ? (
        <p role="note" className="mt-2 text-sm text-slate-600">{REFER_BLOCK_TEXT[referBlock(lead)!]}</p>
      ) : matches.length === 0 ? (
        <p role="note" className="mt-2 text-sm text-slate-600">No active attorney client covers this lead&apos;s state, language and accident type, so it cannot be sent yet.</p>
      ) : !open ? (
        <Button onClick={() => { setOpen(true); setAttorneyId(matches[0]?.id ?? ""); }} className="mt-2 min-h-11 self-start px-4">Send to attorney…</Button>
      ) : (
        <div className="mt-2 flex flex-col gap-3 rounded-lg border border-slate-200 p-2">
          <Label className="flex flex-col items-stretch gap-1 font-normal"><span className="text-muted-foreground">Attorney</span>
            <NativeSelect value={attorneyId} onChange={(e) => setAttorneyId(e.target.value)} className="w-full [&>select]:min-h-11 [&>select]:text-base">
              {matches.map((a) => <NativeSelectOption key={a.id} value={a.id}>{a.firm}</NativeSelectOption>)}
            </NativeSelect></Label>
          <fieldset><legend className="text-sm text-slate-500">What to share</legend>
            {SHAREABLE_FIELDS.map((f) => (
              <label key={f} className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5" checked={fields.includes(f)} onChange={() => toggle(f)} />{LABEL[f]}</label>
            ))}</fieldset>
          <Label className="flex flex-col items-stretch gap-1 font-normal"><span className="text-muted-foreground">How it is sent</span>
            <NativeSelect value={method} onChange={(e) => setMethod(e.target.value)} className="w-full [&>select]:min-h-11 [&>select]:text-base">{REFERRAL_METHODS.map((m) => <NativeSelectOption key={m}>{m}</NativeSelectOption>)}</NativeSelect></Label>
          <Label className="flex flex-col items-stretch gap-1 font-normal"><span className="text-muted-foreground">Note (optional)</span><Input value={note} onChange={(e) => setNote(e.target.value)} className="min-h-11 text-base" /></Label>
          <p className="text-xs text-slate-500">This records exactly the {fields.length} selected fields as shared now. It does not send anything by itself.</p>
          <p className="text-xs text-slate-500">Business hours and lead caps only hold back automatic assignment, not what you send here.</p>
          {warn && warn.attorneyId === attorneyId && (
            <div role="alert" className="rounded-lg bg-amber-100 p-2 text-sm text-amber-900">
              <p className="font-medium">This firm would not get a lead automatically right now: {warn.warnings.join(", ")}.</p>
              <Button variant="outline" className="mt-2 min-h-11 bg-white" onClick={() => void send(true)}>Send anyway</Button>
            </div>
          )}
          {needsReason && <Label className="flex flex-col items-stretch gap-1 font-normal"><span className="text-muted-foreground">Why send to another firm too? (recorded)</span><select value={alsoReason} onChange={(e) => setAlsoReason(e.target.value)} className="min-h-11 rounded-lg border border-slate-300 bg-white px-2 text-base"><option value="" disabled>Choose a reason</option>{Object.entries(ALSO_REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Label>}
          {msg && <p role="status" className="text-sm">{msg}</p>}
          <div className="flex gap-2"><Button disabled={!attorneyId || fields.length === 0 || (needsReason && !alsoReason)} onClick={() => void send()} className="min-h-11 px-4">{needsReason ? "Send to another firm too" : "Record referral"}</Button><Button variant="outline" onClick={() => { setOpen(false); onCancel?.(); }} className="min-h-11">Cancel</Button></div>
        </div>
      )}

      <h3 className="mt-3 text-sm font-medium">Referral history</h3>
      {refs.length === 0 && <p className="text-sm text-slate-500">None yet.</p>}
      <ul className="flex flex-col gap-2">{refs.map((r) => (
        <li key={r.id} className="rounded-lg bg-slate-50 p-2 text-sm">
          <div className="flex justify-between gap-2"><b>{r.firm}</b><span className="text-xs text-slate-500">{new Date(r.sentAt).toLocaleString()}</span></div>
          <div className="text-xs text-slate-500">via {r.method} · shared: {r.sharedFields.join(", ")}</div>
          {r.acknowledgedAt && <div className="text-xs text-slate-500">Acknowledged {new Date(r.acknowledgedAt).toLocaleString()}{r.confirmedBy ? ` (by ${r.confirmedBy}, recorded by staff)` : " in the portal"}</div>}
          {r.billing && <div className="text-xs text-slate-500">Billing: {BILLING[r.billing]}</div>}
          {r.thread && <StaffThread leadId={lead.id} referral={r} />}
          {r.canConfirm && <ConfirmByStaff leadId={lead.id} referral={r} onDone={async () => { await load(); onChanged(); }} />}
          <NativeSelect aria-label={`Outcome for ${r.firm}`} value={r.outcome} onChange={(e) => outcome(r.id, e.target.value)} className="mt-1 w-full [&>select]:min-h-11 [&>select]:text-base">
            {REFERRAL_OUTCOMES.filter((o) => o === r.outcome || !SYSTEM_OUTCOMES.includes(o)).map((o) => <NativeSelectOption key={o} value={o}>{o.replace("_", " ")}</NativeSelectOption>)}</NativeSelect>
        </li>))}</ul>
    </CardContent></Card>
    </section>
  );
}
