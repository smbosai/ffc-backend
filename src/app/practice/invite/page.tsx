"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PRACTICE_KEY } from "../client";
import { Enrol } from "../TwoStep";

// The one-time token is in the #fragment, which browsers never send to the server or put in its logs.
export default function Invite() {
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState(false);
  const router = useRouter();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/v1/practice/invites/accept", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: location.hash.slice(1), password }) });
    if (res.status === 201) {
      const { token } = (await res.json()) as { token?: string };
      history.replaceState(null, "", location.pathname);
      if (!token) { router.push("/practice"); return; } // with a database: sign in, which sets up two-step sign-in
      localStorage.setItem(PRACTICE_KEY, token); // can only set up two-step sign-in
      setDone(true); return;
    }
    setMsg(res.status === 410 ? "This invite has expired or was already used. Ask for a new one." : res.status === 422 ? "Use at least 12 characters." : "That did not work. Try again later.");
  }
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-3 px-6">
      <h1 className="text-2xl font-bold">{done ? "One more step" : "Set your password"}</h1>
      {done ? <Enrol onDone={async () => router.push("/practice")} /> : (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Input aria-label="New password" type="password" autoComplete="new-password" minLength={12} required placeholder="At least 12 characters" value={password} onChange={(e) => setPassword(e.target.value)} className="min-h-11 text-base" />
          {msg && <p role="alert" className="text-sm text-red-700">{msg}</p>}
          <Button type="submit" className="min-h-11">Create account</Button>
        </form>
      )}
    </main>
  );
}
