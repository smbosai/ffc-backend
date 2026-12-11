"use client";
import { mailWhy, twoStepNote, type Mail } from "@/components/MailNote";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { api } from "@/lib/client";

type Member = { id: string; name: string; email: string; role: string; active: boolean; twoFactor: boolean };

/** Admin: who signs in for this firm, and the reset for someone who lost their phone and backup codes. */
export function FirmSignIns({ firmId }: { firmId: string }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [canInvite, setCanInvite] = useState(false);
  const [note, setNote] = useState("");
  const load = useCallback(async () => {
    const { data } = await api<{ members?: Member[]; canInvite?: boolean }>(`/api/v1/attorneys/${firmId}/members`);
    setMembers(data.members ?? []); setCanInvite(Boolean(data.canInvite));
  }, [firmId]);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
  if (!members.length && !canInvite) return null;
  return (
    <Card size="sm"><CardContent className="flex flex-col gap-2">
      <h2 className="font-semibold">Firm sign-ins</h2>
      {note && <p role="status" className="text-sm">{note}</p>}
      <ul className="flex flex-col divide-y">{members.map((m) => (
        <li key={m.id} className="flex items-center gap-2 py-2 text-sm">
          <div className="mr-auto min-w-0"><p className="truncate font-medium">{m.name}{m.active ? "" : " (deactivated)"}</p><p className="truncate text-xs text-muted-foreground">{m.email} · {m.twoFactor ? "Two-step sign-in set up" : "Not set up yet"}</p></div>
          {canInvite && m.active && <Button variant="outline" className="min-h-11" onClick={async () => {
            if (!confirm(`Email ${m.name} a link to choose a new password? Only after checking it is really them asking. They are signed out now.`)) return;
            const r = await api<{ error?: string }>(`/api/v1/attorneys/${firmId}/members/${m.id}/reset-password`, { method: "POST" });
            setNote(r.status === 200 ? `Reset link emailed to ${m.email}. It works once, for 1 hour.` : "The email did not go out, so nothing was changed.");
          }}>Reset password</Button>}
          {m.twoFactor && <Button variant="outline" className="min-h-11" onClick={async () => {
            if (!confirm(`Remove two-step sign-in for ${m.name}? Only after checking it is really them asking. They are signed out and must set it up again.`)) return;
            const r = await api<{ mail?: Mail }>(`/api/v1/attorneys/${firmId}/members/${m.id}/reset-two-factor`, { method: "POST" });
            setNote(r.status === 200 && r.data.mail ? twoStepNote(r.data.mail) : "Could not reset two-step sign-in.");
            await load();
          }}>Reset two-step</Button>}
        </li>))}</ul>
      {canInvite && <Invite firmId={firmId} />}
    </CardContent></Card>
  );
}

function Invite({ firmId }: { firmId: string }) {
  const [f, setF] = useState({ name: "", email: "", role: "owner" });
  const [msg, setMsg] = useState("");
  async function send(e: React.FormEvent) {
    e.preventDefault(); setMsg("");
    const r = await api<{ mail?: Mail; token?: string; error?: string }>(`/api/v1/attorneys/${firmId}/members`, { method: "POST", body: JSON.stringify(f) });
    if (r.status !== 201) { setMsg(r.data.error === "email_taken" ? "That email already has an account." : "Check the name and email."); return; }
    setMsg(r.data.mail === "sent" ? `Invite emailed to ${f.email}. It works once, for 48 hours.` : `${mailWhy(r.data.mail ?? "off")}, so pass this one-time link on yourself (48 hours). Their email stays unverified, so they get no email alerts: ${location.origin}/practice/invite#${r.data.token}`);
    setF({ name: "", email: "", role: "staff" });
  }
  return (
    <form onSubmit={send} className="flex flex-col gap-2 border-t pt-2">
      <h3 className="text-sm font-semibold">Invite a person</h3>
      <Input aria-label="Name" placeholder="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className="min-h-11 text-base" />
      <Input aria-label="Email" placeholder="Email" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} className="min-h-11 text-base" />
      <NativeSelect aria-label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} className="w-full [&>select]:min-h-11">
        <NativeSelectOption value="owner">Owner</NativeSelectOption><NativeSelectOption value="staff">Intake</NativeSelectOption>
      </NativeSelect>
      <Button type="submit" variant="outline" className="min-h-11 self-start">Send invite</Button>
      {msg && <p role="status" className="text-sm break-all">{msg}</p>}
    </form>
  );
}
