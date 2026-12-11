"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { setToken } from "@/lib/client";
import { CodeStep } from "@/components/CodeStep";

export default function SignIn() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [codeStep, setCodeStep] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      // Real staff sign-in (Better Auth). The bearer token comes back in the `set-auth-token` header.
      const res = await fetch("/api/auth/sign-in/email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
      if (res.status === 503) {
        // Sample-data mode (no database): development-only login with the dev password.
        const dev = await fetch("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
        const d = await dev.json().catch(() => ({}));
        if (dev.ok && d.token) { setToken(d.token); router.replace("/"); return; }
        setErr("Could not sign in."); return;
      }
      // Two-step sign-in: the password opens nothing; the code does.
      if (res.ok && (await res.clone().json().catch(() => ({}))).twoFactorRedirect) { setPassword(""); setCodeStep(true); return; }
      const token = res.headers.get("set-auth-token");
      if (res.ok && token) { setToken(token); router.replace("/"); return; }
      setErr(res.status === 429 ? "Too many attempts. Wait a few minutes and try again." : "Wrong email or password.");
    } finally { setBusy(false); }
  }

  async function verify({ code, backupCode, trust }: { code?: string; backupCode?: string; trust: boolean }) {
    // The pending sign-in travels in a short-lived cookie set by the password step.
    const res = await fetch(`/api/auth/two-factor/${backupCode ? "verify-backup-code" : "verify-totp"}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: backupCode ?? code, trustDevice: trust }) });
    const token = res.headers.get("set-auth-token");
    if (res.ok && token) { setToken(token); router.replace("/"); return ""; }
    return res.status === 429 ? "Too many wrong codes. Wait 15 minutes." : "That code is not right. If this keeps happening, sign in again.";
  }

  const input = "min-h-12 rounded-lg border border-slate-300 bg-white px-3 text-base";
  return (
    <main className="pt-safe pb-safe flex flex-1 flex-col justify-center px-6">
      <h1 className="text-2xl font-bold">FFC Leads</h1>
      <p className="mt-1 text-sm text-slate-600">Staff sign-in</p>
      {codeStep ? <div className="mt-6"><CodeStep onSubmit={verify} trustDays={7} /></div> : <form onSubmit={submit} className="mt-6 flex flex-col gap-3">
        <label className="text-sm font-medium" htmlFor="em">Email</label>
        <input id="em" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={input} />
        <label className="text-sm font-medium" htmlFor="pw">Password</label>
        <input id="pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={input} />
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
        <button disabled={busy || !password} className="min-h-12 rounded-lg bg-primary px-4 font-semibold text-white disabled:opacity-50">{busy ? "Signing in…" : "Sign in"}</button>
        <p className="text-xs text-slate-500">Sample-data mode (no database): leave the email empty and use the development password.</p>
      </form>}
    </main>
  );
}
