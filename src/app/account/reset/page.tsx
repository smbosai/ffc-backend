"use client";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

// From the emailed link. The one-time token is in the #fragment, which browsers never send to the server or put in its logs.
export default function Reset() {
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState(false);
  const [signIn, setSignIn] = useState("/sign-in"); // a firm's link says ?firm
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setMsg("");
    const res = await fetch("/api/auth/reset-password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: location.hash.slice(1), newPassword: password }) }).catch(() => null);
    if (res?.ok) { if (location.search === "?firm") setSignIn("/practice"); setDone(true); history.replaceState(null, "", location.pathname); return; }
    const code = res ? ((await res.json().catch(() => null)) as { code?: string } | null)?.code : "";
    setMsg(code === "INVALID_TOKEN" ? "This link has expired or was already used. Ask for a new reset." : code === "PASSWORD_TOO_SHORT" ? "Use at least 12 characters." : "That did not work. Try again in a minute.");
  }
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-sm flex-1 flex-col justify-center gap-3 px-6">
      <h1 className="text-2xl font-bold">{done ? "Password saved" : "Choose your password"}</h1>
      {done ? <Button asChild className="min-h-11"><Link href={signIn}>Sign in</Link></Button> : (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Input aria-label="New password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required placeholder="At least 12 characters" value={password} onChange={(e) => setPassword(e.target.value)} className="min-h-11 text-base" />
          {msg && <p role="alert" className="text-sm text-red-700">{msg}</p>}
          <Button type="submit" className="min-h-11">Save password</Button>
        </form>
      )}
    </main>
  );
}
