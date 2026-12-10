"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, clearToken, getToken, setToken } from "@/lib/client";
import { btn, card, field } from "@/components/form-styles";

export default function ChangePassword() {
  const router = useRouter();
  const [forced, setForced] = useState(false);
  const [f, setF] = useState({ current: "", next: "", again: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void api<{ mustChangePassword?: boolean }>("/api/v1/me").then((r) => setForced(Boolean(r.data.mustChangePassword)));
  }, [router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    if (f.next.length < 12) { setErr("The new password must be at least 12 characters."); return; }
    if (f.next !== f.again) { setErr("The two new passwords do not match."); return; }
    setBusy(true);
    const { status, data } = await api<{ error?: string; token?: string | null }>("/api/v1/me/password", { method: "POST", body: JSON.stringify({ currentPassword: f.current, newPassword: f.next }) });
    setBusy(false);
    if (status === 200) { if (data.token) setToken(data.token); else clearToken(); router.replace(data.token ? "/" : "/sign-in"); return; }
    if (status === 401) { clearToken(); router.replace("/sign-in"); return; }
    setErr(({ wrong_password: "The current password is wrong.", same_password: "Choose a password you have not used here.", weak_password: "The new password must be 12 to 128 characters.", requires_database: "Passwords can only be changed when the database is connected." } as Record<string, string>)[data.error ?? ""] ?? "Could not change the password.");
  }
  const input = (k: "current" | "next" | "again", label: string, auto: string) => (
    <label className="flex flex-col gap-1 text-sm"><span className="text-slate-500">{label}</span>
      <input type="password" autoComplete={auto} value={f[k]} onChange={(e) => setF((s) => ({ ...s, [k]: e.target.value }))} className={field} /></label>
  );
  return (
    <div className="flex flex-1 flex-col">
      <header className="pt-safe sticky top-0 z-10 bg-[#0f3d5e] text-white">
        <div className="flex min-h-14 items-center gap-2 px-2">
          {!forced && <Link href="/" className="flex min-h-11 min-w-11 items-center justify-center text-xl" aria-label="Back">←</Link>}
          <h1 className="px-2 text-lg font-bold">Change password</h1>
        </div>
      </header>
      <main className="pb-safe flex flex-col gap-3 p-3 pb-8">
        {forced && <p role="note" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">You signed in with a one-time password. Choose your own password to continue.</p>}
        <form onSubmit={submit} className={`${card} flex flex-col gap-3`}>
          {input("current", forced ? "One-time password" : "Current password", "current-password")}
          {input("next", "New password (12+ characters)", "new-password")}
          {input("again", "New password again", "new-password")}
          <p className="text-xs text-slate-500">Changing it signs you out of every other device.</p>
          {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
          <button disabled={busy || !f.current || !f.next} className={btn}>{busy ? "Saving…" : "Change password"}</button>
        </form>
      </main>
    </div>
  );
}
