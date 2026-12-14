"use client";
import Link from "next/link";
import { useState } from "react";
import { AuthShell, FormError, PasswordField, Spinner, authBtn } from "@/components/AuthShell";

// From the emailed link. The one-time token is in the #fragment, which browsers never send to the server or put in its logs.
export default function Reset() {
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [signIn, setSignIn] = useState("/sign-in"); // a firm's link says ?firm
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (busy) return; setMsg(""); setBusy(true);
    const res = await fetch("/api/auth/reset-password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: location.hash.slice(1), newPassword: password }) }).catch(() => null);
    setBusy(false);
    if (res?.ok) { if (location.search === "?firm") setSignIn("/practice"); setDone(true); history.replaceState(null, "", location.pathname); return; }
    const code = res ? ((await res.json().catch(() => null)) as { code?: string } | null)?.code : "";
    setMsg(code === "INVALID_TOKEN" ? "This link has expired or was already used. Ask your admin for a new one." : code === "PASSWORD_TOO_SHORT" ? "Use at least 12 characters." : "That did not work. Try again in a minute.");
  }
  if (done) return (
    <AuthShell staffOnly={false} title="Password saved" lead="You can sign in with your new password now.">
      <Link href={signIn} className={`${authBtn} no-underline`}>Go to sign in</Link>
    </AuthShell>
  );
  return (
    <AuthShell staffOnly={false} title="Choose your password" lead="Pick a password only you know. This link works once.">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <PasswordField label="New password" value={password} onChange={setPassword} autoComplete="new-password" required minLength={12} hint="At least 12 characters." invalidId={msg ? "rs-err" : undefined} />
        <FormError id="rs-err">{msg}</FormError>
        <button type="submit" disabled={busy || password.length < 12} className={authBtn}>{busy && <Spinner />}{busy ? "Saving…" : "Save password"}</button>
      </form>
    </AuthShell>
  );
}
