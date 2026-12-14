"use client";
import { useState } from "react";
import { encode } from "uqr";
import { Field, FormError, Spinner, authBtn, authBtnOutline, authBtnQuiet, authInput } from "@/components/AuthShell";

/** Ask for a code from the authenticator app, or a one-time backup code. `onSubmit` returns an error to show, or "". */
export function CodeStep({ onSubmit, backup = true, trustDays = 0 }: { onSubmit: (input: { code?: string; backupCode?: string; trust: boolean }) => Promise<string>; backup?: boolean; trustDays?: number }) {
  const [trust, setTrust] = useState(false);
  const [useBackup, setUseBackup] = useState(false);
  const [value, setValue] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form className="flex flex-col gap-4" onSubmit={async (e) => {
      e.preventDefault(); if (busy) return; setBusy(true); setErr("");
      setErr(await onSubmit({ ...(useBackup ? { backupCode: value.trim() } : { code: value.replace(/\s/g, "") }), trust }));
      setBusy(false); setValue("");
    }}>
      <Field label={useBackup ? "Backup code" : "6-digit code"} hint={useBackup ? "Each backup code works once." : undefined}>
        {({ id, describedBy }) => <input id={id} autoFocus value={value} onChange={(e) => setValue(e.target.value)} inputMode={useBackup ? "text" : "numeric"} autoComplete="one-time-code" autoCapitalize="none" autoCorrect="off" spellCheck={false}
          aria-invalid={err ? true : undefined} aria-describedby={[describedBy, err ? "code-err" : ""].filter(Boolean).join(" ") || undefined}
          className={`${authInput} ${useBackup ? "" : "text-center font-mono text-xl tracking-[0.3em]"}`} />}
      </Field>
      {trustDays > 0 && <label className="flex min-h-11 items-start gap-2.5 text-sm text-slate-800"><input type="checkbox" className="mt-0.5 size-5 accent-[#0a6f56]" checked={trust} onChange={(e) => setTrust(e.target.checked)} /><span>Trust this device for {trustDays} days. Not on a shared computer.</span></label>}
      <FormError id="code-err">{err}</FormError>
      <button type="submit" className={authBtn} disabled={busy || !value.trim()}>{busy && <Spinner />}{busy ? "Checking…" : "Continue"}</button>
      {backup && <button type="button" className={`${authBtnQuiet} self-center`} onClick={() => { setUseBackup(!useBackup); setValue(""); setErr(""); }}>{useBackup ? "Use the authenticator app" : "Lost your phone? Use a backup code"}</button>}
    </form>
  );
}

// Drawn here in the browser from the set-up address: the secret is never sent to any image or QR service.
function Qr({ text }: { text: string }) {
  const { data, size } = encode(text, { border: 4 }); // the white border is part of the code: scanners need it
  const path = data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ""))).join("");
  return (
    <svg role="img" aria-label="QR code for your authenticator app" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="size-52 self-center rounded-lg bg-white ring-1 ring-slate-200">
      <path d={path} fill="#000" />
    </svg>
  );
}

/** Shown while setting up: the key for the app, then (after the first code) the backup codes, once. */
export function SetupKey({ setupKey, uri }: { setupKey: string; uri: string }) {
  const [copied, setCopied] = useState("");
  return (
    <div className="flex flex-col gap-3 text-sm text-slate-800">
      <p>In an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…), add an account: scan this code or type the key under it. Then enter the 6 digits the app shows.</p>
      <Qr text={uri} />
      <code className="block rounded-lg bg-slate-100 p-3 text-center font-mono break-all text-slate-900 select-all">{setupKey.match(/.{1,4}/g)?.join(" ")}</code>
      <div className="flex items-center gap-2">
        <button type="button" className={authBtnOutline} onClick={() => void navigator.clipboard.writeText(setupKey).then(() => setCopied("Copied"), () => setCopied("Could not copy. Type it instead."))}>Copy key</button>
        <span role="status">{copied}</span>
      </div>
      <a href={uri} className={`${authBtnQuiet} self-start px-0`}>On this phone? Open it in your authenticator app</a>
    </div>
  );
}

export function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-slate-800">Save these backup codes somewhere safe, such as a password manager. Each works once if you lose your phone. They are shown only now.</p>
      <ul aria-label="Backup codes" className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg bg-slate-100 p-4 font-mono text-sm text-slate-900 select-all">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <button type="button" className={authBtn} onClick={onDone}>I saved them</button>
    </div>
  );
}
