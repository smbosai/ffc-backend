"use client";
import { useState } from "react";
import { encode } from "uqr";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Ask for a code from the authenticator app, or a one-time backup code. `onSubmit` returns an error to show, or "". */
export function CodeStep({ onSubmit, backup = true, trustDays = 0 }: { onSubmit: (input: { code?: string; backupCode?: string; trust: boolean }) => Promise<string>; backup?: boolean; trustDays?: number }) {
  const [trust, setTrust] = useState(false);
  const [useBackup, setUseBackup] = useState(false);
  const [value, setValue] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form className="flex flex-col gap-3" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErr("");
      setErr(await onSubmit({ ...(useBackup ? { backupCode: value.trim() } : { code: value.replace(/\s/g, "") }), trust }));
      setBusy(false); setValue("");
    }}>
      <label className="flex flex-col gap-1 text-sm font-medium">{useBackup ? "Backup code" : "6-digit code from your authenticator app"}
        <Input autoFocus value={value} onChange={(e) => setValue(e.target.value)} inputMode={useBackup ? "text" : "numeric"} autoComplete="one-time-code" className="min-h-11 text-base" />
      </label>
      {trustDays > 0 && <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={trust} onChange={(e) => setTrust(e.target.checked)} />Trust this device for {trustDays} days (not on a shared computer)</label>}
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      <Button type="submit" className="min-h-11" disabled={busy || !value.trim()}>Continue</Button>
      {backup && <Button type="button" variant="ghost" className="min-h-11 self-start px-0 underline" onClick={() => { setUseBackup(!useBackup); setValue(""); setErr(""); }}>{useBackup ? "Use the authenticator app" : "Lost your phone? Use a backup code"}</Button>}
    </form>
  );
}

// Drawn here in the browser from the set-up address: the secret is never sent to any image or QR service.
function Qr({ text }: { text: string }) {
  const { data, size } = encode(text, { border: 4 }); // the white border is part of the code: scanners need it
  const path = data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ""))).join("");
  return (
    <svg role="img" aria-label="QR code for your authenticator app" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="size-52 self-center bg-white">
      <path d={path} fill="#000" />
    </svg>
  );
}

/** Shown while setting up: the key for the app, then (after the first code) the backup codes, once. */
export function SetupKey({ setupKey, uri }: { setupKey: string; uri: string }) {
  const [copied, setCopied] = useState("");
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p>In an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…), add an account: scan this code or type the key under it. Then enter the 6 digits the app shows.</p>
      <Qr text={uri} />
      <code className="block rounded-lg bg-muted p-2 break-all select-all">{setupKey.match(/.{1,4}/g)?.join(" ")}</code>
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" className="min-h-11" onClick={() => void navigator.clipboard.writeText(setupKey).then(() => setCopied("Copied"), () => setCopied("Could not copy. Type it instead."))}>Copy key</Button>
        <span role="status">{copied}</span>
      </div>
      <a href={uri} className="flex min-h-11 items-center underline">On this phone? Open it in your authenticator app</a>
    </div>
  );
}

export function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">Save these backup codes somewhere safe. Each works once if you lose your phone. They are shown only now.</p>
      <ul className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-3 font-mono text-sm select-all">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <Button className="min-h-11" onClick={onDone}>I saved them</Button>
    </div>
  );
}
