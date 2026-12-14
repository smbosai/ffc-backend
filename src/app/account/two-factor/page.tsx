"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BackupCodes, CodeStep, SetupKey } from "@/components/CodeStep";
import { AuthShell, FormError, PasswordField, Spinner, authBtn, authBtnQuiet } from "@/components/AuthShell";
import { getToken, setToken } from "@/lib/client";

// Staff set-up of two-step sign-in (required for everyone). Talks to Better Auth's twoFactor endpoints.
export default function TwoFactorSetup() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<{ uri: string; codes: string[] } | null>(null);
  const [verified, setVerified] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!getToken()) router.replace("/sign-in"); }, [router]);
  const post = (path: string, body: unknown) => fetch(`/api/auth/two-factor/${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${getToken() ?? ""}` }, body: JSON.stringify(body) });

  async function start(e: React.FormEvent) {
    e.preventDefault(); if (busy) return; setErr(""); setBusy(true);
    const res = await post("enable", { password }).catch(() => null);
    setBusy(false);
    const d = (await res?.json().catch(() => ({}))) as { totpURI?: string; backupCodes?: string[] } | undefined;
    if (!res || !res.ok || !d?.totpURI) { setErr(!res ? "Could not reach the server. Try again." : res.status === 429 ? "Too many attempts. Wait a moment." : "Wrong password, or sign in again."); return; }
    setPassword(""); setSetup({ uri: d.totpURI, codes: d.backupCodes ?? [] });
  }

  if (setup && verified) return (
    <AuthShell title="Your backup codes" lead="Step 3 of 3. Two-step sign-in is on.">
      <BackupCodes codes={setup.codes} onDone={() => router.replace("/")} />
    </AuthShell>
  );
  if (setup) return (
    <AuthShell title="Add your authenticator app" lead="Step 2 of 3.">
      <div className="flex flex-col gap-6">
        <SetupKey setupKey={new URL(setup.uri).searchParams.get("secret") ?? ""} uri={setup.uri} />
        <CodeStep backup={false} onSubmit={async ({ code }) => {
          const res = await post("verify-totp", { code });
          if (!res.ok) return res.status === 429 ? "Too many attempts. Wait a moment." : "That code is not right.";
          const token = res.headers.get("set-auth-token"); // a new session replaces the old one
          if (token) setToken(token);
          setVerified(true);
          return "";
        }} />
      </div>
    </AuthShell>
  );
  return (
    <AuthShell title="Set up two-step sign-in" lead="Step 1 of 3. Every staff account needs it: after your password you also type a code from an app on your phone.">
      <form onSubmit={start} className="flex flex-col gap-4">
        <PasswordField label="Your password" value={password} onChange={setPassword} autoComplete="current-password" invalidId={err ? "tf-err" : undefined} />
        <FormError id="tf-err">{err}</FormError>
        <button type="submit" className={authBtn} disabled={busy || !password}>{busy && <Spinner />}{busy ? "Starting…" : "Start"}</button>
        <Link href="/" className={`${authBtnQuiet} self-center`}>Back to leads</Link>
      </form>
    </AuthShell>
  );
}
