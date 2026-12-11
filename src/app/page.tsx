"use client";
import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Kanban, LayoutGrid, Link2, List, PhoneCall, SlidersHorizontal, X } from "lucide-react";
import { FilterPanel } from "@/components/FilterPanel";
import { LeadBoard } from "@/components/LeadBoard";
import { callbackOrder } from "@/lib/value/lead-score";
import { LeadGrid, LeadTable } from "@/components/LeadViews";
import { RoutingContext } from "@/components/Sla";
import { Toaster } from "@/components/ui/sonner";
import type { Routing } from "@/lib/routing/router";
import { sampleLead } from "@/lib/routing/sample-leads";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { api, clearToken, getToken } from "@/lib/client";
import { applyFilters, fromQuery, sourcePage, toQuery, type Filters } from "@/lib/lead-filters";
import type { Lead } from "@/lib/types";

const VIEWS = ["grid", "list", "board"];
// The view is in the URL like the filters; the last one used is the default. The banner choice is per browser.
const pref = (k: string) => (typeof window === "undefined" ? null : localStorage.getItem(k));

type RoutingData = { autoAssign: boolean; records: Routing[]; stats: { n: number; median: number; p90: number } | null };

const secs = (s: number) => (s < 1 ? "under 1 s" : `${s} s`);

export default function Page() {
  return <Suspense><Inbox /></Suspense>;
}

