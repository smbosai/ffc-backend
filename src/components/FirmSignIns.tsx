"use client";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api } from "@/lib/client";

type Member = { id: string; name: string; email: string; role: string; active: boolean; twoFactor: boolean };

/** Admin: who signs in for this firm, and the reset for someone who lost their phone and backup codes. */
export function FirmSignIns({ firmId }: { firmId: string }) {
  const [members, setMembers] = useState<Member[]>([]);
  const load = useCallback(async () => setMembers((await api<{ members?: Member[] }>(`/api/v1/attorneys/${firmId}/members`)).data.members ?? []), [firmId]);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
  if (!members.length) return null;
  return (
    <Card size="sm"><CardContent className="flex flex-col gap-2">
      <h2 className="font-semibold">Firm sign-ins</h2>
      <ul className="flex flex-col divide-y">{members.map((m) => (
        <li key={m.id} className="flex items-center gap-2 py-2 text-sm">
          <div className="mr-auto min-w-0"><p className="truncate font-medium">{m.name}{m.active ? "" : " (deactivated)"}</p><p className="truncate text-xs text-muted-foreground">{m.email} · {m.twoFactor ? "Two-step sign-in set up" : "Not set up yet"}</p></div>
          {m.twoFactor && <Button variant="outline" className="min-h-11" onClick={async () => {
            if (!confirm(`Remove two-step sign-in for ${m.name}? Only after checking it is really them asking. They are signed out and must set it up again.`)) return;
            await api(`/api/v1/attorneys/${firmId}/members/${m.id}/reset-two-factor`, { method: "POST" });
            await load();
          }}>Reset two-step</Button>}
        </li>))}</ul>
    </CardContent></Card>
  );
}
