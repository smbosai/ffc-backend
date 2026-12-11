"use client";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { practiceApi } from "./client";

type Device = { id: string; label: string; createdAt: string; lastUsedAt: string; current: boolean };

/** Your own trusted devices. */
export function Devices() {
  const [list, setList] = useState<Device[] | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => { void practiceApi<{ devices?: Device[] }>("/devices").then((r) => setList(r.data.devices ?? [])); }, []);
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-muted-foreground">Devices that skip the code for 30 days. Your password is still needed.</p>
      {list?.length === 0 && <p>No trusted devices.</p>}
      <ul className="flex flex-col gap-2">{list?.map((d) => (
        <li key={d.id} className="rounded-xl p-3 ring-1 ring-foreground/10">
          <p className="font-medium">{d.label} {d.current && <Badge variant="secondary">This device</Badge>}</p>
          <p className="text-muted-foreground">Trusted {new Date(d.createdAt).toLocaleDateString()} · last sign-in {new Date(d.lastUsedAt).toLocaleDateString()}</p>
        </li>))}</ul>
      <Button variant="outline" className="min-h-11 self-start" onClick={async () => {
        const r = await practiceApi<{ devices?: Device[] }>("/devices", { method: "POST" });
        setList(r.data.devices ?? []); setMsg(r.status === 200 ? "Every other device is signed out." : "That did not work. Sign in again.");
      }}>Sign out other devices</Button>
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}
