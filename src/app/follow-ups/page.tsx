"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { WarmCalls } from "@/components/WarmCalls";
import { dollars } from "@/components/LedgerList";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { api, clearToken, getToken } from "@/lib/client";

type Data = {
  unread: { leadId: string; referralId: string; firm: string; count: number }[];
  overdue: { leadId: string; referralId: string; firm: string; daysSinceAck: number; lastFirmAt: string | null; nudgedAt: string | null }[];
  disputes: { attorneyId: string; firm: string; ref: string; amountCents: number }[];
};
const rowLink = "flex min-h-11 items-center gap-2 text-sm underline-offset-2 hover:underline";

export default function FollowUps() {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [sort, setSort] = useState("age");
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const r = await api<Data>("/api/v1/followups");
    if (r.status === 401) { clearToken(); router.replace("/sign-in"); return; }
    if (r.status === 200) setData(r.data);
  }, [router]);
  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
  }, [load, router]);

  const late = [...(data?.overdue ?? [])].sort((a, b) => (sort === "firm" ? a.firm.localeCompare(b.firm) : 0) || b.daysSinceAck - a.daysSinceAck);
  async function ask(referralId: string) {
    const r = await api("/api/v1/followups", { method: "POST", body: JSON.stringify({ referralId }) });
    setMsg(r.status === 200 ? "Asked the firm for an update." : "Already asked in the last 24 hours, or the referral is closed.");
    await load();
  }

  return (
    <div className="flex flex-1 flex-col">
      <header className="pt-safe sticky top-0 z-10 border-b bg-background">
        <div className="flex min-h-14 items-center gap-2 px-2"><SidebarTrigger className="md:hidden" /><h1 className="text-lg font-bold">Follow-ups</h1></div>
      </header>
      <main className="pb-safe flex max-w-2xl flex-col gap-3 p-3 pb-8">
        <WarmCalls />
        {!data ? <p className="text-sm text-muted-foreground">Loading…</p> : <>
          <Card size="sm"><CardContent className="flex flex-col gap-1">
            <h2 className="font-semibold">New messages</h2>
            {data.unread.length === 0 && <p className="text-sm text-muted-foreground">Nothing unread.</p>}
            {data.unread.map((t) => <Link key={t.referralId} href={`/leads/${t.leadId}`} className={rowLink}><span className="mr-auto">{t.firm}</span><span>{t.count} new</span></Link>)}
          </CardContent></Card>
          <Card size="sm"><CardContent className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Updates overdue</h2>
              <NativeSelect aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)} className="[&>select]:min-h-11"><NativeSelectOption value="age">Oldest first</NativeSelectOption><NativeSelectOption value="firm">By firm</NativeSelectOption></NativeSelect></div>
            {late.length === 0 && <p className="text-sm text-muted-foreground">Every firm is up to date.</p>}
            <ul className="flex flex-col divide-y">{late.map((x) => (
              <li key={x.referralId} className="flex items-center gap-2 py-2">
                <Link href={`/leads/${x.leadId}`} className="mr-auto min-w-0 text-sm"><p className="truncate font-medium">{x.firm}</p><p className="text-xs text-muted-foreground">Acknowledged {x.daysSinceAck} days ago · {x.lastFirmAt ? `last heard ${new Date(x.lastFirmAt).toLocaleDateString()}` : "no update yet"}{x.nudgedAt ? " · asked" : ""}</p></Link>
                <Button variant="outline" className="min-h-11" onClick={() => void ask(x.referralId)}>Nudge</Button>
              </li>))}</ul>
            {msg && <p role="status" className="text-sm">{msg}</p>}
          </CardContent></Card>
          <Card size="sm"><CardContent className="flex flex-col gap-1">
            <h2 className="font-semibold">Disputed charges</h2>
            {data.disputes.length === 0 && <p className="text-sm text-muted-foreground">None. (Admins see disputed charges here.)</p>}
            {data.disputes.map((d) => <Link key={d.ref} href={`/attorneys/${d.attorneyId}`} className={rowLink}><span className="mr-auto">{d.firm} · <span className="font-mono">{d.ref}</span></span><span className="font-mono">{dollars(d.amountCents)}</span></Link>)}
          </CardContent></Card>
        </>}
      </main>
    </div>
  );
}
