import { Badge } from "@/components/ui/badge";

export type LedgerRow = { id: string; ref: string; type: "lead_fee" | "signed_fee" | "credit" | "adjustment"; amountCents: number; termsVersion: number; status: "accrued" | "disputed" | "void"; at: string; policy?: string; dispute?: { note: string; resolution: string; resolutionNote: string } | null; invoiced?: boolean };
const NAME = { lead_fee: "Lead fee", signed_fee: "Signed case fee", credit: "Credit", adjustment: "Adjustment" };
export const dollars = (cents: number) => `${cents < 0 ? "-" : ""}$${(Math.abs(cents) / 100).toFixed(2)}`;

export function LedgerList({ rows, action }: { rows: LedgerRow[]; action?: (r: LedgerRow) => React.ReactNode }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">No charges yet.</p>;
  const total = rows.filter((r) => r.status === "accrued" && !r.invoiced).reduce((n, r) => n + r.amountCents, 0);
  return (
    <div className="flex flex-col gap-1 text-sm">
      <ul className="flex flex-col divide-y">{rows.map((r) => (
        <li key={r.id} className="flex flex-col gap-1 py-2">
          <div className="flex items-baseline gap-2">
            <div className="mr-auto min-w-0"><p>{NAME[r.type]} {r.status !== "accrued" && <Badge variant="secondary">{r.status === "void" ? "Void" : "Disputed"}</Badge>}</p><p className="text-xs text-muted-foreground"><span className="font-mono">{r.ref}</span> · {new Date(r.at).toLocaleDateString()} · terms v{r.termsVersion}{r.invoiced ? " · invoiced" : ""}</p></div>
            <span className={`font-mono ${r.status !== "accrued" ? "text-muted-foreground" : ""} ${r.status === "void" ? "line-through" : ""}`}>{dollars(r.amountCents)}</span>
          </div>
          {r.policy && <p className="text-xs text-muted-foreground">Credited under FFC policy ({r.policy})</p>}
          {r.dispute && <p className="text-xs text-muted-foreground">Dispute: {r.dispute.note}{r.dispute.resolution ? ` · ${r.dispute.resolution}${r.dispute.resolutionNote ? `: ${r.dispute.resolutionNote}` : ""}` : " · waiting for FaultFreeClaims"}</p>}
          {action?.(r)}
        </li>))}</ul>
      <p className="flex justify-between border-t pt-2 font-semibold"><span>Not yet invoiced</span><span className="font-mono">{dollars(total)}</span></p>
    </div>
  );
}
