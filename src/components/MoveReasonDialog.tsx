"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { MOVE_REASONS, releasesFirm } from "@/lib/moves";
import { STATUS_LABEL, type Lead, type LeadStatus } from "@/lib/types";

export type PendingMove = { lead: Lead; to: LeadStatus };

/** Asked before a lead is closed or taken back from a firm. */
export function MoveReasonDialog({ move, onCancel, onConfirm }: { move: PendingMove | null; onCancel: () => void; onConfirm: (m: PendingMove, reason: string, reasonNote: string) => void }) {
  return (
    <Dialog open={move !== null} onOpenChange={(o) => { if (!o) onCancel(); }}>
      <DialogContent>{move && <Form key={move.lead.id + move.to} move={move} onCancel={onCancel} onConfirm={onConfirm} />}</DialogContent>
    </Dialog>
  );
}

function Form({ move, onCancel, onConfirm }: { move: PendingMove; onCancel: () => void; onConfirm: (m: PendingMove, reason: string, reasonNote: string) => void }) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const takesBack = releasesFirm(move.lead.status, move.to);
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (reason) onConfirm(move, reason, note); }}>
      <DialogTitle>Move {move.lead.name} to {STATUS_LABEL[move.to]}?</DialogTitle>
      <DialogDescription>{takesBack ? "The firm holding this lead loses access to it now. This cannot be undone; sending it again takes a new referral." : "The lead leaves the active pipeline."}</DialogDescription>
      <Label className="flex flex-col items-start gap-1 font-normal">Reason
        <NativeSelect value={reason} onChange={(e) => setReason(e.target.value)} className="w-full [&>select]:min-h-11">
          <NativeSelectOption value="">Choose…</NativeSelectOption>
          {Object.entries(MOVE_REASONS).map(([k, v]) => <NativeSelectOption key={k} value={k}>{v}</NativeSelectOption>)}
        </NativeSelect></Label>
      <Input aria-label="Reason note" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="min-h-11" />
      <div className="flex gap-2">
        <Button type="submit" variant="destructive" className="min-h-11" disabled={!reason}>Move</Button>
        <Button type="button" variant="outline" className="min-h-11" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
