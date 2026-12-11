"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import type { SealedProof } from "@/lib/types";

type Data = { check: "ok" | "mismatch" | "none"; proofs: SealedProof[] };
const CHECK = { ok: "Verified: the records match their seals and the audit log.", mismatch: "WARNING: a record does NOT match its seal or the audit log. Do not rely on this certificate.", none: "No consent record: this lead was saved before records were kept." };

export default function Page() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [full, setFull] = useState(false);
  useEffect(() => {
    void api<Data>(`/api/v1/leads/${id}/consent`).then((r) => (r.status === 200 ? setData(r.data) : setFailed(true)));
  }, [id]);
  return (
    <main className="pb-safe pt-safe mx-auto flex w-full max-w-2xl flex-col gap-3 p-3">
      <div className="flex flex-wrap items-center gap-4 print:hidden">
        <Link href={`/leads/${id}`} className="flex min-h-11 items-center text-sm underline">← Lead</Link>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} /> Include every submitted answer (for a dispute)</label>
        <button type="button" className="min-h-11 text-sm underline" onClick={() => window.print()}>Print or save as PDF</button>
      </div>
      <h1 className="text-lg font-bold">Consent certificate</h1>
      <p className="text-sm">FaultFreeClaims (not a law firm)</p>
      {failed && <p className="text-sm">Could not load the record. Sign in again.</p>}
      {data && <p className="text-sm font-semibold">{CHECK[data.check]}</p>}
      {data?.proofs.map(({ record: r, hash, pii = {} }) => (
        <section key={hash} className="rounded-xl border p-3 text-sm">
          <h2 className="font-semibold">{r.kind === "consent" ? "Consent" : "Answers added later"}</h2>
          <dl className="grid grid-cols-[9rem_1fr] gap-x-2 gap-y-1 break-all">
            {([["When", r.at], ["Channel", r.channel], ["Form", r.formId], ["Page", r.pageUrl], ["Language", r.language], ...["name", "phone", "email"].map((k) => [k[0].toUpperCase() + k.slice(1), pii[k] ?? (r.piiHashes[k] && "removed on request")]), ["IP (hashed)", r.ipHash || r.ipNote], ["Browser", r.userAgentFamily], ["Wording version", r.consentVersion], ["Note", r.piiNote], ["Record SHA-256", hash], ["Follows record", r.previous]] as [string, string | undefined][])
              .filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}
          </dl>
          {r.kind === "consent" && <p className="mt-2">“{r.consentText}”</p>}
          {r.consentVersion.includes("draft") && <p className="mt-1 font-semibold">DRAFT wording, not approved by counsel.</p>}
          {full && <dl className="mt-2 grid grid-cols-[9rem_1fr] gap-x-2 break-all">{Object.entries({ ...r.answers, ...pii }).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}</dl>}
        </section>
      ))}
    </main>
  );
}
