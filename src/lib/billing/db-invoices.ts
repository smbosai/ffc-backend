// What the routes call with a database: the repository on a pooled connection.
import { db, withTxDb } from "@/db";
import { attorneys } from "@/db/schema";
import type { Db } from "../repo/firm";
import * as repo from "../repo/invoices";
import { view } from "./invoice-rules";

const read = () => db() as unknown as Db;
const tx = <T>(run: (d: Db) => Promise<T>) => withTxDb((d) => run(d as unknown as Db));

export const allInvoices = async () => (await repo.listInvoices(read())).map(view);
export const oneInvoice = async (id: string) => { const i = await repo.invoiceById(read(), id); return i ? view(i) : null; };
/** A firm's own: only ones that were issued (they have a number), never drafts or discarded drafts. */
export const firmInvoices = async (attorneyId: string) => (await repo.listInvoices(read(), attorneyId)).filter((i) => i.number).map(view);

export async function draftEvery(period: string, actor: string): Promise<number> {
  let n = 0;
  for (const a of await read().select({ id: attorneys.id }).from(attorneys)) if (typeof (await tx((d) => repo.draftInvoice(d, a.id, period, actor))) === "object") n++;
  return n;
}

export function act(id: string, action: unknown, amountCents: number, reason: string, actor: string): Promise<repo.InvoiceResult> | null {
  if (action === "add_line") return tx((d) => repo.addLine(d, id, amountCents, reason, actor));
  if (action === "issue") return tx((d) => repo.issueInvoice(d, id, actor));
  if (action === "paid") return tx((d) => repo.markPaid(d, id, actor));
  if (action === "void") return tx((d) => repo.voidInvoice(d, id, reason, actor));
  if (action === "credit_note") return tx((d) => repo.creditNote(d, id, amountCents, reason, actor));
  return null;
}
