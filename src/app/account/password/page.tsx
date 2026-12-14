"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, clearToken, getToken, setToken } from "@/lib/client";
import { AuthShell, FormError, PasswordField, Spinner, authBtn, authBtnQuiet } from "@/components/AuthShell";

export default function ChangePassword() {
  const router = useRouter();
  const [forced, setForced] = useState(false);
  const [f, setF] = useState({ current: "", next: "", again: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void api<{ mustChangePassword?: boolean }>("/api/v1/me").then((r) => setForced(Boolean(r.data.mustChangePassword)));
  }, [router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    if (f.next.length < 12) { setErr("The new password must be at least 12 characters."); return; }
    if (f.next !== f.again) { setErr("The two new passwords do not match."); return; }
    setBusy(true);
    const { status, data } = await api<{ error?: string; token?: string | null }>("/api/v1/me/password", { method: "POST", body: JSON.stringify({ currentPassword: f.current, newPassword: f.next }) });
    setBusy(false);
    if (status === 200) { if (data.token) setToken(data.token); else clearToken(); router.replace(data.token ? "/" : "/sign-in"); return; }
    if (status === 401) { clearToken(); router.replace("/sign-in"); return; }
    setErr(({ wrong_password: "The current password is wrong.", same_password: "Choose a password you have not used here.", weak_password: "The new password must be 12 to 128 characters.", requires_database: "Passwords can only be changed when the database is connected." } as Record<string, string>)[data.error ?? ""] ?? "Could not change the password.");
  }
  const mismatch = f.again.length > 0 && f.next !== f.again;
  return (
    <AuthShell staffOnly={false} title={forced ? "Choose your own password" : "Change password"}
      lead={forced ? "You signed in with a one-time password. Choose your own to continue." : "Changing it signs you out of every other device."}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <PasswordField label={forced ? "One-time password" : "Current password"} value={f.current} onChange={(v) => setF((s) => ({ ...s, current: v }))} autoComplete="current-password" />
        <PasswordField label="New password" value={f.next} onChange={(v) => setF((s) => ({ ...s, next: v }))} autoComplete="new-password" hint="At least 12 characters." />
        <PasswordField label="New password again" value={f.again} onChange={(v) => setF((s) => ({ ...s, again: v }))} autoComplete="new-password" invalidId={mismatch && !err ? "pw-err" : undefined} />
        <FormError id="pw-err">{err || (mismatch ? "The two new passwords do not match." : "")}</FormError>
        <button className={authBtn} disabled={busy || !f.current || !f.next}>{busy && <Spinner />}{busy ? "Saving…" : "Change password"}</button>
        {!forced && <Link href="/" className={`${authBtnQuiet} self-center`}>Back to leads</Link>}
      </form>
    </AuthShell>
  );
}
