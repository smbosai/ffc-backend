"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, clearToken, getToken } from "@/lib/client";
import { btn, card, field } from "@/components/form-styles";

const WHY: Record<string, string> = {
  invalid_number: "That is not a US phone number. Enter 10 digits, for example (404) 555-0142.",
  reason_has_details: "Take the numbers, email addresses and names out of the reason. Keep it to a few general words.",
  no_key: "The server is missing its key, so nothing was saved. Tell a developer.",
  invalid_request: "Enter the number and tick the box.",
};

export default function DoNotContact() {
  const router = useRouter();
  const [f, setF] = useState({ number: "", reason: "", confirm: false });
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { if (!getToken()) router.replace("/sign-in"); }, [router]);

  async function add(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setOut(null);
    const { status, data } = await api<{ result?: string; leads?: number; error?: string }>("/api/v1/dnc", { method: "POST", body: JSON.stringify(f) });
    setBusy(false);
    if (status === 401) { clearToken(); router.replace("/sign-in"); return; }
    if (status === 403) { setOut({ ok: false, text: "Only an admin can do this." }); return; }
    if (status === 200 && data.result === "added") {
      setOut({ ok: true, text: `Added. This number will not be contacted or sent to a firm.${data.leads ? ` ${data.leads} lead${data.leads === 1 ? "" : "s"} with this number ${data.leads === 1 ? "was" : "were"} stopped, and any firm holding ${data.leads === 1 ? "it was" : "them were"} told.` : ""}` });
      setF({ number: "", reason: "", confirm: false });
    } else if (status === 200) { setOut({ ok: true, text: "That number was already on the list. Nothing new was saved; anything left undone for leads that hold it has been finished." }); setF({ number: "", reason: "", confirm: false }); }
    else setOut({ ok: false, text: WHY[data.error ?? ""] ?? "Could not save it. Try again." });
  }

  return (
    <div className="flex flex-1 flex-col">
      <header className="pt-safe sticky top-0 z-10 border-b bg-background">
        <div className="flex min-h-14 items-center gap-2 px-2">
          <Link href="/" className="flex min-h-11 min-w-11 items-center justify-center text-xl" aria-label="Back">←</Link>
          <h1 className="text-lg font-bold">Do not contact</h1>
        </div>
      </header>
      <main className="pb-safe flex flex-col gap-3 p-3 pb-8">
        <form onSubmit={add} className={`${card} flex flex-col gap-3`}>
          <h2 className="font-semibold">Add a number</h2>
          <p className="text-sm text-slate-600">For a person who asked us to stop and has no lead that still holds their number (for example, it was already deleted). If they have a current lead, record <b>Asked to stop</b> on it instead. Only a scrambled form of the number is saved. It is checked the same way as a text reply of STOP.</p>
          <label className="flex flex-col gap-1 text-sm"><span className="text-slate-500">Phone number</span><input type="tel" inputMode="tel" autoComplete="off" value={f.number} onChange={(e) => setF((s) => ({ ...s, number: e.target.value }))} className={field} /></label>
          <label className="flex flex-col gap-1 text-sm"><span className="text-slate-500">Reason (optional, up to 200 characters)</span><input maxLength={200} autoComplete="off" value={f.reason} onChange={(e) => setF((s) => ({ ...s, reason: e.target.value }))} className={field} />
            <span className="text-xs text-slate-500">Do not type names, phone numbers or email addresses here. The note cannot be edited or deleted later.</span></label>
          <label className="flex min-h-11 items-start gap-2 text-sm"><input type="checkbox" checked={f.confirm} onChange={(e) => setF((s) => ({ ...s, confirm: e.target.checked }))} className="mt-1 h-5 w-5" /><span>I checked that this person asked us to stop contacting this number.</span></label>
          {out && <p role={out.ok ? "status" : "alert"} className={`text-sm ${out.ok ? "" : "text-red-700"}`}>{out.text}</p>}
          <button disabled={busy || !f.number.trim() || !f.confirm} className={btn}>{busy ? "Saving…" : "Add to do-not-contact"}</button>
        </form>
      </main>
    </div>
  );
}
