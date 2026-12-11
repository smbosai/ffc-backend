"use client";
import { useCallback, useEffect, useState } from "react";
import { EMPTY_LICENCE, LicenceFields, type LicenceDraft } from "@/components/LicenceFields";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api } from "@/lib/client";

type Licence = LicenceDraft & { state: string };

/** The firm page: a checked licence for each state it covers. A state without one gets no leads. */
export function LicenceCard({ firmId, states, canEdit }: { firmId: string; states: string[]; canEdit: boolean }) {
  const [list, setList] = useState<Licence[] | null>(null);
  const [open, setOpen] = useState("");
  const [draft, setDraft] = useState(EMPTY_LICENCE);
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => { const r = await api<{ licences?: Licence[] }>(`/api/v1/attorneys/${firmId}/licences`); setList(r.status === 200 ? r.data.licences ?? [] : null); }, [firmId]);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount
  if (!list) return null; // not on sample data

  async function save(state: string) {
    const r = await api(`/api/v1/attorneys/${firmId}/licences`, { method: "POST", body: JSON.stringify({ ...draft, state }) });
    if (r.status !== 201) { setMsg("Fill in the holder, number, the date checked (not in the future) and where you checked."); return; }
    setOpen(""); setDraft(EMPTY_LICENCE); setMsg(""); await load();
  }

  return (
    <Card size="sm"><CardContent className="flex flex-col gap-2">
      <h2 className="font-semibold">Bar licenses</h2>
      {states.length === 0 && <p className="text-sm text-muted-foreground">No states covered yet.</p>}
      {states.map((s) => {
        const l = list.find((x) => x.state === s);
        return (
          <div key={s} className="flex flex-col gap-2 border-t pt-2 text-sm first:border-t-0">
            <p><b>{s}</b> · {l ? <>{l.holder} · <span className="font-mono">{l.number}</span> · verified {l.verifiedOn} via {l.via}</> : <span className="text-red-700">No license recorded: no leads from {s}.</span>}</p>
            {canEdit && (open === s ? <>
              <LicenceFields state={s} value={draft} onChange={setDraft} />
              <div className="flex gap-2"><Button className="min-h-11 px-4" onClick={() => void save(s)}>Save {s} license</Button><Button variant="outline" className="min-h-11" onClick={() => setOpen("")}>Cancel</Button></div>
            </> : <Button variant="outline" className="min-h-11 self-start" onClick={() => { setOpen(s); setDraft(EMPTY_LICENCE); setMsg(""); }}>{l ? "Replace" : "Record"} {s} license</Button>)}
          </div>
        );
      })}
      {msg && <p role="status" className="text-sm text-red-700">{msg}</p>}
    </CardContent></Card>
  );
}
