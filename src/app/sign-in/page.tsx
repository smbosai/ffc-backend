"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { setToken } from "@/lib/client";

export default function SignIn() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr("");
    const res = await fetch("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok && d.token) { setToken(d.token); router.replace("/"); } else setErr("Could not sign in.");
  }

  return (
    <main className="pt-safe pb-safe flex flex-1 flex-col justify-center px-6">
      <h1 className="text-2xl font-bold">FFC Leads</h1>
      <p className="mt-1 text-sm text-slate-600">Staff sign-in</p>
      <form onSubmit={submit} className="mt-6 flex flex-col gap-3">
        <label className="text-sm font-medium" htmlFor="pw">Password</label>
        <input id="pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)}
          className="min-h-12 rounded-lg border border-slate-300 bg-white px-3 text-base" />
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
        <button disabled={busy || !password} className="min-h-12 rounded-lg bg-[#0f3d5e] px-4 font-semibold text-white disabled:opacity-50">
          {busy ? "Signing in…" : "Sign in"}
        </button>
        <p className="text-xs text-slate-500">Development login (sample data). Real staff accounts come with Better Auth.</p>
      </form>
    </main>
  );
}
