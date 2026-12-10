import { Badge } from "@/components/ui/badge";

export type LedgerRow = { ref: string; type: "lead_fee" | "signed_fee" | "credit"; amountCents: number; termsVersion: number; status: "accrued" | "void"; at: string };
const NAME = { lead_fee: "Lead fee", signed_fee: "Signed case fee", credit: "Credit" };
export const dollars = (cents: number) => `${cents < 0 ? "-" : ""}$${(Math.abs(cents) / 100).toFixed(2)}`;

export function LedgerList({ rows }: { rows: LedgerRow[] }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">No charges yet.</p>;
  const total = rows.filter((r) => r.status === "accrued").reduce((n, r) => n + r.amountCents, 0);
  return (
    <div className="flex flex-col gap-1 text-sm">
      <ul className="flex flex-col divide-y">{rows.map((r) => (
        <li key={`${r.ref}-${r.type}`} className="flex items-baseline gap-2 py-2">
          <div className="mr-auto min-w-0"><p>{NAME[r.type]} {r.status === "void" && <Badge variant="secondary">Void</Badge>}</p><p className="text-xs text-muted-foreground"><span className="font-mono">{r.ref}</span> · {new Date(r.at).toLocaleDateString()} · terms v{r.termsVersion}</p></div>
          <span className={`font-mono ${r.status === "void" ? "text-muted-foreground line-through" : ""}`}>{dollars(r.amountCents)}</span>
        </li>))}</ul>
      <p className="flex justify-between border-t pt-2 font-semibold"><span>Not yet invoiced</span><span className="font-mono">{dollars(total)}</span></p>
    </div>
  );
}
