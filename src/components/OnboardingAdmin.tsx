"use client";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/client";

type Firm = { attorneyId: string; firm: string; approvedAt: string; termsSent: boolean; termsAccepted: boolean; changesNote: string; request: { states: string[]; accidentTypes: string[]; allAccidentTypes: boolean; languages: string[]; requestedAt: string } | null };

/** Admins: invite a new firm and approve the coverage it asks for. */
export function OnboardingAdmin({ onChanged }: { onChanged: () => Promise<void> }) {
  const [firms, setFirms] = useState<Firm[] | null>(null);
  const [f, setF] = useState({ firm: "", name: "", email: "" });
  const [link, setLink] = useState("");
  const [why, setWhy] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => { const r = await api<{ firms?: Firm[] }>("/api/v1/onboarding"); setFirms(r.status === 200 ? r.data.firms ?? [] : null); }, []);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount
  if (!firms) return null; // not an admin, or not on sample data

  async function invite(e: React.FormEvent) {
    e.preventDefault(); setMsg(""); setLink("");
    const r = await api<{ token?: string; error?: string }>("/api/v1/onboarding", { method: "POST", body: JSON.stringify(f) });
    if (r.status === 201) { setLink(`${location.origin}/practice/invite#${r.data.token}`); setF({ firm: "", name: "", email: "" }); await load(); await onChanged(); }
    else setMsg(r.data.error === "email_taken" ? "That email already has an account." : "Check the firm name, the person's name and the email.");
  }
  async function decide(x: Firm, approve: boolean) {
    const r = await api(`/api/v1/onboarding/${x.attorneyId}`, { method: "POST", body: JSON.stringify({ approve, note: why[x.attorneyId] ?? "", requestedAt: x.request!.requestedAt }) });
    setMsg(r.status === 200 ? "" : r.status === 409 ? "The firm changed its request. Look again." : "That did not work.");
    await load(); await onChanged();
  }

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
            <Input aria-label={`Note to ${x.firm}`} placeholder="What to change (only if sending back)" value={why[x.attorneyId] ?? ""} onChange={(e) => setWhy({ ...why, [x.attorneyId]: e.target.value })} className="min-h-11 text-base" />
            <div className="flex gap-2"><Button className="min-h-11 px-4" onClick={() => void decide(x, true)}>Approve coverage</Button><Button variant="outline" className="min-h-11" disabled={!why[x.attorneyId]?.trim()} onClick={() => void decide(x, false)}>Send back</Button></div>
          </>}
        </div>))}
      {msg && <p role="status" className="text-sm text-red-700">{msg}</p>}
    </CardContent></Card>
  );
}
