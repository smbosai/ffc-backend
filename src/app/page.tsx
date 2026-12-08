"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, clearToken, getToken } from "@/lib/client";
import { STATUSES, STATUS_LABEL, type Lead } from "@/lib/types";
import { PRACTICES, STATES } from "@/lib/practices";
import { StatusBadge } from "@/components/StatusBadge";

const sel = "min-h-11 rounded-lg border border-slate-300 bg-white px-2 text-sm";

export default function Inbox() {
  const router = useRouter();
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [f, setF] = useState({ status: "", state: "", practice: "", language: "" });
  const [isAdmin, setIsAdmin] = useState(false);

  const load = useCallback(async () => {
    const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
    const { status, data } = await api<{ leads: Lead[] }>(`/api/v1/leads?${q}`);
    if (status === 401) { clearToken(); router.replace("/sign-in"); return; }
    setLeads(data.leads ?? []);
    setIsAdmin((await api<{ role?: string }>("/api/v1/me")).data.role === "admin");
  }, [f, router]);

  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
  }, [load, router]);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLSelectElement>) => setF((s) => ({ ...s, [k]: e.target.value }));

  return (
    <div className="flex flex-1 flex-col">
      <header className="pt-safe sticky top-0 z-10 bg-[#0f3d5e] text-white">
        <div className="flex min-h-14 items-center justify-between px-4">
          <h1 className="text-lg font-bold">Lead inbox</h1>
          <div className="flex items-center"><Link href="/attorneys" className="flex min-h-11 items-center px-2 text-sm underline">Attorneys</Link>
            {isAdmin && <Link href="/staff" className="flex min-h-11 items-center px-2 text-sm underline">Staff</Link>}
            <Link href="/account/password" className="flex min-h-11 items-center px-2 text-sm underline">Password</Link>
            <button onClick={() => { clearToken(); router.replace("/sign-in"); }} className="min-h-11 px-2 text-sm underline">Sign out</button></div>
        </div>
      </header>
      <div className="grid grid-cols-2 gap-2 p-3">
        <select aria-label="Status" value={f.status} onChange={set("status")} className={sel}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <select aria-label="State" value={f.state} onChange={set("state")} className={sel}>
          <option value="">All states</option>
          {STATES.map((s) => <option key={s}>{s}</option>)}
        </select>
        <select aria-label="Accident type" value={f.practice} onChange={set("practice")} className={sel}>
          <option value="">All types</option>
          {PRACTICES.map((p) => <option key={p.slug} value={p.slug}>{p.name}</option>)}
        </select>
        <select aria-label="Language" value={f.language} onChange={set("language")} className={sel}>
          <option value="">Any language</option>
          <option value="en">English</option>
          <option value="es">Español</option>
        </select>
      </div>
      <ul className="flex flex-col gap-2 px-3 pb-safe pb-6">
        {leads === null && <li className="p-4 text-sm text-slate-500">Loading…</li>}
        {leads?.length === 0 && <li className="p-4 text-sm text-slate-500">No leads match.</li>}
        {leads?.map((l) => (
          <li key={l.id}>
            <Link href={`/leads/${l.id}`} className="flex min-h-16 flex-col gap-1 rounded-xl bg-white p-3 shadow-sm active:bg-slate-100">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{l.name}</span>
                <StatusBadge status={l.status} />
              </div>
              <span className="text-sm text-slate-600">{l.accidentType} · {[l.city, l.state].filter(Boolean).join(", ") || "—"} · {l.language.toUpperCase()}</span>
              <span className="text-xs text-slate-500">{new Date(l.createdAt).toLocaleString()}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
