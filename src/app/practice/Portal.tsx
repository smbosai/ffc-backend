"use client";
import { DECLINE_AFTER_ACK } from "@/lib/messaging/update-rules";
import { InviteResult, type Mail } from "@/components/MailNote";
import { useCallback, useEffect, useState, useRef } from "react";
import { Phone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OTHER_PARTY_LABEL, WHEN_LABEL, type AccidentWhen, type OtherPartyType } from "@/lib/types";
import { StateBadges } from "@/components/CoverageCard";
import { PRACTICES } from "@/lib/practices";
import { ScheduleCard } from "@/components/ScheduleCard";
import type { Schedule } from "@/lib/routing/schedule";
import { ReceivingBadge, ReceivingSwitch } from "@/components/ReceivingSwitch";
import { SEND_ERRORS, Thread, type ThreadMessage } from "@/components/Thread";
import { AlertSettings } from "./AlertSettings";
import { Billing } from "./Billing";
import { Onboarding } from "./Onboarding";
import { PRACTICE_KEY, practiceApi } from "./client";
import { Devices } from "./Devices";
import { DbSignIn } from "./DbSignIn";
import { Enrol, Verify } from "./TwoStep";

type Row = { id: string; ref: string; final: boolean; unread: number; billing: string | null; assignedAt: string; acknowledgeBy: string | null; acknowledgedAt: string | null; outcome: string; summary: Record<string, string> };
type Detail = Row & { contact: Record<string, string> | null; notes: { body: string; at: string; by: string }[]; messages: ThreadMessage[] };
const BILLING: Record<string, string> = { accrued: "Fee charged", disputed: "Fee disputed", pending_outcome: "Pending outcome", not_billable: "Not billable" };
type Member = { id: string; email: string; name: string; role: string; active: boolean };
type Me = { role: "owner" | "staff"; firm: string; name: string; receiving: boolean; pausedBy: "" | "ffc" | "firm"; resumeOn: string; coverage: { states: string[]; accidentTypes: string[]; languages: string[] }; termsNeeded: boolean; termsDue: { version: number; effectiveOn: string } | null; referrals: Row[] };
const control = "min-h-11 text-base";
const LINK_KEY = "ffc-alert-link";
const yes = (v: string) => (v === "yes" ? "yes" : v === "no" ? "no" : v === "notyet" ? "not yet" : "unknown");

