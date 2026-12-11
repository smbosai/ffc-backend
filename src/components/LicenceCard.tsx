"use client";
import { useCallback, useEffect, useState } from "react";
import { EMPTY_LICENCE, LicenceFields, type LicenceDraft } from "@/components/LicenceFields";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { api } from "@/lib/client";
import { pullsBack, REVOKE_REASONS, severity, type Licence, type LicenceState, type RevokeReason } from "@/lib/licences";

type Row = Licence & { status: LicenceState };

/** The firm page: a checked license for each state it covers. A state without one that counts gets no leads. */
export function LicenceCard({ firmId, states, canEdit, onSaved }: { firmId: string; states: string[]; canEdit: boolean; onSaved: () => void }) {
  const [list, setList] = useState<Row[] | null>(null);
  const [open, setOpen] = useState<{ state: string; mode: "record" | "revoke" } | null>(null);
  const [draft, setDraft] = useState<LicenceDraft>(EMPTY_LICENCE);
  const [reason, setReason] = useState<RevokeReason>("lapsed");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState("");
  const load = useCallback(async () => { const r = await api<{ licences?: Row[] }>(`/api/v1/attorneys/${firmId}/licences`); setList(r.status === 200 ? r.data.licences ?? [] : null); }, [firmId]);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount
  if (!list) return null; // not on sample data

  const show = (state: string, mode: "record" | "revoke") => { setOpen({ state, mode }); setDraft(EMPTY_LICENCE); setNote(""); setReason("lapsed"); setMsg(""); };
  async function post(body: object, error: string) {
    const r = await api<{ withdrawn?: number; rerouted?: number }>(`/api/v1/attorneys/${firmId}/licences`, { method: "POST", body: JSON.stringify(body) });
    if (r.status >= 300) { setMsg(error); return; }
    setOpen(null); setMsg(""); await load(); onSaved();
    const { withdrawn = 0, rerouted = 0 } = r.data;
    const revoked = (body as { revoke?: { reason: RevokeReason } }).revoke;
    setDone(!revoked || !pullsBack(revoked.reason) ? "" : !withdrawn ? "No leads to take back."
      : `Leads taken back: ${withdrawn}. Sent to another firm: ${rerouted}.${withdrawn > rerouted ? ` Waiting for staff: ${withdrawn - rerouted}.` : ""}`);
  }

  return (
    <Card size="sm"><CardContent className="flex flex-col gap-2">
      <h2 className="font-semibold">Bar licenses</h2>
      {states.length === 0 && <p className="text-sm text-muted-foreground">No states covered yet.</p>}
      {states.map((s) => {
        const l = list.find((x) => x.state === s);
        const mode = open?.state === s ? open.mode : null;
        return (
          <div key={s} className="flex flex-col gap-2 border-t pt-2 text-sm first:border-t-0">
            <p><b>{s}</b> · {l ? <>{l.holder} · <span className="font-mono">{l.number}</span> · verified {l.verifiedOn} via {l.via}{l.reverifyBy ? ` · re-verify by ${l.reverifyBy}` : ""}</> : <span className="text-red-700">No license recorded: no leads from {s}.</span>}</p>
            {l?.status === "revoked" && <p className="text-red-700">Revoked ({REVOKE_REASONS[l.revoked!.reason]}){l.revoked!.note ? `: ${l.revoked!.note}` : ""}. No leads from {s}.</p>}
            {l?.status === "expired" && <p className="text-red-700">The re-verify date has passed. No leads from {s}.</p>}
            {l?.status === "due" && <p className="text-amber-800">Check it again soon: leads from {s} stop after {l.reverifyBy}.</p>}
            {canEdit && mode === "record" && <>
              <LicenceFields state={s} value={draft} onChange={setDraft} />
              <div className="flex gap-2"><Button className="min-h-11 px-4" onClick={() => void post({ ...draft, state: s }, "Fill in the holder, number, the date checked (not in the future) and where you checked. A re-verify date cannot be in the past.")}>Save {s} license</Button><Button variant="outline" className="min-h-11" onClick={() => setOpen(null)}>Cancel</Button></div>
            </>}
            {canEdit && mode === "revoke" && <>
              <NativeSelect aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value as RevokeReason)} className="[&>select]:min-h-11">
                {Object.entries(REVOKE_REASONS).map(([k, v]) => <NativeSelectOption key={k} value={k}>{v}</NativeSelectOption>)}</NativeSelect>
              <Input aria-label="Note" placeholder={reason === "other" ? "What happened (required)" : "Note (optional)"} value={note} onChange={(e) => setNote(e.target.value)} className="min-h-11 text-base" />
              <p className={pullsBack(reason) ? "text-red-700" : "text-muted-foreground"}>New leads from {s} stop at once. {pullsBack(reason) ? "Unsigned leads the firm holds there are taken back now and credited. With auto-assign on they go to another licensed firm; otherwise they wait for staff. This cannot be undone. Signed cases stay and appear under Follow-ups." : "Leads the firm already has stay with it and appear under Follow-ups."}</p>
              <div className="flex gap-2"><Button variant="destructive" className="min-h-11 px-4" onClick={() => void post({ revoke: { state: s, reason, note } }, "Could not revoke. A note is required for Other.")}>Revoke {s} license</Button><Button variant="outline" className="min-h-11" onClick={() => setOpen(null)}>Cancel</Button></div>
            </>}
            {canEdit && !mode && <div className="flex flex-wrap gap-2">
              <Button variant="outline" className="min-h-11" onClick={() => show(s, "record")}>{l ? "Replace" : "Record"} {s} license</Button>
              {l && (l.status !== "revoked" || severity(l.revoked!.reason) < 2) && <Button variant="outline" className="min-h-11" onClick={() => show(s, "revoke")}>Revoke…</Button>}
            </div>}
          </div>
        );
      })}
      {done && <p role="status" className="text-sm">{done}</p>}
      {msg && <p role="status" className="text-sm text-red-700">{msg}</p>}
    </CardContent></Card>
  );
}
