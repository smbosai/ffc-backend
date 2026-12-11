// Invoices in Postgres, with the sample-data rules (../billing/invoice-rules). Each change is one transaction.
// No payment provider is chosen, so nothing is sent outside and payment is recorded by an admin. When one is chosen,
// call it AFTER the commit (nothing inside a transaction may call out).
import { and, desc, eq, ne, sql } from "drizzle-orm";
import * as schema from "../../db/schema";
import { badCredit, badLine, monthly, pendingLines, today, total } from "../billing/invoice-rules";
import type { Invoice, Line } from "../billing/invoices";
import { BILLING_DEFAULTS } from "../billing/terms";
import type { Db } from "./firm";
import { firmCharges } from "./ledger";
import { termsRepo } from "./terms";

const { attorneys, auditEvents, charges, invoices } = schema;
type Row = typeof invoices.$inferSelect;
export type InvoiceResult = "ok" | "not_found" | "wrong_status" | "stale" | "bad_amount";
type Action = "invoice.drafted" | "invoice.changed" | "invoice.issued" | "invoice.paid" | "invoice.voided" | "invoice.credited";

const toInvoice = (r: Row): Invoice => ({
  id: r.id, attorneyId: r.attorneyId, firm: r.firm, period: r.period, number: r.number, status: r.status as Invoice["status"], lines: r.lines,
  createdAt: r.createdAt.toISOString(), issuedAt: r.issuedAt?.toISOString() ?? "", dueOn: r.dueOn, paidAt: r.paidAt?.toISOString() ?? "",
  voidReason: r.voidReason, externalId: "", creditNotes: r.creditNotes,
});
const audit = (tx: Db, i: Invoice, actor: string, action: Action, extra: Record<string, string> = {}) =>
  tx.insert(auditEvents).values({ leadId: null, actor, action, detail: { attorneyId: i.attorneyId, invoiceId: i.id, period: i.period, number: i.number, cents: String(total(i)), ...extra } });
const lock = (tx: Db, key: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);

export const listInvoices = async (db: Db, attorneyId?: string) =>
  (await db.select().from(invoices).where(attorneyId ? eq(invoices.attorneyId, attorneyId) : undefined).orderBy(desc(invoices.createdAt))).map(toInvoice);
export const invoiceById = async (db: Db, id: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [r] = await db.select().from(invoices).where(eq(invoices.id, id));
  return r ? toInvoice(r) : null;
};

export function draftInvoice(db: Db, attorneyId: string, period: string, actor: string): Promise<Invoice | "exists" | "nothing"> {
  return db.transaction(async (t) => {
    const tx = t as unknown as Db;
    await lock(tx, `invoices:${attorneyId}`);
    const [open] = await tx.select({ id: invoices.id }).from(invoices).where(and(eq(invoices.attorneyId, attorneyId), eq(invoices.period, period), ne(invoices.status, "void")));
    if (open) return "exists" as const;
    const terms = termsRepo(tx, attorneyId), versions = await terms.history(), agreed = new Map<number, string>();
    for (const v of versions) { const a = await terms.acceptance(v.version); if (a) agreed.set(v.version, a.at.toISOString().slice(0, 10)); }
    const rows = (await firmCharges(tx, attorneyId)).filter((c) => c.type !== "signed_fee") as Parameters<typeof pendingLines>[1];
    const invoiced = new Map((await tx.select({ id: charges.id, invoiceId: charges.invoiceId }).from(charges).where(eq(charges.attorneyId, attorneyId))).map((c) => [c.id, c.invoiceId ?? undefined]));
    const lines = pendingLines(monthly(versions, (v) => agreed.get(v), period), rows.map((c) => ({ ...c, invoiceId: invoiced.get(c.id) })), await listInvoices(tx, attorneyId), period);
    if (total({ lines }) <= 0) return "nothing" as const; // credits wait for something to set them against
    const [firm] = await tx.select({ firm: attorneys.firm }).from(attorneys).where(eq(attorneys.id, attorneyId));
    const i = toInvoice((await tx.insert(invoices).values({ attorneyId, firm: firm?.firm ?? "", period, lines }).returning())[0]);
    await claim(tx, i, i.lines, false);
    await audit(tx, i, actor, "invoice.drafted");
    return i;
  });
}

