"use client";
import { isTestLead } from "@/lib/test-lead";
import Link from "next/link";
import { useState } from "react";
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type Announcements, type KeyboardCoordinateGetter } from "@dnd-kit/core";
import { ArrowRightLeft, GripVertical, Scale } from "lucide-react";
import { toast } from "sonner";
import { ReferralCard } from "@/components/ReferralCard";
import { Age } from "@/components/LeadViews";
import { Sla } from "@/components/Sla";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MoveReasonDialog, type PendingMove } from "@/components/MoveReasonDialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/client";
import { ValueBadge } from "@/components/LeadValue";
import { moveError, needsReason, releasesFirm, REFER_BLOCK_TEXT, referBlock } from "@/lib/moves";
import { STATUSES, STATUS_LABEL, type Lead, type LeadStatus } from "@/lib/types";

function CardBody({ l, now, handle }: { l: Lead; now: number; handle?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-1 rounded-lg bg-card p-2 text-sm ring-1 ring-foreground/10">
      {handle}
      <Link href={`/leads/${l.id}`} className="min-w-0 flex-1 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span className="flex items-baseline justify-between gap-2"><span className="truncate font-medium">{l.name}</span><Age l={l} now={now} /></span>
        <span className="block text-xs text-muted-foreground">{[l.state || "State unknown", l.city, l.accidentType || "Type unknown"].filter(Boolean).join(" · ")}</span>
        <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">{l.language.toUpperCase()}
          {l.represented === "yes" && <Badge className="h-auto bg-amber-100 py-0.5 text-amber-900"><Scale />Has a lawyer</Badge>}
          {isTestLead(l) && <Badge className="h-auto bg-violet-100 py-0.5 text-violet-900">TEST</Badge>}
          {l.spamSuspect && <Badge className="h-auto bg-amber-100 py-0.5 text-amber-900">Possible spam</Badge>}
          {l.doNotContact && <Badge className="h-auto bg-red-100 py-0.5 text-red-900">{l.newAfterStop ? "Asked to stop before: new request" : "Do not contact"}</Badge>}
          {l.duplicateOf && <Badge className="h-auto bg-slate-200 py-0.5 text-slate-800">Duplicate</Badge>}
          {l.relatedTo && <Badge className="h-auto whitespace-normal bg-amber-100 py-0.5 text-amber-900">Related lead: check if same person</Badge>}<ValueBadge l={l} /></span>
        <Sla id={l.id} now={now} />
      </Link>
    </div>
  );
}

// The grip is the drag handle, so tapping a card still opens it and swiping still scrolls.
function Draggable({ l, now, onMove }: { l: Lead; now: number; onMove: (l: Lead, to: LeadStatus) => void }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, isDragging } = useDraggable({ id: l.id });
  return (
    <li ref={setNodeRef} className={isDragging ? "opacity-40" : ""}>
      <CardBody l={l} now={now} handle={
        <span className="flex shrink-0 flex-col gap-1">
        <button ref={setActivatorNodeRef} {...attributes} {...listeners} type="button" aria-label={`Move ${l.name}`} className="flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-muted"><GripVertical className="size-4" /></button>
        {/* The same moves without dragging, easier on a phone. */}
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={`Move ${l.name} to…`} title="Move to…" className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"><ArrowRightLeft className="size-4" /></DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {STATUSES.filter((s) => s !== l.status && (s === "sent_to_attorney" || !moveError(l, s))).map((s) => <DropdownMenuItem key={s} className="min-h-11" onSelect={() => onMove(l, s)}>{STATUS_LABEL[s]}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        </span>
      } />
    </li>
  );
}

function Column({ status, leads, now, onMove }: { status: LeadStatus; leads: Lead[]; now: number; onMove: (l: Lead, to: LeadStatus) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section ref={setNodeRef} aria-label={`${STATUS_LABEL[status]}, ${leads.length}`} className={`flex w-64 shrink-0 flex-col rounded-xl border bg-muted/40 ${isOver ? "border-primary bg-primary/5" : ""}`}>
      <h2 className="flex items-center justify-between px-3 py-2 text-sm font-semibold">{STATUS_LABEL[status]}<span className="font-mono text-xs font-normal text-muted-foreground">{leads.length}</span></h2>
      <ul className="flex max-h-[calc(100svh-12rem)] min-h-40 flex-col gap-2 overflow-y-auto p-2 pt-0.5">{leads.map((l) => <Draggable key={l.id} l={l} now={now} onMove={onMove} />)}</ul>
    </section>
  );
}

// Arrow keys jump a whole column at a time.
const byColumn: KeyboardCoordinateGetter = (event, { context, currentCoordinates }) => {
  if (event.code !== "ArrowLeft" && event.code !== "ArrowRight") return undefined;
  event.preventDefault();
  const cols = STATUSES.map((s) => context.droppableRects.get(s)).filter((r) => r !== undefined);
  const x = context.collisionRect?.left ?? currentCoordinates.x;
  const next = event.code === "ArrowRight" ? cols.find((r) => r.left > x + 20) : cols.filter((r) => r.left < x - 20).at(-1);
  return next ? { x: next.left + 8, y: next.top + 44 } : currentCoordinates;
};

