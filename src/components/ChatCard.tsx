"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";

interface Chat { end: string | null; lang: string; transcript: { role: "ai" | "lead"; text: string }[] }

/** Staff only: the redacted web-chat transcript, if this lead used the chat. */
export function ChatCard({ leadId }: { leadId: string }) {
  const [chats, setChats] = useState<Chat[]>([]);
  useEffect(() => {
    void api<{ chats: Chat[] }>(`/api/v1/leads/${leadId}/chat`).then(({ status, data }) => { if (status === 200) setChats(data.chats); });
  }, [leadId]);
  if (!chats.length) return null;
  return (
    <section className="rounded-xl border p-4">
      {chats.map((c, i) => (
        <details key={i}>
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Chat transcript ({c.lang.toUpperCase()}, {c.end ?? "not finished"})</summary>
          <ol className="mt-2 space-y-2 text-sm">
            {c.transcript.map((m, j) => (
              <li key={j}><span className="font-semibold">{m.role === "ai" ? "Assistant" : "Person"}:</span> {m.text}</li>
            ))}
          </ol>
        </details>
      ))}
    </section>
  );
}
