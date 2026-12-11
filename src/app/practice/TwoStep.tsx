"use client";
import { useEffect, useState } from "react";
import { BackupCodes, CodeStep, SetupKey } from "@/components/CodeStep";
import { PRACTICE_KEY, practiceApi } from "./client";

const wrong = (error?: string) => (error === "locked" ? "Too many wrong codes. Wait 15 minutes." : error === "rate_limited" ? "Too many attempts. Wait a few minutes." : error === "wrong_code" ? "That code is not right." : "Sign in again.");

/** Sign-in step 2 for someone already set up. */
export function Verify({ challenge, onDone }: { challenge: string; onDone: () => Promise<void> }) {
  return <CodeStep trustDays={30} onSubmit={async (input) => {
    const r = await practiceApi<{ token?: string; error?: string }>("/two-factor/verify", { method: "POST", body: JSON.stringify({ challenge, ...input }) });
    if (!r.data.token) return wrong(r.data.error);
    localStorage.setItem(PRACTICE_KEY, r.data.token);
    await onDone();
    return "";
  }} />;
}

/** First sign-in (or after a reset): nothing else opens until this is done. */
export function Enrol({ onDone }: { onDone: () => Promise<void> }) {
  const [setup, setSetup] = useState<{ key: string; uri: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  useEffect(() => { void practiceApi<{ key?: string; uri?: string }>("/two-factor/enrol", { method: "POST", body: "{}" }).then((r) => { if (r.data.key) setSetup({ key: r.data.key, uri: r.data.uri! }); }); }, []);
  if (codes) return <BackupCodes codes={codes} onDone={() => void onDone()} />;
  return (
    <div className="flex flex-col gap-3">
      <h2 className="font-semibold">Set up two-step sign-in</h2>
      <p className="text-sm text-muted-foreground">Required before you can see leads or accept terms.</p>
      {setup && <SetupKey setupKey={setup.key} uri={setup.uri} />}
      <CodeStep backup={false} trustDays={30} onSubmit={async ({ code, trust }) => {
        const r = await practiceApi<{ backupCodes?: string[]; error?: string }>("/two-factor/enrol", { method: "POST", body: JSON.stringify({ code, trust }) });
        if (!r.data.backupCodes) return wrong(r.data.error);
        setCodes(r.data.backupCodes);
        return "";
      }} />
    </div>
  );
}
