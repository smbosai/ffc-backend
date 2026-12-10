"use client";
import Link from "next/link";
import { useState } from "react";
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type Announcements, type KeyboardCoordinateGetter } from "@dnd-kit/core";
import { GripVertical, Scale } from "lucide-react";
import { toast } from "sonner";
import { ReferralCard } from "@/components/ReferralCard";
import { Age } from "@/components/LeadViews";
import { Sla } from "@/components/Sla";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/client";
import { moveError, REFER_BLOCK_TEXT, referBlock } from "@/lib/moves";
import { STATUSES, STATUS_LABEL, type Lead, type LeadStatus } from "@/lib/types";

function CardBody({ l, now, handle }: { l: Lead; now: number; handle?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-1 rounded-lg bg-card p-2 text-sm ring-1 ring-foreground/10">
      {handle}
      <Link href={`/leads/${l.id}`} className="min-w-0 flex-1 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span className="flex items-baseline justify-between gap-2"><span className="truncate font-medium">{l.name}</span><Age l={l} now={now} /></span>
        <span className="block text-xs text-muted-foreground">{[l.state || "State unknown", l.city, l.accidentType || "Type unknown"].filter(Boolean).join(" · ")}</span>
        <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">{l.language.toUpperCase()}
          {l.represented === "yes" && <Badge className="h-auto bg-amber-100 py-0.5 text-amber-900"><Scale />Has a lawyer</Badge>}</span>
        <Sla id={l.id} now={now} />
      </Link>
    </div>
  );
}

// The grip is the drag handle, so tapping a card still opens it and swiping still scrolls.
function Draggable({ l, now }: { l: Lead; now: number }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, isDragging } = useDraggable({ id: l.id });
  return (
    <li ref={setNodeRef} className={isDragging ? "opacity-40" : ""}>
      <CardBody l={l} now={now} handle={
        <button ref={setActivatorNodeRef} {...attributes} {...listeners} type="button" aria-label={`Move ${l.name}`} className="flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-muted"><GripVertical className="size-4" /></button>
      } />
    </li>
  );
}

function Column({ status, leads, now }: { status: LeadStatus; leads: Lead[]; now: number }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section ref={setNodeRef} aria-label={`${STATUS_LABEL[status]}, ${leads.length}`} className={`flex w-64 shrink-0 flex-col rounded-xl border bg-muted/40 ${isOver ? "border-primary bg-primary/5" : ""}`}>
      <h2 className="flex items-center justify-between px-3 py-2 text-sm font-semibold">{STATUS_LABEL[status]}<span className="font-mono text-xs font-normal text-muted-foreground">{leads.length}</span></h2>
      <ul className="flex max-h-[calc(100svh-12rem)] min-h-40 flex-col gap-2 overflow-y-auto p-2 pt-0.5">{leads.map((l) => <Draggable key={l.id} l={l} now={now} />)}</ul>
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
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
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

  async function move(l: Lead, to: LeadStatus) {
    if (l.status === to) return;
    if (to === "sent_to_attorney" && l.status !== "signed") {
      const block = referBlock(l);
      if (block) toast.error(REFER_BLOCK_TEXT[block]);
      else setReferring(l); // the card moves only if the referral is recorded
      return;
    }
    const why = moveError(l, to);
    if (why) { toast.error(why); return; }
    onLocalStatus(l.id, to); // optimistic
    const res = await api<{ message?: string }>(`/api/v1/leads/${l.id}`, { method: "PATCH", body: JSON.stringify({ status: to }) }).catch(() => null);
    if (res?.status !== 200) { onLocalStatus(l.id, l.status); toast.error(res?.data.message ?? "Could not move the lead. Try again."); }
    reload();
  }

  const dragged = leads.find((l) => l.id === active);
  return (
    <>
      <DndContext id="lead-board" sensors={sensors} accessibility={{ announcements }}
        onDragStart={({ active: a }) => setActive(String(a.id))} onDragCancel={() => setActive(null)}
        onDragEnd={({ active: a, over }) => { setActive(null); const l = leads.find((x) => x.id === a.id); if (l && over) void move(l, over.id as LeadStatus); }}>
        <div className="flex gap-3 overflow-x-auto pb-2">
          {STATUSES.map((s) => <Column key={s} status={s} leads={leads.filter((l) => l.status === s)} now={now} />)}
        </div>
        <DragOverlay>{dragged ? <CardBody l={dragged} now={now} /> : null}</DragOverlay>
      </DndContext>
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
