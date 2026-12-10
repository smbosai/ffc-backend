"use client";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { PAUSE_REASONS } from "@/lib/receiving";

export const ReceivingBadge = ({ on }: { on: boolean }) => <Badge className={on ? "bg-emerald-100 text-emerald-900" : "bg-amber-100 text-amber-900"}>{on ? "Receiving" : "Paused"}</Badge>;

type Body = { on: boolean; reason?: string; note?: string; resumeOn?: string };

/** The switch. Turning OFF asks why first. `locked` = the viewer may not change it. */
export function ReceivingSwitch({ on, firm, locked, onChange }: { on: boolean; firm: string; locked?: boolean; onChange: (b: Body) => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [resumeOn, setResumeOn] = useState("");
  const [tomorrow, setTomorrow] = useState("");

  return (
    <>
      <Label className="flex min-h-11 items-center gap-2 font-normal">
        <Switch checked={on} disabled={locked} aria-label={`Receiving leads for ${firm}`} onCheckedChange={(v) => { if (v) { void onChange({ on: true }); return; } setTomorrow(new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)); setAsking(true); }} />
        Receiving leads: <b>{on ? "ON" : "OFF"}</b>
      </Label>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (!reason) return; setAsking(false); void onChange({ on: false, reason, note, resumeOn }); setReason(""); setNote(""); setResumeOn(""); }}>
            <DialogTitle>Stop sending leads to {firm}?</DialogTitle>
            <DialogDescription>No new leads go to this firm. Leads it has not acknowledged go back to routing now. Acknowledged leads stay with it.</DialogDescription>
            <Label className="flex flex-col items-stretch gap-1 font-normal">Reason
              <NativeSelect value={reason} onChange={(e) => setReason(e.target.value)} className="w-full [&>select]:min-h-11">
                <NativeSelectOption value="">Choose…</NativeSelectOption>
                {Object.entries(PAUSE_REASONS).map(([k, v]) => <NativeSelectOption key={k} value={k}>{v}</NativeSelectOption>)}
              </NativeSelect></Label>
            <Input aria-label="Note" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="min-h-11" />
            <Label className="flex flex-col items-stretch gap-1 font-normal">Resume on (optional)<Input type="date" min={tomorrow} value={resumeOn} onChange={(e) => setResumeOn(e.target.value)} className="min-h-11" /></Label>
            <div className="flex gap-2"><Button type="submit" className="min-h-11" disabled={!reason}>Turn off</Button><Button type="button" variant="outline" className="min-h-11" onClick={() => setAsking(false)}>Cancel</Button></div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
