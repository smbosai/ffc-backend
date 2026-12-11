"use client";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PRACTICES, STATES } from "@/lib/practices";
import { practiceApi } from "./client";

type Status = { profileAt: string; request: { requestedAt: string } | null; approvedAt: string; changesNote: string; twoFactorAt: string; termsSent: boolean; termsAccepted: boolean; done: boolean; profileChange: { requestedAt: string } | null };
type Profile = { firm: string; contactName: string; phone: string; email: string };
const check = "flex min-h-11 items-center gap-2 text-sm";
const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
const Step = ({ n, title, done, waiting, children }: { n: number; title: string; done: boolean; waiting?: string; children?: React.ReactNode }) => (
  <section className="flex flex-col gap-2 border-t pt-2 first:border-t-0">
    <h3 className="flex items-center gap-2 font-medium">{n}. {title}{done ? <Badge variant="secondary">Done</Badge> : waiting ? <Badge className="bg-amber-100 text-amber-900">{waiting}</Badge> : null}</h3>
    {children}
  </section>
);

/** The owner's sign-up checklist. It disappears once everything is done. */
export function Onboarding({ onChanged }: { onChanged: () => Promise<void> }) {
  const [o, setO] = useState<Status | null>(null);
  const [profile, setProfile] = useState<Profile>({ firm: "", contactName: "", phone: "", email: "" });
  const [cover, setCover] = useState({ states: [] as string[], accidentTypes: [] as string[], allAccidentTypes: false, languages: [] as string[] });
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const r = await practiceApi<{ onboarding: Status | null; profile?: Profile }>("/onboarding");
    if (r.status !== 200) return;
    setO(r.data.onboarding);
    if (r.data.profile) setProfile((p) => (p.firm ? p : r.data.profile!));
  }, []);
  useEffect(() => {
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
    const t = setInterval(() => void load(), 20_000);
    return () => clearInterval(t);
  }, [load]);
  if (!o) return null;

  async function step(body: object) {
    const r = await practiceApi("/onboarding", { method: "POST", body: JSON.stringify(body) });
    setMsg(r.status === 200 ? "" : (r.data as { error?: string }).error === "email_taken" ? "That email belongs to another account." : "Check the fields and try again.");
    await load(); await onChanged();
  }
  const profileForm = (button: string) => (
          <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void step({ step: "profile", ...profile }); }}>
            {([["firm", "Firm name", "text"], ["contactName", "Contact name", "text"], ["phone", "Office phone", "tel"], ["email", "Office email", "email"]] as const).map(([k, label, type]) => (
              <Input key={k} aria-label={label} placeholder={label} type={type} required value={profile[k]} onChange={(e) => setProfile({ ...profile, [k]: e.target.value })} className="min-h-11 text-base" />))}
            <Button type="submit" className="min-h-11 self-start px-4">{button}</Button>
          </form>
  );
  // Signed up: only the profile stays here. A change to it waits for FaultFreeClaims.
  if (o.done) return (
    <details className="mb-3 text-sm">
      <summary className="flex min-h-11 cursor-pointer items-center">Firm profile{o.profileChange ? " (change waiting for FaultFreeClaims)" : ""}</summary>
      <p className="mb-2 text-muted-foreground">Your current details stay in use until we approve a change.</p>
      {profileForm("Ask for this change")}
      {msg && <p role="status" className="text-red-700">{msg}</p>}
    </details>
  );
  const ready = cover.states.length && cover.languages.length && (cover.allAccidentTypes || cover.accidentTypes.length);

  return (
    <Card size="sm" className="mb-3"><CardContent className="flex flex-col gap-3">
      <h2 className="font-semibold">Set up your firm</h2>
      <p className="text-sm text-muted-foreground">You start receiving leads once FaultFreeClaims approves your coverage and you accept your terms.</p>
      <Step n={1} title="Firm profile" done={Boolean(o.profileAt)}>
        {!o.profileAt && profileForm("Save profile")}
      </Step>
      <Step n={2} title="Coverage" done={Boolean(o.approvedAt)} waiting={o.request && !o.approvedAt ? "Waiting for FaultFreeClaims" : undefined}>
        {o.changesNote && <p role="alert" className="rounded-lg bg-amber-100 p-2 text-sm text-amber-900">Please change your request: {o.changesNote}</p>}
        {!o.request && !o.approvedAt && (
          <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void step({ step: "coverage", ...cover }); }}>
            <fieldset><legend className="text-sm text-muted-foreground">States where your firm takes cases</legend><div className="flex flex-wrap gap-x-4">{STATES.map((s) => <label key={s} className={check}><input type="checkbox" className="h-5 w-5" checked={cover.states.includes(s)} onChange={() => setCover({ ...cover, states: toggle(cover.states, s) })} />{s}</label>)}</div></fieldset>
            <fieldset><legend className="text-sm text-muted-foreground">Accident types</legend>
              <label className={`${check} font-semibold`}><input type="checkbox" className="h-5 w-5" checked={cover.allAccidentTypes} onChange={() => setCover({ ...cover, allAccidentTypes: !cover.allAccidentTypes, accidentTypes: [] })} />All types</label>
              {!cover.allAccidentTypes && <div className="grid sm:grid-cols-2">{PRACTICES.map((p) => <label key={p.slug} className={check}><input type="checkbox" className="h-5 w-5" checked={cover.accidentTypes.includes(p.slug)} onChange={() => setCover({ ...cover, accidentTypes: toggle(cover.accidentTypes, p.slug) })} />{p.name}</label>)}</div>}
            </fieldset>
            <fieldset><legend className="text-sm text-muted-foreground">Languages</legend><div className="flex gap-4">{(["en", "es"] as const).map((l) => <label key={l} className={check}><input type="checkbox" className="h-5 w-5" checked={cover.languages.includes(l)} onChange={() => setCover({ ...cover, languages: toggle(cover.languages, l) })} />{l === "en" ? "English" : "Spanish"}</label>)}</div></fieldset>
            <Button type="submit" className="min-h-11 self-start px-4" disabled={!ready}>Ask for this coverage</Button>
          </form>
        )}
      </Step>
      <Step n={3} title="Terms" done={o.termsAccepted} waiting={!o.termsSent ? "Waiting for FaultFreeClaims" : undefined}>
        {o.termsSent && !o.termsAccepted && <p className="text-sm">Read and accept them under Billing, below.</p>}
      </Step>
      <Step n={4} title="Two-step sign-in" done={Boolean(o.twoFactorAt)}>
        {!o.twoFactorAt && <><p className="text-sm text-muted-foreground">Not available yet. It will be required before your firm receives real leads.</p><Button variant="outline" className="min-h-11 self-start" onClick={() => void step({ step: "2fa" })}>I understand</Button></>}
      </Step>
      <Step n={5} title="Invite your team (optional)" done={false}><p className="text-sm text-muted-foreground">Use the Team tab below, any time.</p></Step>
      {msg && <p role="status" className="text-sm text-red-700">{msg}</p>}
    </CardContent></Card>
  );
}
