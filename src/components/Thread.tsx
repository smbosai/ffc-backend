"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type ThreadMessage = { seq: number; from: "ffc" | "firm" | "system"; author: string; body: string; at: string };

/** A referral's messages, shown as plain text only (never HTML or links). `onSend` returns an error to show, or "". */
export function Thread({ messages, mine, onSend }: { messages: ThreadMessage[]; mine: "ffc" | "firm"; onSend?: (body: string) => Promise<string> }) {
  const [body, setBody] = useState("");
  const [msg, setMsg] = useState("");
  return (
    <div className="flex flex-col gap-2">
      {messages.length === 0 && <p className="text-sm text-muted-foreground">No messages yet.</p>}
      <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">{messages.map((m) => (
        <li key={m.seq} className={`max-w-[85%] rounded-lg p-2 text-sm ${m.from === "system" ? "self-center bg-amber-50 text-amber-900" : m.from === mine ? "self-end bg-primary/10" : "self-start bg-muted"}`}>
          <p className="whitespace-pre-wrap break-words">{m.body}</p>
          <p className="text-xs text-muted-foreground">{m.from === "ffc" && mine === "ffc" ? "FFC" : m.author} · {new Date(m.at).toLocaleString()}</p>
        </li>))}</ul>
      {onSend && (
        <form className="flex flex-col gap-1" onSubmit={(e) => { e.preventDefault(); if (body.trim()) void onSend(body).then((err) => { setMsg(err); if (!err) setBody(""); }); }}>
          <div className="flex gap-2">
            <Input aria-label="Message" placeholder="Write a message" maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} className="min-h-11 text-base" />
            <Button type="submit" className="min-h-11" disabled={!body.trim()}>Send</Button>
          </div>
          <p className="text-xs text-muted-foreground">Don&apos;t repeat the person&apos;s phone, email or other contact details here.</p>
          {msg && <p role="status" className="text-sm text-red-700">{msg}</p>}
        </form>
      )}
    </div>
  );
}
export const SEND_ERRORS: Record<string, string> = { has_contact: "Remove the person's phone or email from the message.", rate_limited: "Too many messages. Wait a few minutes.", closed: "This referral was withdrawn.", acknowledge_first: "Acknowledge the lead first." };