/** Board by status. Moves go through the same API as everywhere else; the server has the final say. */
export function LeadBoard({ leads, now, onLocalStatus, reload }: { leads: Lead[]; now: number; onLocalStatus: (id: string, status: LeadStatus) => void; reload: () => void }) {
  const [active, setActive] = useState<string | null>(null);
  const [referring, setReferring] = useState<Lead | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [touch, setTouch] = useState(false);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: byColumn }),
  );
  const nameOf = (id: string | number) => leads.find((l) => l.id === id)?.name ?? "lead";
  const colOf = (id: string | number) => STATUS_LABEL[id as LeadStatus] ?? "";
  const announcements: Announcements = {
    onDragStart: ({ active: a }) => `Picked up ${nameOf(a.id)}.`,
    onDragOver: ({ active: a, over }) => (over ? `${nameOf(a.id)} is over ${colOf(over.id)}.` : undefined),
    onDragEnd: ({ active: a, over }) => (over ? `Dropped ${nameOf(a.id)} on ${colOf(over.id)}.` : `${nameOf(a.id)} was not moved.`),
    onDragCancel: ({ active: a }) => `Move cancelled. ${nameOf(a.id)} was not moved.`,
  };

  // `extra` carries the reason once the dialog has asked; `undoing` stops an Undo from offering another Undo.
  async function move(l: Lead, to: LeadStatus, extra?: { reason: string; reasonNote?: string }, undoing = false) {
    if (l.status === to) return;
    if (to === "sent_to_attorney" && l.status !== "signed") {
      const block = referBlock(l);
      if (block) toast.error(REFER_BLOCK_TEXT[block]);
      else setReferring(l); // the card moves only if the referral is recorded
      return;
    }
    const why = moveError(l, to);
    if (why) { toast.error(why); return; }
    if (needsReason(l.status, to) && !extra) { setPending({ lead: l, to }); return; } // a drag can overshoot, so ask
    onLocalStatus(l.id, to); // optimistic
    const res = await api<{ message?: string }>(`/api/v1/leads/${l.id}`, { method: "PATCH", body: JSON.stringify({ status: to, ...extra }) }).catch(() => null);
    if (res?.status !== 200) { onLocalStatus(l.id, l.status); toast.error(res?.data.message ?? "Could not move the lead. Try again."); }
    else if (releasesFirm(l.status, to)) toast.success(`${l.name} moved. The firm no longer has access.`); // access cannot be handed back by Undo
    else if (!undoing) toast.success(`${l.name} moved to ${STATUS_LABEL[to]}.`, { duration: 10_000, action: { label: "Undo", onClick: () => void move({ ...l, status: to }, l.status, needsReason(to, l.status) ? { reason: "mistake" } : undefined, true) } });
    reload();
  }

  const dragged = leads.find((l) => l.id === active);
  return (
    <>
      <DndContext id="lead-board" sensors={sensors} autoScroll={touch ? false : { acceleration: 2, threshold: { x: 0.08, y: 0.15 } }} /* on a phone it threw cards to the far column */ accessibility={{ announcements }}
        onDragStart={({ active: a, activatorEvent }) => { setActive(String(a.id)); setTouch(activatorEvent.type.startsWith("touch")); }} onDragCancel={() => setActive(null)}
        onDragEnd={({ active: a, over }) => { setActive(null); const l = leads.find((x) => x.id === a.id); if (l && over) void move(l, over.id as LeadStatus); }}>
        <div className="flex gap-3 overflow-x-auto pb-2">
          {STATUSES.map((s) => <Column key={s} status={s} leads={leads.filter((l) => l.status === s)} now={now} onMove={(l, to) => void move(l, to)} />)}
        </div>
        <DragOverlay>{dragged ? <CardBody l={dragged} now={now} /> : null}</DragOverlay>
      </DndContext>
      <MoveReasonDialog move={pending} onCancel={() => setPending(null)} onConfirm={(m, reason, reasonNote) => { setPending(null); void move(m.lead, m.to, { reason, reasonNote }); }} />
      <Dialog open={referring !== null} onOpenChange={(o) => { if (!o) setReferring(null); }}>
        <DialogContent className="max-h-[85svh] overflow-y-auto">
          <DialogTitle>Refer {referring?.name}</DialogTitle>
          <DialogDescription>The lead moves to {STATUS_LABEL.sent_to_attorney} only when the referral is recorded.</DialogDescription>
          {referring && <ReferralCard lead={referring} startOpen onCancel={() => setReferring(null)} onChanged={() => { setReferring(null); toast.success("Referral recorded."); reload(); }} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