function Inbox() {
  const router = useRouter();
  const params = useSearchParams();
  const query = params.toString();
  const view = [params.get("view"), pref("ffc-view"), "grid"].find((v) => v && VIEWS.includes(v))!;
  const filters = useMemo(() => fromQuery(new URLSearchParams(query)), [query]);
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [more, setMore] = useState<{ total: number; next: string | null }>({ total: 0, next: null });
  const [search, setSearch] = useState("");
  const [sheet, setSheet] = useState(false);
  const [banner, setBanner] = useState(() => pref("ffc-banner-filters") !== "off");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(t); }, []);

  const [routing, setRouting] = useState<RoutingData | null>(null);
  const records = useMemo(() => new Map((routing?.records ?? []).map((r) => [r.leadId, r])), [routing]);
  const load = useCallback(async () => {
    const { status, data } = await api<{ leads: Lead[]; total: number; next: string | null }>("/api/v1/leads");
    if (status === 401) { clearToken(); router.replace("/sign-in"); return; }
    setLeads(data.leads ?? []);
    setMore({ total: data.total ?? 0, next: data.next ?? null });
    const r = await api<Partial<RoutingData>>("/api/v1/routing");
    if (r.status === 200) setRouting(r.data as RoutingData);
    setNow(Date.now());
  }, [router]);

  async function loadMore() {
    const { status, data } = await api<{ leads: Lead[]; total: number; next: string | null }>(`/api/v1/leads?after=${more.next}`);
    if (status !== 200) return;
    setLeads((old) => [...(old ?? []), ...data.leads.filter((l) => !old?.some((o) => o.id === l.id))]);
    setMore({ total: data.total, next: data.next });
  }

  // Sample mode only: send a fake lead through the real intake and watch it get qualified and assigned.
  async function sendTestLead() {
    await api("/api/v1/leads", { method: "POST", body: JSON.stringify(sampleLead(routing?.records.length ?? 0)) });
    await load();
    setTimeout(() => void load(), 1500);
  }

  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
    const refresh = () => void load();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [load, router]);

  const shown = applyFilters(leads ?? [], filters, search);
  const nextNew = callbackOrder(shown, new Date(now))[0]; // deadline, then score x value; a long wait beats all
  const go = (f: Filters, v: string) => { const q = new URLSearchParams(toQuery(f)); q.set("view", v); router.replace(`/?${q}`, { scroll: false }); };
  const apply = (f: Filters) => { go(f, view); setSheet(false); };
  const panel = <FilterPanel key={query} value={filters} search={search} onSearch={setSearch} onApply={apply} sources={(leads ?? []).map(sourcePage).filter(Boolean)} />;

  return (
    <div className="flex min-h-svh flex-1">
      <aside className="sticky top-0 hidden h-svh w-60 shrink-0 overflow-y-auto border-r p-4 lg:block">{panel}</aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="pt-safe sticky top-0 z-10 border-b bg-background">
          <div className="flex min-h-14 items-center gap-2 px-3 md:px-4">
            <SidebarTrigger aria-label="Menu" />
            <h1 className="mr-auto text-sm text-muted-foreground">{leads === null ? "Loading…" : `${shown.length} ${shown.length === 1 ? "lead" : "leads"}${more.next ? ` · ${leads.length} of ${more.total} loaded` : ""}`}</h1>
            <Sheet open={sheet} onOpenChange={setSheet}>
              <SheetTrigger asChild><Button variant="outline" className="h-9 lg:hidden"><SlidersHorizontal /><span className="max-sm:sr-only">Filters</span></Button></SheetTrigger>
              <SheetContent side="left" className="overflow-y-auto p-4" aria-describedby={undefined}><SheetTitle className="sr-only">Filters</SheetTitle>{panel}</SheetContent>
            </Sheet>
            <ToggleGroup type="single" variant="outline" value={view} onValueChange={(v) => { if (v) { localStorage.setItem("ffc-view", v); go(filters, v); } }} aria-label="View">
              <ToggleGroupItem value="grid" aria-label="Grid view" title="Grid" className="size-9"><LayoutGrid /></ToggleGroupItem>
              <ToggleGroupItem value="list" aria-label="List view" title="List" className="size-9"><List /></ToggleGroupItem>
              <ToggleGroupItem value="board" aria-label="Board view" title="Board" className="size-9"><Kanban /></ToggleGroupItem>
            </ToggleGroup>
            {nextNew && <Button asChild className="h-9"><Link href={`/leads/${nextNew.id}`}><PhoneCall /><span className="max-sm:sr-only">Next new lead</span></Link></Button>}
          </div>
        </header>
        <main className="pb-safe p-3 pb-16 md:p-4">
          {leads !== null && shown.length === 0 && <p className="text-sm text-muted-foreground">No leads match.</p>}
          {banner && (
            <div className="mb-3 flex items-center gap-3 rounded-xl border border-dashed border-primary/40 bg-primary/5 p-2 pl-3 text-sm text-muted-foreground">
              <Link2 className="size-4 shrink-0 text-primary" />
              <p className="mr-auto"><strong className="text-foreground">Tip:</strong> applied filters are saved in the address bar, so you can bookmark or share a view.</p>
              <Button variant="ghost" size="icon" aria-label="Dismiss tip" onClick={() => { setBanner(false); localStorage.setItem("ffc-banner-filters", "off"); }}><X /></Button>
            </div>
          )}
          {routing?.autoAssign && (
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <p className="mr-auto text-muted-foreground">Submit → assigned:{" "}
                {routing.stats ? <span className="font-mono text-foreground">median {secs(routing.stats.median)} · p90 {secs(routing.stats.p90)} · {routing.stats.n} assigned</span> : "no leads routed yet"}
              </p>
              <Button variant="outline" className="h-9" onClick={() => void sendTestLead()}>Send test lead</Button>
            </div>
          )}
          <RoutingContext value={records}>
          {view === "board" ? <LeadBoard leads={shown} now={now} reload={() => void load()} onLocalStatus={(id, status) => setLeads((all) => all?.map((l) => (l.id === id ? { ...l, status } : l)) ?? all)} />
            : view === "list" ? <LeadTable leads={shown} now={now} /> : <LeadGrid leads={shown} now={now} />}
          {more.next && leads !== null && (
            <div className="flex flex-wrap items-center gap-3 py-2">
              <Button variant="outline" className="min-h-11" onClick={() => void loadMore()}>Load more</Button>
              <p role="status" className="text-sm text-muted-foreground">Showing the newest {leads.length} of {more.total}. Filters and search cover only these.</p>
            </div>
          )}
          </RoutingContext>
        </main>
      </div>
      <Toaster position="top-center" />
    </div>
  );
}
