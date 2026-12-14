"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { setToken } from "@/lib/client";
import { CodeStep } from "@/components/CodeStep";
import { AuthShell, Field, FormError, PasswordField, Spinner, authBtn, authInput } from "@/components/AuthShell";

export default function SignInForm({ sampleMode }: { sampleMode: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [codeStep, setCodeStep] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr("");
    try {
      // Real staff sign-in (Better Auth). The bearer token comes back in the `set-auth-token` header.
      const res = await fetch("/api/auth/sign-in/email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) }).catch(() => null);
      if (!res) { setErr("Could not reach the server. Check your connection and try again."); return; }
      if (res.status === 503) {
        // Only the server can say the app is in sample-data mode. Anywhere else a 503 is just an outage.
        if (!sampleMode) { setErr("Sign-in is not available right now. Try again in a minute."); return; }
        const dev = await fetch("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) }).catch(() => null);
        if (!dev) { setErr("Could not reach the server. Check your connection and try again."); return; }
        const d = await dev.json().catch(() => ({}));
        if (dev.ok && d.token) { setToken(d.token); router.replace("/"); return; }
        setErr("That is not the development password."); return;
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

  if (codeStep) {
    return (
      <AuthShell title="Enter your code" lead="Open your authenticator app and type the 6-digit code for FaultFreeClaims.">
        <CodeStep onSubmit={verify} trustDays={7} />
      </AuthShell>
    );
  }
  const canSend = Boolean(password) && (sampleMode || Boolean(email));
  return (
    <AuthShell title="Sign in" lead="Use the email and password your admin set up for you.">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label={sampleMode ? "Email (optional here)" : "Email"}>
          {({ id, describedBy }) => <input id={id} type="email" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} inputMode="email" autoFocus
            value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={err ? true : undefined} aria-describedby={[describedBy, err ? "si-err" : ""].filter(Boolean).join(" ") || undefined} className={authInput} />}
        </Field>
        <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" invalidId={err ? "si-err" : undefined} />
        <FormError id="si-err">{err}</FormError>
        <button disabled={busy || !canSend} aria-disabled={busy || !canSend} className={authBtn}>
          {busy && <Spinner />}{busy ? "Signing in…" : "Sign in"}
        </button>
        <p className="text-center text-xs text-slate-600">Forgot your password? Ask your admin to send a reset link.</p>
        {sampleMode && (
          <p role="note" className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            Sample-data mode (no database). Leave the email empty and use the development password.
          </p>
        )}
      </form>
    </AuthShell>
  );
}
