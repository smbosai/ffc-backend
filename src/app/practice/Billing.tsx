"use client";
import { useCallback, useEffect, useState } from "react";
import { LedgerList, type LedgerRow } from "@/components/LedgerList";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { practiceApi } from "./client";

type Version = { version: number; effectiveOn: string; current: boolean; text: string; hash: string; acceptedAt: string | null };

/** Owners: the terms in force (and any coming), accepting them, and the firm's own charges. */
export function Billing({ onAccepted }: { onAccepted: () => Promise<void> }) {
  const [data, setData] = useState<{ versions: Version[]; ledger: LedgerRow[] } | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => { const r = await practiceApi<{ versions: Version[]; ledger: LedgerRow[] }>("/billing"); if (r.status === 200) setData(r.data); }, []);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount
  if (!data) return <p className="p-2 text-sm text-muted-foreground">Loading…</p>;

  async function accept(v: Version) {
    const r = await practiceApi("/billing", { method: "POST", body: JSON.stringify({ version: v.version, hash: v.hash }) });
    setMsg(r.status === 200 ? "" : "That did not work. Reload and read the terms again.");
    await load(); await onAccepted();
  }

  return (
    <div className="flex flex-col gap-3">
      {data.versions.length === 0 && <p className="text-sm text-muted-foreground">No terms yet. FaultFreeClaims will publish them.</p>}
      {data.versions.map((v) => (
        <Card key={v.version} size="sm"><CardContent className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Terms version {v.version}</h2><Badge variant="secondary">{v.current ? "In force" : `From ${v.effectiveOn}`}</Badge></div>
          <p className="text-sm whitespace-pre-line text-muted-foreground">{v.text}</p>
          {v.acceptedAt ? <p className="text-sm">Accepted {new Date(v.acceptedAt).toLocaleString()}.</p> : <Button className="min-h-11 self-start px-4" onClick={() => void accept(v)}>Accept terms</Button>}
        </CardContent></Card>
      ))}
      {msg && <p role="status" className="text-sm text-red-700">{msg}</p>}
      <Card size="sm"><CardContent className="flex flex-col gap-2"><h2 className="font-semibold">Charges</h2><LedgerList rows={data.ledger} /></CardContent></Card>
    </div>
  );
}
