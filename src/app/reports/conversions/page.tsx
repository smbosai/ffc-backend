"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/client";
import type { EventKey, FileKind, Settings } from "@/lib/reports/conversions";

type Count = { event: EventKey; file: FileKind; ready: number; exported: number; beforeClick: number };
const LABEL: Record<EventKey, string> = { qualified: "Lead qualified", accepted: "Firm accepted", signed: "Case signed" };
const KEYS = Object.keys(LABEL) as EventKey[];

function save(text: string, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function Page() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [counts, setCounts] = useState<Count[]>([]);
  const [again, setAgain] = useState(false);
  const [msg, setMsg] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void api<{ settings: Settings; counts: Count[] }>("/api/v1/reports/conversions").then((r) => {
      if (r.status !== 200) return setFailed(true);
      setSettings(r.data.settings); setCounts(r.data.counts);
    });
  }, []);
  const total = (file: FileKind, key: "ready" | "exported") => counts.filter((c) => c.file === file).reduce((n, c) => n + c[key], 0);

  async function download(file: FileKind) {
    const r = await api<{ csv: string; count: number; counts: Count[] }>("/api/v1/reports/conversions", { method: "POST", body: JSON.stringify({ file, again }) });
    if (r.status !== 200) return setMsg("Could not make the file.");
    setCounts(r.data.counts); setAgain(false);
    if (!r.data.count) return setMsg("Nothing new to export.");
    save(r.data.csv, `ffc-conversions-${file}-${new Date().toISOString().slice(0, 10)}.csv`);
    setMsg(`${r.data.count} conversions exported.`);
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = await api("/api/v1/reports/conversions", { method: "PUT", body: JSON.stringify(settings) });
    setMsg(r.status === 200 ? "Settings saved." : "Use different names (letters, numbers, spaces) and plain amounts.");
  }

  return (
    <main className="pb-safe pt-safe mx-auto flex w-full max-w-2xl flex-col gap-4 p-3">
      <Link href="/" className="flex min-h-11 items-center text-sm underline">← Leads</Link>
      <h1 className="text-lg font-bold">Ad conversions</h1>
      <p className="text-sm text-muted-foreground">A file to upload to Google Ads, so it learns which ad clicks became good leads. It holds the ad click id, what happened, when, and a value. No names or contact details. Click ids are kept for 90 days. Delete the file once you have uploaded it.</p>
      {failed && <p role="alert" className="text-sm">Could not load this. Admins only, and not yet available with a database.</p>}
      {settings && <>
        <section>
          <h2 className="font-semibold">Ready to export</h2>
          <ul className="text-sm">{KEYS.map((k) => {
            const of = counts.filter((c) => c.event === k);
            return <li key={k} className="flex justify-between border-b py-2"><span>{LABEL[k]}</span><span className="tabular-nums">{of.reduce((n, c) => n + c.ready, 0)} new · {of.reduce((n, c) => n + c.exported, 0)} exported</span></li>;
          })}</ul>
          {counts.some((c) => c.beforeClick) && <p className="text-sm text-muted-foreground">Skipped: before click ({counts.reduce((n, c) => n + c.beforeClick, 0)}). These happened before the ad click on file, so the ad did not cause them.</p>}
        </section>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={again} onChange={(e) => setAgain(e.target.checked)} />Also include ones already exported</label>
        <Button className="min-h-11" onClick={() => void download("gclid")}>Download CSV ({again ? total("gclid", "ready") + total("gclid", "exported") : total("gclid", "ready")})</Button>
        {total("braid", "ready") + total("braid", "exported") > 0 && (
          <Card size="sm"><CardContent className="flex flex-col gap-2">
            <p className="text-sm">Some clicks (often from iPhones) have a GBRAID or WBRAID instead of a click id. Google&apos;s help does not give file columns for these, so check this second file against the current template in Google Ads before uploading it.</p>
            <Button variant="outline" className="min-h-11 self-start" onClick={() => void download("braid")}>Download GBRAID/WBRAID file ({again ? total("braid", "ready") + total("braid", "exported") : total("braid", "ready")})</Button>
          </CardContent></Card>
        )}
        {msg && <p role="status" className="text-sm">{msg}</p>}
        <form onSubmit={submit} className="flex flex-col gap-3">
          <h2 className="font-semibold">Names and values</h2>
          <p className="text-sm text-muted-foreground">Each name must match the conversion action in Google Ads exactly. Leave a value empty to send none.</p>
          {KEYS.map((k) => (
            <fieldset key={k} className="flex gap-2">
              <legend className="text-sm font-medium">{LABEL[k]}</legend>
              <Input aria-label={`${LABEL[k]}: conversion name`} value={settings[k].name} onChange={(e) => setSettings({ ...settings, [k]: { ...settings[k], name: e.target.value } })} className="min-h-11 flex-1 text-base" />
              <Input aria-label={`${LABEL[k]}: value in US dollars`} inputMode="decimal" placeholder="USD" value={settings[k].value} onChange={(e) => setSettings({ ...settings, [k]: { ...settings[k], value: e.target.value } })} className="min-h-11 w-24 text-base" />
            </fieldset>
          ))}
          <Button type="submit" variant="outline" className="min-h-11 self-start">Save</Button>
        </form>
      </>}
    </main>
  );
}
