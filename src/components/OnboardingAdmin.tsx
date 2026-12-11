"use client";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/client";

type Profile = { firm: string; contactName: string; phone: string; email: string };
type Licence = { holder: string; number: string; verifiedOn: string; via: string };
type Firm = { unlicensed: string[]; current: Profile; profileChange: (Profile & { requestedAt: string }) | null; attorneyId: string; firm: string; approvedAt: string; termsSent: boolean; termsAccepted: boolean; changesNote: string; request: { states: string[]; accidentTypes: string[]; allAccidentTypes: boolean; languages: string[]; requestedAt: string } | null };

/** Admins: invite a new firm and approve the coverage it asks for. */
export function OnboardingAdmin({ onChanged }: { onChanged: () => Promise<void> }) {
  const [firms, setFirms] = useState<Firm[] | null>(null);
  const [f, setF] = useState({ firm: "", name: "", email: "" });
  const [link, setLink] = useState("");
  const [why, setWhy] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [lic, setLic] = useState<Record<string, Licence>>({});
  const load = useCallback(async () => { const r = await api<{ firms?: Firm[] }>("/api/v1/onboarding"); setFirms(r.status === 200 ? r.data.firms ?? [] : null); }, []);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount
  if (!firms) return null; // not an admin, or not on sample data

  async function invite(e: React.FormEvent) {
    e.preventDefault(); setMsg(""); setLink("");
    const r = await api<{ token?: string; error?: string }>("/api/v1/onboarding", { method: "POST", body: JSON.stringify(f) });
    if (r.status === 201) { setLink(`${location.origin}/practice/invite#${r.data.token}`); setF({ firm: "", name: "", email: "" }); await load(); await onChanged(); }
    else setMsg(r.data.error === "email_taken" ? "That email already has an account." : "Check the firm name, the person's name and the email.");
  }
  const key = (x: Firm, s: string) => `${x.attorneyId}:${s}`;
  const licence = (x: Firm, s: string) => ({ state: s, ...lic[key(x, s)] });
  async function post(x: Firm, body: object) {
    const r = await api<{ error?: string }>(`/api/v1/onboarding/${x.attorneyId}`, { method: "POST", body: JSON.stringify(body) });
    setMsg(r.status === 200 ? "" : r.status === 409 ? "The firm changed its request. Look again." : r.data.error === "invalid_licence" || r.data.error === "licence_required" ? "Fill in every licence: holder, number, the date checked (not in the future) and where you checked." : "That did not work.");
    await load(); await onChanged();
  }
  const decide = (x: Firm, approve: boolean) => post(x, { approve, note: why[x.attorneyId] ?? "", requestedAt: x.request!.requestedAt, licences: approve ? x.request!.states.map((s) => licence(x, s)) : [] });
  const licenceFields = (x: Firm, s: string) => (
    <fieldset key={s} className="flex flex-col gap-2"><legend className="text-sm text-muted-foreground">{s} bar licence</legend>
      {([["holder", "Attorney or firm it belongs to", "text"], ["number", "Licence (bar) number", "text"], ["verifiedOn", "Date you checked it", "date"], ["via", `Where you checked (${s} bar lookup)`, "text"]] as const).map(([k, label, type]) => (
        <Input key={k} type={type} aria-label={`${s}: ${label}`} placeholder={label} value={lic[key(x, s)]?.[k] ?? ""} onChange={(e) => setLic({ ...lic, [key(x, s)]: { ...(lic[key(x, s)] ?? { holder: "", number: "", verifiedOn: "", via: "" }), [k]: e.target.value } })} className="min-h-11 text-base" />))}
    </fieldset>
  );

  return (
    <Card size="sm"><CardContent className="flex flex-col gap-3">
      <h2 className="font-semibold">Invite a new firm to sign itself up</h2>
      <form onSubmit={invite} className="flex flex-col gap-2">
        {([["firm", "Firm name", "text"], ["name", "Owner's name", "text"], ["email", "Owner's email", "email"]] as const).map(([k, label, type]) => (
          <Input key={k} aria-label={label} placeholder={label} type={type} required value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} className="min-h-11 text-base" />))}
        <Button type="submit" className="min-h-11 self-start px-4">Create invite</Button>
      </form>
      {link && <div className="rounded-lg border border-dashed p-2"><p className="text-xs text-muted-foreground">Sample mode sends no email. Copy this one-time link now (valid 48 hours):</p><p className="font-mono text-xs break-all">{link}</p></div>}
      {firms.map((x) => (
        <div key={x.attorneyId} className="flex flex-col gap-2 border-t pt-2 text-sm">
          <p className="font-medium">{x.firm}</p>
          <p className="text-muted-foreground">{x.approvedAt ? "Coverage approved" : x.request ? "Asks for coverage" : x.changesNote ? "Sent back for changes" : "No coverage request yet"} · {x.termsAccepted ? "terms accepted" : x.termsSent ? "terms not accepted yet" : "send terms from the firm's page"}</p>
          {x.request && !x.approvedAt && <>
            <p>{x.request.states.join(", ")} · {x.request.allAccidentTypes ? "All types" : x.request.accidentTypes.join(", ")} · {x.request.languages.join("/").toUpperCase()}</p>
            {x.request.states.map((s) => licenceFields(x, s))}
            <Input aria-label={`Note to ${x.firm}`} placeholder="What to change (only if sending back)" value={why[x.attorneyId] ?? ""} onChange={(e) => setWhy({ ...why, [x.attorneyId]: e.target.value })} className="min-h-11 text-base" />
            <div className="flex gap-2"><Button className="min-h-11 px-4" onClick={() => void decide(x, true)}>Approve coverage</Button><Button variant="outline" className="min-h-11" disabled={!why[x.attorneyId]?.trim()} onClick={() => void decide(x, false)}>Send back</Button></div>
          </>}
          {x.approvedAt && x.unlicensed.map((s) => <div key={s} className="flex flex-col gap-2"><p role="alert">No leads from {s} until its licence is recorded.</p>{licenceFields(x, s)}<Button variant="outline" className="min-h-11 self-start" onClick={() => void post(x, { licence: licence(x, s) })}>Save {s} licence</Button></div>)}
          {x.profileChange && <div className="flex flex-col gap-2">
            <p>Profile change: {(["firm", "contactName", "phone", "email"] as const).filter((k) => x.profileChange![k] !== x.current[k]).map((k) => `${x.current[k] || "(empty)"} → ${x.profileChange![k] || "(empty)"}`).join("; ") || "no difference"}</p>
            <div className="flex gap-2">{[true, false].map((approve) => <Button key={String(approve)} variant={approve ? "default" : "outline"} className="min-h-11 px-4" onClick={() => void post(x, { profile: true, approve, requestedAt: x.profileChange!.requestedAt })}>{approve ? "Approve change" : "Refuse"}</Button>)}</div>
          </div>}
        </div>))}
      {msg && <p role="status" className="text-sm text-red-700">{msg}</p>}
    </CardContent></Card>
  );
}
