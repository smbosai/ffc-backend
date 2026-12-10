"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, clearToken, getToken } from "@/lib/client";
import { PRACTICES, STATES } from "@/lib/practices";
import type { Attorney, Lang } from "@/lib/types";
import { btn, card, field } from "@/components/form-styles";

const empty = { firm: "", contactName: "", phone: "", email: "", states: [] as string[], cities: "", accidentTypes: [] as string[], languages: ["en"] as Lang[], notes: "" };
const toggle = <T,>(l: T[], v: T) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);

export default function Attorneys() {
  const router = useRouter();
  const [list, setList] = useState<Attorney[] | null>(null);
  const [f, setF] = useState(empty);
  const [open, setOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const { status, data } = await api<{ attorneys: Attorney[] }>("/api/v1/attorneys");
    if (status === 401) { clearToken(); router.replace("/sign-in"); return; }
    setList(data.attorneys ?? []);
    const me = await api<{ role?: string }>("/api/v1/me");
    setIsAdmin(me.data.role === "admin");
  }, [router]);
  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
  }, [load, router]);

  async function create(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    const body = { ...f, cities: f.cities.split(",").map((c) => c.trim().toLowerCase().replace(/\s+/g, "-")).filter(Boolean) };
    const { status, data } = await api<{ error?: string }>("/api/v1/attorneys", { method: "POST", body: JSON.stringify(body) });
    if (status === 201) { setF(empty); setOpen(false); await load(); } else setErr(`Could not save (${data.error ?? status}).`);
  }
  async function setActive(a: Attorney, active: boolean) {
    await api(`/api/v1/attorneys/${a.id}`, { method: "PATCH", body: JSON.stringify({ active }) });
    await load();
  }
  const text = (k: "firm" | "contactName" | "phone" | "email" | "cities", label: string, type = "text") => (
    <label className="flex flex-col gap-1 text-sm"><span className="text-slate-500">{label}</span>
      <input type={type} value={f[k]} onChange={(e) => setF((s) => ({ ...s, [k]: e.target.value }))} className={field} /></label>
  );

  return (
    <div className="flex flex-1 flex-col">
      <header className="pt-safe sticky top-0 z-10 bg-[#0f3d5e] text-white">
        <div className="flex min-h-14 items-center gap-2 px-2">
          <Link href="/" className="flex min-h-11 min-w-11 items-center justify-center text-xl" aria-label="Back">←</Link>
          <h1 className="text-lg font-bold">Attorney clients</h1>
        </div>
      </header>
      <main className="pb-safe flex flex-col gap-3 p-3 pb-8">
        {!open && isAdmin && <button onClick={() => setOpen(true)} className={btn}>Add attorney client</button>}
        {open && isAdmin && (
          <form onSubmit={create} className={`${card} flex flex-col gap-3`}>
            {text("firm", "Firm name")}{text("contactName", "Contact name")}{text("phone", "Phone", "tel")}{text("email", "Email", "email")}
            <fieldset><legend className="text-sm text-slate-500">States covered (required)</legend>
              <div className="flex flex-wrap gap-2">{STATES.map((s) => (
                <label key={s} className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm"><input type="checkbox" checked={f.states.includes(s)} onChange={() => setF((x) => ({ ...x, states: toggle(x.states, s) }))} />{s}</label>))}</div></fieldset>
            <fieldset><legend className="text-sm text-slate-500">Languages (required)</legend>
              <div className="flex gap-2">{(["en", "es"] as Lang[]).map((l) => (
                <label key={l} className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm"><input type="checkbox" checked={f.languages.includes(l)} onChange={() => setF((x) => ({ ...x, languages: toggle(x.languages, l) }))} />{l === "en" ? "English" : "Español"}</label>))}</div></fieldset>
            <fieldset><legend className="text-sm text-slate-500">Accident types (none ticked = all)</legend>
              {PRACTICES.map((p) => (
                <label key={p.slug} className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5" checked={f.accidentTypes.includes(p.slug)} onChange={() => setF((x) => ({ ...x, accidentTypes: toggle(x.accidentTypes, p.slug) }))} />{p.name}</label>))}</fieldset>
            {text("cities", "Cities (comma separated; empty = all cities in those states)")}
            {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
            <div className="flex gap-2"><button disabled={!f.firm || f.states.length === 0 || f.languages.length === 0} className={btn}>Save</button>
              <button type="button" onClick={() => setOpen(false)} className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm">Cancel</button></div>
          </form>
        )}
        {!isAdmin && list !== null && <p className="text-xs text-slate-500">Only admins can add or pause attorney clients.</p>}
        {list === null && <p className="text-sm text-slate-500">Loading…</p>}
        {list?.length === 0 && <p className="text-sm text-slate-500">No attorney clients yet.</p>}
        <ul className="flex flex-col gap-2">{list?.map((a) => (
          <li key={a.id} className={card}>
            <div className="flex items-center justify-between gap-2"><b>{a.firm}</b>
              {isAdmin ? <button onClick={() => setActive(a, !a.active)} className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm">{a.active ? "Active" : "Paused"}</button> : <span className="text-sm text-slate-500">{a.active ? "Active" : "Paused"}</span>}</div>
            <div className="text-xs text-slate-500">{a.states.join(" ")} · {a.languages.join("/").toUpperCase()} · {a.accidentTypes.length ? a.accidentTypes.join(", ") : "all types"}{a.cities.length ? ` · ${a.cities.join(", ")}` : ""}</div>
            {(a.contactName || a.phone || a.email) && <div className="mt-1 text-sm">{[a.contactName, a.phone, a.email].filter(Boolean).join(" · ")}</div>}
          </li>))}</ul>
      </main>
    </div>
  );
}