/** Mark what an invoice's lines have taken (or, with `undo`, put it all back up for billing). */
async function claim(tx: Db, i: Invoice, lines: Line[], undo: boolean) {
  for (const l of lines) {
    if (l.chargeId) {
      const invoiceId = l.kind === "reversal" ? (undo ? l.previousInvoiceId! : null) : undo ? null : i.id;
      await tx.update(charges).set({ invoiceId }).where(eq(charges.id, l.chargeId));
    }
    if (l.creditNote) {
      for (const other of await listInvoices(tx, i.attorneyId))
        if (other.creditNotes.some((n) => n.number === l.creditNote))
          await tx.update(invoices).set({ creditNotes: other.creditNotes.map((n) => (n.number === l.creditNote ? { ...n, appliedTo: undo ? "" : i.id } : n)) }).where(eq(invoices.id, other.id));
    }
  }
}

/** `act` runs with the firm's invoices locked and this one re-read. */
function change(db: Db, id: string, act: (tx: Db, i: Invoice) => Promise<InvoiceResult>): Promise<InvoiceResult> {
  return db.transaction(async (t): Promise<InvoiceResult> => {
    const tx = t as unknown as Db;
    const seen = await invoiceById(tx, id);
    if (!seen) return "not_found";
    await lock(tx, `invoices:${seen.attorneyId}`);
    return act(tx, (await invoiceById(tx, id))!);
  });
}

export const addLine = (db: Db, id: string, amountCents: number, reason: string, actor: string) =>
  change(db, id, async (tx, i) => {
    if (i.status !== "draft") return "wrong_status";
    if (badLine(i, amountCents)) return "bad_amount";
    await tx.update(invoices).set({ lines: [...i.lines, { kind: "manual", text: reason, ref: "", amountCents, termsVersion: null }] }).where(eq(invoices.id, id));
    await audit(tx, i, actor, "invoice.changed", { added: String(amountCents) });
    return "ok";
  });

export const issueInvoice = (db: Db, id: string, actor: string) =>
  change(db, id, async (tx, i) => {
    if (i.status !== "draft") return "wrong_status";
    // A charge disputed or voided since the draft was made must not be billed: make a new draft.
    for (const l of i.lines) if (l.kind === "charge") {
      const [c] = await tx.select({ status: charges.status }).from(charges).where(eq(charges.id, l.chargeId!)).for("update");
      if (c?.status !== "accrued") return "stale";
    }
    await lock(tx, "invoice-number"); // one at a time, so numbers have no gaps
    const [{ last }] = await tx.select({ last: sql<number>`coalesce(max(substring(${invoices.number} from '[0-9]+$')::int), 0)` }).from(invoices);
    const number = `FFC-${String(Number(last) + 1).padStart(4, "0")}`;
    const dueDays = (await termsRepo(tx, i.attorneyId).inForce())?.dueDays ?? BILLING_DEFAULTS.dueDays;
    const dueOn = today(Date.now() + dueDays * 86_400_000);
    await tx.update(invoices).set({ status: "issued", number, dueOn, issuedAt: new Date() }).where(eq(invoices.id, id));
    await audit(tx, { ...i, number }, actor, "invoice.issued", { dueOn });
    return "ok";
  });

/** Void a draft or an unpaid invoice; its charges can be billed again. A paid invoice gets a credit note instead. */
export const voidInvoice = (db: Db, id: string, reason: string, actor: string) =>
  change(db, id, async (tx, i) => {
    if ((i.status !== "draft" && i.status !== "issued") || i.creditNotes.length) return "wrong_status";
    await tx.update(invoices).set({ status: "void", voidReason: reason }).where(eq(invoices.id, id));
    await claim(tx, i, i.lines, true);
    await audit(tx, i, actor, "invoice.voided");
    return "ok";
  });

export const markPaid = (db: Db, id: string, actor: string) =>
  change(db, id, async (tx, i) => {
    if (i.status !== "issued") return "wrong_status";
    await tx.update(invoices).set({ status: "paid", paidAt: new Date() }).where(eq(invoices.id, id));
    await audit(tx, i, actor, "invoice.paid");
    return "ok";
  });

export const creditNote = (db: Db, id: string, amountCents: number, reason: string, actor: string) =>
  change(db, id, async (tx, i) => {
    if (i.status !== "issued" && i.status !== "paid") return "wrong_status";
    if (badCredit(i, amountCents)) return "bad_amount";
    await lock(tx, "invoice-number");
    const [{ n }] = await tx.select({ n: sql<number>`coalesce(sum(jsonb_array_length(${invoices.creditNotes})), 0)` }).from(invoices);
    const number = `FFC-CN-${String(Number(n) + 1).padStart(4, "0")}`;
    await tx.update(invoices).set({ creditNotes: [...i.creditNotes, { number, amountCents, reason, at: new Date().toISOString(), by: actor, appliedTo: i.status === "issued" ? i.id : "" }] }).where(eq(invoices.id, id));
    await audit(tx, i, actor, "invoice.credited", { creditNote: number, credit: String(amountCents) });
    return "ok";
  });
