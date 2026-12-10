import { Badge } from "@/components/ui/badge";
import { STATUS_LABEL, type LeadStatus } from "@/lib/types";

const tone: Record<LeadStatus, string> = {
  new: "bg-blue-100 text-blue-900",
  contacted: "bg-amber-100 text-amber-900",
  qualified: "bg-emerald-100 text-emerald-900",
  sent_to_attorney: "bg-violet-100 text-violet-900",
  signed: "bg-green-200 text-green-900",
  closed_lost: "bg-slate-200 text-slate-700",
};

export function StatusBadge({ status }: { status: LeadStatus }) {
  return <Badge className={`h-auto px-2.5 py-1 font-semibold ${tone[status]}`}>{STATUS_LABEL[status]}</Badge>;
}
