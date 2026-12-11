"use client";
// Firm sign-in with a database: the same Better Auth steps staff use, kept under the firm portal's own token.
import { useState } from "react";
import { BackupCodes, CodeStep, SetupKey } from "@/components/CodeStep";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PRACTICE_KEY } from "./client";

const post = (path: string, body: unknown, token = "") =>
  fetch(`/api/auth/${path}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const refused = (status: number, wrong: string) => (status === 429 ? "Too many attempts. Wait a few minutes." : wrong);
const control = "min-h-11 text-base";

export function DbSignIn({ onDone }: { onDone: () => Promise<void> }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [step, setStep] = useState<"code" | { token: string; uri: string; codes: string[]; verified: boolean } | null>(null);
  const keep = (res: Response) => { const t = res.headers.get("set-auth-token"); if (t) localStorage.setItem(PRACTICE_KEY, t); return t; };

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    const res = await post("sign-in/email", { email, password });
    const d = (await res.json().catch(() => ({}))) as { twoFactorRedirect?: boolean };
    if (res.ok && d.twoFactorRedirect) { setPassword(""); setStep("code"); return; }
    const token = res.headers.get("set-auth-token");
    if (!res.ok || !token) { setErr(refused(res.status, "Wrong email or password.")); return; }
    // No authenticator yet: set it up now, while the password is still in hand. Nothing else opens until then.
    const made = await post("two-factor/enable", { password }, token);
    const s = (await made.json().catch(() => ({}))) as { totpURI?: string; backupCodes?: string[] };
    setPassword("");
    if (!made.ok || !s.totpURI) { setErr(refused(made.status, "Could not start two-step sign-in. Try again.")); return; }
    setStep({ token, uri: s.totpURI, codes: s.backupCodes ?? [], verified: false });
  }

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-3 px-6">
      <h1 className="text-2xl font-bold">Firm portal</h1>
      {step === null ? (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Input aria-label="Email" type="email" autoComplete="username" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className={control} />
          <Input aria-label="Password" type="password" autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} className={control} />
          {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
          <Button type="submit" className="min-h-11" disabled={!email || !password}>Sign in</Button>
        </form>
      ) : step === "code" ? (
        <CodeStep trustDays={30} onSubmit={async ({ code, backupCode, trust }) => {
          const res = await post(`two-factor/${backupCode ? "verify-backup-code" : "verify-totp"}`, { code: backupCode ?? code, trustDevice: trust });
          if (!res.ok || !keep(res)) return refused(res.status, "That code is not right. If this keeps happening, sign in again.");
          await onDone();
          return "";
        }} />
      ) : step.verified ? <BackupCodes codes={step.codes} onDone={() => void onDone()} /> : (
        <div className="flex flex-col gap-3">
          <h2 className="font-semibold">Set up two-step sign-in</h2>
          <p className="text-sm text-muted-foreground">Required before you can see leads or accept terms.</p>
          <SetupKey setupKey={new URL(step.uri).searchParams.get("secret") ?? ""} uri={step.uri} />
          <CodeStep backup={false} onSubmit={async ({ code }) => {
            const res = await post("two-factor/verify-totp", { code }, step.token);
            if (!res.ok || !keep(res)) return refused(res.status, "That code is not right.");
            setStep({ ...step, verified: true });
            return "";
          }} />
        </div>
      )}
    </main>
  );
}
