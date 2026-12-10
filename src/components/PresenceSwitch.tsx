"use client";
import { useEffect, useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api, getToken } from "@/lib/client";
import { PRESENCE, PRESENCE_LABEL, type Presence } from "@/lib/phone/types";
import { cn } from "@/lib/utils";

/** Fired after any change, so every copy of the switch (and the phone screen) re-reads it. */
export const PRESENCE_EVENT = "ffc-presence";
const DOT: Record<Presence, string> = { available: "bg-emerald-600", busy: "bg-red-600", away: "bg-neutral-400" };

export function PresenceSwitch({ className }: { className?: string }) {
  const [p, setP] = useState<Presence | null>(null);
  useEffect(() => {
    const read = () => { if (getToken()) void api<{ presence?: Presence }>("/api/v1/phone/presence").then((r) => setP(r.status === 200 ? r.data.presence! : null)); };
    read();
    window.addEventListener(PRESENCE_EVENT, read);
    return () => window.removeEventListener(PRESENCE_EVENT, read);
  }, []);
  if (!p) return null; // not staff, or no phone system here
  return (
    <ToggleGroup type="single" variant="outline" spacing={0} value={p} aria-label="Your phone status" className={className}
      onValueChange={(v) => { if (v) void api("/api/v1/phone/presence", { method: "PUT", body: JSON.stringify({ presence: v }) }).then(() => window.dispatchEvent(new Event(PRESENCE_EVENT))); }}>
      {PRESENCE.map((v) => (
        <ToggleGroupItem key={v} value={v} className="h-9 flex-auto gap-1.5 px-2.5 text-xs pointer-coarse:h-11 max-md:h-11">
          <span aria-hidden className={cn("size-2 rounded-full", p === v ? DOT[v] : "border border-neutral-400")} />{PRESENCE_LABEL[v]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
