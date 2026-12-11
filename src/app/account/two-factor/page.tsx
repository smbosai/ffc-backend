"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BackupCodes, CodeStep, SetupKey } from "@/components/CodeStep";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getToken, setToken } from "@/lib/client";

// Staff set-up of two-step sign-in (required for everyone). Talks to Better Auth's twoFactor endpoints.
export default function TwoFactorSetup() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<{ uri: string; codes: string[] } | null>(null);
  const [verified, setVerified] = useState(false);
  const [err, setErr] = useState("");
  const post = (path: string, body: unknown) => fetch(`/api/auth/two-factor/${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${getToken() ?? ""}` }, body: JSON.stringify(body) });

  async function start(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    const res = await post("enable", { password });
    const d = (await res.json().catch(() => ({}))) as { totpURI?: string; backupCodes?: string[] };
    if (!res.ok || !d.totpURI) { setErr(res.status === 429 ? "Too many attempts. Wait a moment." : "Wrong password, or sign in again."); return; }
    setPassword(""); setSetup({ uri: d.totpURI, codes: d.backupCodes ?? [] });
  }

  return (
    <main className="pt-safe pb-safe mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-3 px-6">
      <h1 className="text-2xl font-bold">Two-step sign-in</h1>
      {!setup && (
        <form onSubmit={start} className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">Required for all staff. Enter your password to start.</p>
          <Input aria-label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="min-h-11 text-base" />
          {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
          <Button type="submit" className="min-h-11" disabled={!password}>Start</Button>
        </form>
      )}
      {setup && !verified && <>
        <SetupKey setupKey={new URL(setup.uri).searchParams.get("secret") ?? ""} uri={setup.uri} />
        <CodeStep backup={false} onSubmit={async ({ code }) => {
          const res = await post("verify-totp", { code });
          if (!res.ok) return res.status === 429 ? "Too many attempts. Wait a moment." : "That code is not right.";
          const token = res.headers.get("set-auth-token"); // a new session replaces the old one
          if (token) setToken(token);
          setVerified(true);
          return "";
        }} />
      </>}
      {setup && verified && <BackupCodes codes={setup.codes} onDone={() => router.replace("/")} />}
    </main>
  );
}
