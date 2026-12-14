"use client";
import { useId, useState } from "react";

// One look for every screen a staff member sees before the inbox: sign-in, two-step code, password, set-up, reset.
// Plain white card on a quiet canvas, one action colour (the app's green), nothing decorative.

export const authLabel = "text-sm font-medium text-slate-900";
export const authInput = "block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 placeholder:text-slate-500 outline-none transition-colors hover:border-slate-400 focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-[invalid=true]:border-red-700 disabled:bg-slate-100";
const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
export const authBtn = `inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-base font-semibold text-white transition-colors hover:bg-[#075744] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 ${focusRing}`;
export const authBtnQuiet = `inline-flex min-h-11 items-center justify-center rounded-lg px-2 text-sm font-medium text-slate-700 underline underline-offset-4 hover:text-slate-900 ${focusRing}`;
export const authBtnOutline = `inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-900 hover:bg-slate-50 ${focusRing}`;

export function Wordmark() {
  return (
    <div className="flex items-center gap-2.5">
      {/* The app icon, so the sign-in page and the home-screen icon match. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icon.svg" alt="" width={32} height={32} className="size-8 rounded-lg" />
      <span className="text-lg font-extrabold tracking-tight text-[#0c1a24]">FaultFree<span className="text-primary">Claims</span></span>
    </div>
  );
}

/** Centred card. `title` is the page's one h1. `staffOnly` adds the "team members only" line. */
export function AuthShell({ title, lead, children, staffOnly = true }: { title: string; lead?: React.ReactNode; children: React.ReactNode; staffOnly?: boolean }) {
  return (
    <main className="pt-safe pb-safe flex min-h-svh flex-1 flex-col items-center justify-center bg-slate-50 px-4 py-8 sm:px-6">
      <div className="w-full max-w-[26rem]">
        <div className="mb-6 flex items-center justify-between gap-3">
          <Wordmark />
          {staffOnly && <span className="rounded-full border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700">Staff only</span>}
        </div>
        <div className="rounded-2xl bg-white p-6 shadow-[0_1px_2px_rgba(12,26,36,0.06),0_8px_24px_-8px_rgba(12,26,36,0.12)] ring-1 ring-slate-900/5 sm:p-8">
          <h1 className="text-2xl font-bold tracking-tight text-[#0c1a24]">{title}</h1>
          {lead && <p className="mt-1.5 text-sm leading-relaxed text-slate-700">{lead}</p>}
          <div className="mt-6">{children}</div>
        </div>
        <p className="mt-6 text-center text-xs leading-relaxed text-slate-600">
          {staffOnly ? "For FaultFreeClaims team members. " : ""}FaultFreeClaims is not a law firm.
        </p>
      </div>
    </main>
  );
}

/** Error text tied to its field: read out when it appears, and linked with aria-describedby. */
export function FormError({ id, children }: { id: string; children?: React.ReactNode }) {
  if (!children) return null;
  return <p id={id} role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{children}</p>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: (p: { id: string; describedBy?: string }) => React.ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={authLabel}>{label}</label>
      {children({ id, describedBy: hintId })}
      {hint && <p id={hintId} className="text-xs text-slate-600">{hint}</p>}
    </div>
  );
}

/** Password box with a Show/Hide button. The button is a real button: Tab reaches it, Space/Enter toggles it. */
export function PasswordField({ label, value, onChange, autoComplete, hint, invalidId, required, minLength, placeholder, autoFocus }: {
  label: string; value: string; onChange: (v: string) => void; autoComplete: string; hint?: string; invalidId?: string; required?: boolean; minLength?: number; placeholder?: string; autoFocus?: boolean;
}) {
  const [shown, setShown] = useState(false);
  return (
    <Field label={label} hint={hint}>
      {({ id, describedBy }) => (
        <div className="relative">
          <input id={id} type={shown ? "text" : "password"} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)}
            required={required} minLength={minLength} maxLength={128} placeholder={placeholder} autoFocus={autoFocus}
            autoCapitalize="none" autoCorrect="off" spellCheck={false}
            aria-invalid={invalidId ? true : undefined} aria-describedby={[describedBy, invalidId].filter(Boolean).join(" ") || undefined}
            className={`${authInput} pr-16`} />
          <button type="button" onClick={() => setShown((s) => !s)} aria-label={shown ? "Hide password" : "Show password"}
            className={`absolute inset-y-0 right-0 flex min-w-14 items-center justify-center rounded-r-lg px-3 text-sm font-medium text-slate-700 hover:text-slate-900 ${focusRing}`}>
            {shown ? "Hide" : "Show"}
          </button>
        </div>
      )}
    </Field>
  );
}

export function Spinner() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="mr-2 size-4 animate-spin motion-reduce:animate-none"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="3" opacity=".3" /><path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>;
}
