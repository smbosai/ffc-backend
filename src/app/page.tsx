"use client";
import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PhoneCall, SlidersHorizontal } from "lucide-react";
import { FilterPanel } from "@/components/FilterPanel";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { api, clearToken, getToken } from "@/lib/client";
import { applyFilters, fromQuery, sourcePage, toQuery, type Filters } from "@/lib/lead-filters";
import type { Lead } from "@/lib/types";

export default function Page() {
  return <Suspense><Inbox /></Suspense>;
}

function Inbox() {
  const router = useRouter();
  const query = useSearchParams().toString();
  const filters = useMemo(() => fromQuery(new URLSearchParams(query)), [query]);
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [search, setSearch] = useState("");
  const [sheet, setSheet] = useState(false);

  const load = useCallback(async () => {
    const { status, data } = await api<{ leads: Lead[] }>("/api/v1/leads");
    if (status === 401) { clearToken(); router.replace("/sign-in"); return; }
    setLeads(data.leads ?? []);
  }, [router]);

  useEffect(() => {
    if (!getToken()) { router.replace("/sign-in"); return; }
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
    const refresh = () => void load();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [load, router]);

  const shown = applyFilters(leads ?? [], filters, search);
  const nextNew = shown.filter((l) => l.status === "new").at(-1); // the list is newest first: this one has waited longest
  const apply = (f: Filters) => { const q = toQuery(f); router.replace(q ? `/?${q}` : "/", { scroll: false }); setSheet(false); };
  const panel = <FilterPanel key={query} value={filters} search={search} onSearch={setSearch} onApply={apply} sources={(leads ?? []).map(sourcePage).filter(Boolean)} />;

  return (
    <div className="flex min-h-svh flex-1">
      <aside className="sticky top-0 hidden h-svh w-60 shrink-0 overflow-y-auto border-r p-4 lg:block">{panel}</aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="pt-safe sticky top-0 z-10 border-b bg-background">
          <div className="flex min-h-14 items-center gap-2 px-3 md:px-4">
            <SidebarTrigger aria-label="Menu" />
            <h1 className="mr-auto text-sm text-muted-foreground">{leads === null ? "Loading…" : `${shown.length} ${shown.length === 1 ? "lead" : "leads"}`}</h1>
            <Sheet open={sheet} onOpenChange={setSheet}>
              <SheetTrigger asChild><Button variant="outline" className="h-9 lg:hidden"><SlidersHorizontal />Filters</Button></SheetTrigger>
              <SheetContent side="left" className="overflow-y-auto p-4" aria-describedby={undefined}><SheetTitle className="sr-only">Filters</SheetTitle>{panel}</SheetContent>
            </Sheet>
            {nextNew && <Button asChild className="h-9"><Link href={`/leads/${nextNew.id}`}><PhoneCall />Next new lead</Link></Button>}
          </div>
        </header>
        <main className="pb-safe p-3 pb-16 md:p-4">
          {leads !== null && shown.length === 0 && <p className="text-sm text-muted-foreground">No leads match.</p>}
          <ul className="grid gap-3 xl:grid-cols-2">
            {shown.map((l) => (
              <li key={l.id}>
                <Link href={`/leads/${l.id}`} className="flex min-h-16 flex-col gap-1 rounded-xl p-3 ring-1 ring-foreground/10 hover:bg-muted/50">
                  <span className="flex items-center justify-between gap-2"><span className="font-medium">{l.name}</span><StatusBadge status={l.status} /></span>
                  <span className="text-sm text-muted-foreground">{l.accidentType || "Type unknown"} · {[l.city, l.state].filter(Boolean).join(", ") || "Place unknown"} · {l.language.toUpperCase()}</span>
                </Link>
              </li>
            ))}
          </ul>
        </main>
      </div>
    </div>
  );
}