export default function Portal({ samplePassword, devKey, database = false }: { samplePassword: string; devKey: string; database?: boolean }) {
  const [me, setMe] = useState<Me | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [focus, setFocus] = useState("");
  const [linkMsg, setLinkMsg] = useState("");

  // A link from an alert (/practice#o=…): keep it aside through sign-in, then ask which referral to show.
  useEffect(() => {
    const t = /^#o=([\w.-]+)$/.exec(location.hash)?.[1];
    if (t) { sessionStorage.setItem(LINK_KEY, t); history.replaceState(null, "", location.pathname); }
  }, []);
  const signedIn = Boolean(me) && !database; // alert links are not built with a database yet
  useEffect(() => {
    const token = signedIn ? sessionStorage.getItem(LINK_KEY) : null;
    if (!token) return;
    sessionStorage.removeItem(LINK_KEY);
    void practiceApi<{ referralId?: string }>("/open", { method: "POST", body: JSON.stringify({ token }) }).then((r) => {
      if (r.data.referralId) setFocus(r.data.referralId);
      else setLinkMsg("That link has expired or was already used. Your leads are below.");
    });
  }, [signedIn]);
  useEffect(() => { if (focus) document.getElementById(`ref-${focus}`)?.scrollIntoView({ block: "center" }); }, [focus]);

  const fullSession = useRef(false);
  const load = useCallback(async () => {
    const { status, data } = await practiceApi<Me>("/referrals");
    fullSession.current = status === 200;
    if (status !== 200) { localStorage.removeItem(PRACTICE_KEY); setMe(null); setSignedOut(true); return; }
    setMe(data); setSignedOut(false); setNow(Date.now());
  }, []);
  useEffect(() => {
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
    const t = setInterval(() => { if (fullSession.current && localStorage.getItem(PRACTICE_KEY)) void load(); }, 20_000);
    return () => clearInterval(t);
  }, [load]);

  const signOut = () => {
    // With a database the session also ends on the server.
    if (database) void fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${localStorage.getItem(PRACTICE_KEY) ?? ""}` }, body: "{}" });
    localStorage.removeItem(PRACTICE_KEY); setMe(null); setSignedOut(true);
  };

  if (signedOut) return database ? <DbSignIn onDone={load} /> : <SignIn samplePassword={samplePassword} devKey={devKey} onDone={load} />;
  if (!me) return <main className="p-6 text-sm text-muted-foreground">Loading…</main>;
  const waiting = me.referrals.filter((r) => !r.acknowledgedAt).length;
  const unread = me.referrals.reduce((n, r) => n + r.unread, 0);

  return (
    <div className="flex flex-1 flex-col">
      <header className="pt-safe sticky top-0 z-10 border-b bg-background">
        <div className="mx-auto flex min-h-14 w-full max-w-3xl items-center gap-2 px-3">
          <div className="mr-auto min-w-0"><h1 className="truncate font-semibold">{me.firm}</h1><p className="text-xs text-muted-foreground">{me.name} · {me.role === "owner" ? "Owner" : "Intake"}</p></div>
          <Button variant="outline" className="h-9" onClick={signOut}>Sign out</Button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl p-3 pb-16">
        <div className="mb-3 flex flex-wrap items-center gap-x-3 text-sm">
          {me.coverage.states.length === 0 ? <Badge className="bg-amber-100 text-amber-900">Setting up</Badge> : <>
          {me.termsNeeded && me.receiving ? <Badge className="bg-amber-100 text-amber-900">Waiting for terms</Badge> : <ReceivingBadge on={me.receiving} />}
          {me.role === "owner" && <ReceivingSwitch on={me.receiving} firm={me.firm} locked={me.pausedBy === "ffc"} onChange={async (b) => { await practiceApi("/receiving", { method: "POST", body: JSON.stringify(b) }); await load(); }} />}
          {!me.receiving && <span className="text-muted-foreground">{me.pausedBy === "ffc" ? "Paused by FaultFreeClaims. Contact us to change it." : "Paused by your firm."}{me.resumeOn ? ` Resumes ${me.resumeOn}.` : ""}</span>}
          </>}
        </div>
        {me.coverage.states.length === 0 ? <p className="mb-3 text-sm text-muted-foreground">No coverage has been approved for your firm yet.</p> : <p className="mb-3 text-sm text-muted-foreground">You receive leads from <StateBadges states={me.coverage.states} /> · {me.coverage.accidentTypes.length ? me.coverage.accidentTypes.map((t) => PRACTICES.find((p) => p.slug === t)?.name ?? t).join(", ") : "all accident types"} · {me.coverage.languages.map((l) => (l === "es" ? "Spanish" : "English")).join(" and ")}. To change this, contact FaultFreeClaims.</p>}
        {me.termsNeeded && me.coverage.states.length > 0 && <p role="alert" className="mb-3 rounded-lg bg-amber-100 p-2 text-sm text-amber-900">You will not receive new leads until {me.role === "owner" ? "you accept your terms from FaultFreeClaims, under Billing." : "an owner accepts your firm's current terms."}</p>}
        {me.termsDue && <p role="alert" className="mb-3 rounded-lg bg-amber-100 p-2 text-sm text-amber-900">Accept terms version {me.termsDue.version} before {me.termsDue.effectiveOn}, under Billing, or your firm stops receiving new leads that day.</p>}
        {me.role === "owner" && !database && <Onboarding onChanged={load} />}
        {linkMsg && <p role="status" className="mb-3 text-sm">{linkMsg}</p>}
        <Tabs defaultValue="leads">
          <TabsList className="max-w-full justify-start overflow-x-auto"><TabsTrigger value="leads" aria-label={waiting ? `Leads, ${waiting} waiting` : "Leads"}>Leads{waiting ? ` (${waiting})` : ""}{unread ? <Badge className="bg-red-600 text-white" aria-label={`${unread} new messages`}>{unread}</Badge> : null}</TabsTrigger>{me.role === "owner" && <TabsTrigger value="billing">Billing</TabsTrigger>}{me.role === "owner" && !database && <TabsTrigger value="hours">Hours</TabsTrigger>}{me.role === "owner" && <TabsTrigger value="team">Team</TabsTrigger>}{!database && <TabsTrigger value="alerts">Alerts</TabsTrigger>}<TabsTrigger value="devices">Devices</TabsTrigger></TabsList>
          <TabsContent value="devices"><Devices database={database} /></TabsContent>
          <TabsContent value="leads">
            {me.referrals.length === 0 && <p className="p-2 text-sm text-muted-foreground">No leads have been referred to your firm yet.</p>}
            <ul className="flex flex-col gap-3">{me.referrals.map((r) => <li key={r.id} id={`ref-${r.id}`} className={focus === r.id ? "rounded-xl ring-2 ring-primary" : ""}><LeadRow row={r} database={database} owner={me.role === "owner"} now={now} reload={load} /></li>)}</ul>
          </TabsContent>
          {!database && <TabsContent value="alerts"><AlertSettings /></TabsContent>}
          {me.role === "owner" && <TabsContent value="billing"><Billing onAccepted={load} termsOnly={database} /></TabsContent>}
          {me.role === "owner" && !database && <TabsContent value="hours"><Hours /></TabsContent>}
          {me.role === "owner" && <TabsContent value="team"><Team database={database} /></TabsContent>}
        </Tabs>
      </main>
    </div>
  );
}

function LeadRow({ row, database, owner, now, reload }: { row: Row; database: boolean; owner: boolean; now: number; reload: () => Promise<void> }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  const s = row.summary;
  const left = row.acknowledgeBy ? Math.ceil((Date.parse(row.acknowledgeBy) - now) / 60000) : null;

  const open = async () => { const r = await practiceApi<{ referral: Detail }>(`/referrals/${row.id}`); if (r.status === 200) setDetail(r.data.referral); };
  async function act(body: Record<string, string>) {
    const r = await practiceApi<{ error?: string }>(`/referrals/${row.id}`, { method: "POST", body: JSON.stringify(body) });
    setMsg(r.status === 200 ? "" : r.data.error === "window_closed" ? "The time to accept this lead has passed." : UPDATE_ERRORS[r.data.error ?? ""] ?? "That did not work.");
    if (r.status === 200 && body.action !== "decline") await open();
    await reload();
  }

  return (
    <Card size="sm"><CardContent className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-medium">{s.accidentType || "Accident"} · {[s.city, s.state].filter(Boolean).join(", ")}</span>
        {row.unread > 0 && <Badge className="bg-red-600 text-white">{row.unread} new</Badge>}{row.acknowledgedAt ? <Badge variant="secondary">Acknowledged</Badge> : left !== null && <Badge className={`font-mono ${left <= 5 ? "bg-red-100 text-red-900" : "bg-amber-100 text-amber-900"}`}>{left > 0 ? `${left} min left` : "Time is up"}</Badge>}
      </div>
      <p className="text-muted-foreground">Accident: {s.accidentDate || WHEN_LABEL[s.accidentWhen as AccidentWhen] || "date unknown"} · {s.accidentType?.match(/wrongful|muerte/i) ? "Family member passed away" : "Injured"}: {yes(s.injured)} · Treated: {yes(s.treatment)} · {(s.language || "en").toUpperCase()} · <span className="font-mono">{row.ref}</span>{row.billing ? ` · ${BILLING[row.billing]}` : ""}</p>
      {!row.acknowledgedAt ? (
        <>
          <p className="text-xs text-muted-foreground">Name and contact details appear after you acknowledge.</p>
          <div className="flex gap-2">
            <Button className="min-h-11 px-4" onClick={() => void act({ action: "acknowledge" })}>Acknowledge</Button>
            {owner && <Button variant="outline" className="min-h-11" onClick={() => void act({ action: "decline" })}>Decline</Button>}
          </div>
        </>
      ) : !detail?.contact ? (
        <Button variant="outline" className="min-h-11 self-start" onClick={() => void open().then(reload)}>Open: contact and messages{row.unread ? ` (${row.unread} new)` : ""}</Button>
      ) : (
        <div className="flex flex-col gap-2 border-t pt-2">
          <p className="text-base font-medium">{detail.contact.name}</p>
          <p className="font-mono">{detail.contact.phone}{detail.contact.email ? ` · ${detail.contact.email}` : ""}</p>
          {detail.contact.otherPartyType && <p className="text-muted-foreground">Other party: {OTHER_PARTY_LABEL[detail.contact.otherPartyType as OtherPartyType]}{detail.contact.otherPartyCompany ? ` (${detail.contact.otherPartyCompany})` : ""}</p>}
          <Button asChild variant="outline" className="min-h-11 self-start"><a href={`tel:${(detail.contact.phone ?? "").replace(/[^\d+]/g, "")}`}><Phone />Call</a></Button>
          <UpdateForm final={row.final} outcome={detail.outcome} onSave={(body) => act({ action: "outcome", ...body })} />
          <h3 className="font-semibold">Messages with FaultFreeClaims</h3>
          <Thread messages={detail.messages} mine="firm" onSend={async (body) => {
            const r = await practiceApi<{ error?: string }>(`/referrals/${row.id}`, { method: "POST", body: JSON.stringify({ action: "message", body }) });
            if (r.status !== 200) return SEND_ERRORS[r.data.error ?? ""] ?? "Could not send.";
            await open();
            return "";
          }} />
          <h3 className="font-semibold">Your firm&apos;s private notes</h3>
          <ul className="flex flex-col gap-1">{detail.notes.map((n) => <li key={n.at} className="rounded-lg bg-muted p-2">{n.body}<div className="text-xs text-muted-foreground">{n.by} · {new Date(n.at).toLocaleString()}</div></li>)}</ul>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (note.trim()) void act({ action: "note", note }).then(() => setNote("")); }}>
            <Input aria-label="Firm note" placeholder="Note for your firm" value={note} onChange={(e) => setNote(e.target.value)} className={control} />
            <Button type="submit" variant="outline" className="min-h-11">Add</Button>
          </form>
        </div>
      )}
      {msg && <p role="status" className="text-sm text-red-700">{msg}</p>}
    </CardContent></Card>
  );
}

const UPDATE_ERRORS: Record<string, string> = { already_acknowledged: DECLINE_AFTER_ACK, bad_date: "Enter a date between the referral and today.", bad_reason: "Choose a reason.", already_signed: "This lead is already marked signed. Message us.", final: "This lead already has a final answer." };

function UpdateForm({ final, outcome, onSave }: { final: boolean; outcome: string; onSave: (body: Record<string, string>) => Promise<void> }) {
  const [kind, setKind] = useState("");
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  if (final) return <p className="text-sm">{outcome === "signed" ? "Marked signed." : "Marked not signed."} To change it, send us a message.</p>;
  const needsDate = kind === "contacted" || kind === "signed";
  return (
    <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void onSave({ outcome: kind, date: needsDate ? date : "", reason }).then(() => setKind("")); }}>
      <Label className="flex flex-col items-start gap-1 font-normal">Where does this stand?
        <NativeSelect value={kind} onChange={(e) => setKind(e.target.value)} className="w-full [&>select]:min-h-11">
          <NativeSelectOption value="">Choose an update…</NativeSelectOption>
          {Object.entries({ contacted: "Contacted client", consultation: "Consultation set", signed: "Signed / retained", not_signed: "Not signed", unreachable: "Unable to reach" }).map(([v, t]) => <NativeSelectOption key={v} value={v}>{t}</NativeSelectOption>)}
        </NativeSelect></Label>
      {needsDate && <Label className="flex flex-col items-start gap-1 font-normal">Date<Input type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={control} /></Label>}
      {kind === "not_signed" && <NativeSelect aria-label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} className="w-full [&>select]:min-h-11">
        <NativeSelectOption value="">Reason…</NativeSelectOption>
        {Object.entries({ no_case: "No viable case", client_declined: "The person chose not to hire us", other_lawyer: "The person went to another lawyer", conflict: "Conflict of interest", other: "Other" }).map(([v, t]) => <NativeSelectOption key={v} value={v}>{t}</NativeSelectOption>)}
      </NativeSelect>}
      {kind && <Button type="submit" className="min-h-11 self-start px-4">Save update</Button>}
    </form>
  );
}

const TEAM_ERRORS: Record<string, string> = {
  email_taken: "That email already has an account.",
  mail_unavailable: "We could not send the email, so nothing was changed. Ask FaultFreeClaims.",
  unverified: "Their email address is not confirmed. Ask FaultFreeClaims to reset it.",
  rate_limited: "Too many tries. Wait an hour.",
};

function Team({ database }: { database: boolean }) {
  const [list, setList] = useState<Member[]>([]);
  const [f, setF] = useState({ email: "", name: "", role: "staff" });
  const [link, setLink] = useState<{ mail: Mail; token?: string } | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => { const r = await practiceApi<{ members: Member[] }>("/members"); if (r.status === 200) setList(r.data.members); }, []);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount

  async function send(e: React.FormEvent) {
    e.preventDefault(); setLink(null); setMsg("");
    const r = await practiceApi<{ mail?: Mail; token?: string; error?: string }>("/members", { method: "POST", body: JSON.stringify(f) });
    if (r.status === 201) { setLink({ mail: r.data.mail!, token: r.data.token }); setF({ email: "", name: "", role: "staff" }); }
    else setMsg(TEAM_ERRORS[r.data.error ?? ""] ?? "Check the name and email.");
  }
  async function toggle(m: Member) {
    const r = await practiceApi<{ error?: string }>(`/members/${m.id}`, { method: "PATCH", body: JSON.stringify({ active: !m.active }) });
    setMsg(r.data.error === "last_owner" ? "A firm needs at least one active owner." : "");
    await load();
  }

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">{list.map((m) => (
        <li key={m.id} className="flex items-center gap-2 rounded-xl p-3 text-sm ring-1 ring-foreground/10">
          <div className="mr-auto min-w-0"><p className="truncate font-medium">{m.name} {!m.active && <Badge variant="secondary">Deactivated</Badge>}</p><p className="truncate text-muted-foreground">{m.email} · {m.role === "owner" ? "Owner" : "Intake"}</p></div>
          {database && m.role === "staff" && m.active && <Button variant="outline" className="min-h-11" onClick={async () => {
            if (!confirm(`Email ${m.name} a link to choose a new password? They are signed out now.`)) return;
            const r = await practiceApi<{ error?: string }>(`/members/${m.id}/reset-password`, { method: "POST" });
            setMsg(r.status === 200 ? `Reset link emailed to ${m.email}. It works once, for 1 hour.` : TEAM_ERRORS[r.data.error ?? ""] ?? "That did not work.");
          }}>Reset password</Button>}
          <Button variant="outline" className="min-h-11" onClick={() => void toggle(m)}>{m.active ? "Deactivate" : "Reactivate"}</Button>
        </li>))}</ul>
      <Card size="sm"><CardContent>
        <form onSubmit={send} className="flex flex-col gap-2">
          <h2 className="font-semibold">Invite a team member</h2>
          <Input aria-label="Name" placeholder="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={control} />
          <Input aria-label="Email" placeholder="Email" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} className={control} />
          <NativeSelect aria-label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} className="w-full [&>select]:min-h-11">
            <NativeSelectOption value="staff">Intake</NativeSelectOption><NativeSelectOption value="owner">Owner</NativeSelectOption>
          </NativeSelect>
          <Button type="submit" className="min-h-11 self-start px-4">Create invite</Button>
          {link && <InviteResult {...link} />}
        </form>
        {msg && <p role="status" className="mt-2 text-sm">{msg}</p>}
      </CardContent></Card>
    </div>
  );
}

function SignIn({ samplePassword, devKey, onDone }: { samplePassword: string; devKey: string; onDone: () => Promise<void> }) {
  const [email, setEmail] = useState("owner1@example.com");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [step, setStep] = useState<{ challenge: string } | "enrol" | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    const r = await practiceApi<{ token?: string; challenge?: string; enrol?: boolean }>("/login", { method: "POST", body: JSON.stringify({ email, password }) });
    if (r.status !== 200 || (!r.data.token && !r.data.challenge)) { setErr(r.status === 429 ? "Too many attempts. Wait a few minutes." : "Wrong email or password."); return; }
    setPassword("");
    if (r.data.challenge) { setStep({ challenge: r.data.challenge }); return; }
    localStorage.setItem(PRACTICE_KEY, r.data.token!);
    if (r.data.enrol) setStep("enrol"); else await onDone();
  }
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-3 px-6">
      <h1 className="text-2xl font-bold">Firm portal</h1>
      {step === "enrol" ? <Enrol onDone={onDone} /> : step ? <Verify challenge={step.challenge} onDone={onDone} /> :
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Input aria-label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={control} />
        <Input aria-label="Password" type="password" autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} className={control} />
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
        <Button type="submit" className="min-h-11" disabled={!password}>Sign in</Button>
      </form>}
      <p className="rounded-lg border border-dashed p-2 text-xs text-muted-foreground">Fake sample accounts: owner1@example.com to owner5@example.com and intake1@ to intake5@, password <span className="font-mono">{samplePassword}</span>. Firms: 1 Florida, 2 Georgia, 3 North Carolina, 4 Louisiana (paused), 5 Tennessee (terms not accepted yet).{devKey ? <> Dev server only: these accounts are already set up with the key <span className="font-mono break-all">{devKey}</span>.</> : " Each asks you to set up two-step sign-in the first time."}</p>
    </main>
  );
}

/** Owner only: their own firm's hours and vacation. Caps are set by FFC. */
function Hours() {
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  useEffect(() => { void practiceApi<{ schedule?: Schedule }>("/schedule").then((r) => setSchedule(r.data.schedule ?? null)); }, []);
  return schedule && <ScheduleCard schedule={schedule} caps={false} onSave={async (next) => {
    const r = await practiceApi<{ error?: string }>("/schedule", { method: "POST", body: JSON.stringify(next) });
    return r.status === 200 ? null : r.data.error ?? "error";
  }} />;
}
