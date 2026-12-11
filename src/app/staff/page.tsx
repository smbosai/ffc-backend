"use client";
import { mailWhy, twoStepNote, type Mail } from "@/components/MailNote";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, clearToken, getToken } from "@/lib/client";
import { btn, card, field } from "@/components/form-styles";

interface Staff { id: string; name: string; email: string; role: "admin" | "agent"; active: boolean; createdAt: string; lastSignIn: string | null }

export default function StaffPage() {
  const router = useRouter();
  const [staff, setStaff] = useState<Staff[] | null>(null);
  const [denied, setDenied] = useState(false);
  const [f, setF] = useState({ name: "", email: "", role: "agent" });
  const [err, setErr] = useState("");
  const [created, setCreated] = useState<{ email: string; mail: Mail; password?: string } | null>(null);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    const { status, data } = await api<{ staff: Staff[] }>("/api/v1/staff");
    if (status === 401) { clearToken(); router.replace("/sign-in"); return; }
    if (status === 403 || status === 501) { setDenied(true); return; }
    setStaff(data.staff ?? []);
  }, [router]);
  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
  }, [load, router]);

  async function create(e: React.FormEvent) {
    e.preventDefault(); setErr(""); setNote("");
    const { status, data } = await api<{ mail?: Mail; tempPassword?: string; error?: string }>("/api/v1/staff", { method: "POST", body: JSON.stringify(f) });
    if (status === 201 && data.mail) { setCreated({ email: f.email, mail: data.mail, password: data.tempPassword }); setF({ name: "", email: "", role: "agent" }); await load(); }
    else setErr(data.error === "exists" ? "That email already has an account." : "Could not create the user.");
  }
  async function reset(s: Staff) {
    if (!confirm(`Reset the password for ${s.name}? They are signed out everywhere and must choose a new password.`)) return;
    setErr(""); setNote("");
    const { status, data } = await api<{ mail?: Mail; tempPassword?: string }>(`/api/v1/staff/${s.id}/reset-password`, { method: "POST" });
    if (status === 200 && data.mail) setCreated({ email: s.email, mail: data.mail, password: data.tempPassword }); else setErr("Could not reset the password.");
    await load();
  }
  async function resetTwoStep(s: Staff) {
    if (!confirm(`Remove two-step sign-in for ${s.name}? Only do this after checking it is really them asking. They are signed out and must set it up again.`)) return;
    const { status, data } = await api<{ mail?: Mail; error?: string }>(`/api/v1/staff/${s.id}/reset-two-factor`, { method: "POST" });
    setNote(status === 200 && data.mail ? twoStepNote(data.mail) : "");
    setErr(status === 200 ? "" : data.error === "cannot_reset_self" ? "Another admin must reset yours." : "Could not reset two-step sign-in.");
  }
  async function patch(id: string, body: { role?: string; active?: boolean }) {
    setErr("");
    const { status, data } = await api<{ error?: string }>(`/api/v1/staff/${id}`, { method: "PATCH", body: JSON.stringify(body) });
    if (status !== 200) setErr(({ last_admin: "At least one active admin must remain.", cannot_deactivate_self: "You cannot deactivate yourself." } as Record<string, string>)[data.error ?? ""] ?? "Could not update.");
    await load();
  }

  return (
    <div className="flex flex-1 flex-col">
      <header className="pt-safe sticky top-0 z-10 border-b bg-background">
        <div className="flex min-h-14 items-center gap-2 px-2">
          <Link href="/" className="flex min-h-11 min-w-11 items-center justify-center text-xl" aria-label="Back">←</Link>
          <h1 className="text-lg font-bold">Staff</h1>
        </div>
      </header>
      <main className="pb-safe flex flex-col gap-3 p-3 pb-8">
        {denied && <p role="alert" className="text-sm">Only admins can manage staff (and staff management needs the database to be connected).</p>}
        {!denied && (
          <>
            <form onSubmit={create} className={`${card} flex flex-col gap-3`}>
              <h2 className="font-semibold">Add staff</h2>
              <label className="flex flex-col gap-1 text-sm"><span className="text-slate-500">Name</span><input value={f.name} onChange={(e) => setF((s) => ({ ...s, name: e.target.value }))} className={field} /></label>
              <label className="flex flex-col gap-1 text-sm"><span className="text-slate-500">Email</span><input type="email" value={f.email} onChange={(e) => setF((s) => ({ ...s, email: e.target.value }))} className={field} /></label>
              <label className="flex flex-col gap-1 text-sm"><span className="text-slate-500">Role</span>
                <select value={f.role} onChange={(e) => setF((s) => ({ ...s, role: e.target.value }))} className={field}><option value="agent">Agent (works leads, sends referrals)</option><option value="admin">Admin (also manages attorneys and staff)</option></select></label>
              {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
              <button disabled={!f.name || !f.email} className={btn}>Create user</button>
            </form>
            {note && <p role="status" className="rounded-xl border border-slate-300 p-3 text-sm">{note}</p>}
            {created && (
              <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm">
                {created.password ? <>
                  <p><b>{mailWhy(created.mail)}.</b> One-time password for <b>{created.email}</b>: it is shown only now and is not stored. Give it to them privately.</p>
                  <p className="my-2 break-all rounded bg-white p-2 font-mono text-base select-all">{created.password}</p>
                </> : <p className="mb-2">A link to choose a password was emailed to <b>{created.email}</b>. It works once, for 1 hour. If it expires, press “Reset password”.</p>}
                <button onClick={() => setCreated(null)} className="min-h-11 rounded-lg border border-slate-300 px-3">{created.password ? "I copied it" : "OK"}</button>
              </div>
            )}
            {staff === null && <p className="text-sm text-slate-500">Loading…</p>}
            <ul className="flex flex-col gap-2">{staff?.map((s) => (
              <li key={s.id} className={card}>
                <div className="flex items-center justify-between gap-2"><b>{s.name}</b><span className="text-xs text-slate-500">{s.active ? "Active" : "Deactivated"}</span></div>
                <div className="text-sm text-slate-600">{s.email}</div>
                <div className="text-xs text-slate-500">Added {new Date(s.createdAt).toLocaleDateString()} · Last sign-in {s.lastSignIn ? new Date(s.lastSignIn).toLocaleString() : "never"}</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <select aria-label={`Role for ${s.name}`} value={s.role} onChange={(e) => patch(s.id, { role: e.target.value })} className={field}><option value="agent">Agent</option><option value="admin">Admin</option></select>
                  <button onClick={() => patch(s.id, { active: !s.active })} className="min-h-11 shrink-0 rounded-lg border border-slate-300 px-3 text-sm">{s.active ? "Deactivate" : "Reactivate"}</button>
                  <button onClick={() => reset(s)} className="min-h-11 shrink-0 rounded-lg border border-slate-300 px-3 text-sm">Reset password</button>
                  <button onClick={() => void resetTwoStep(s)} className="min-h-11 shrink-0 rounded-lg border border-slate-300 px-3 text-sm">Reset two-step</button>
                </div>
              </li>))}</ul>
          </>
        )}
      </main>
    </div>
  );
}
